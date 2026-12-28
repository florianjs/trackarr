import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import bencode from 'bencode';
import postgres from 'postgres';
import sharp from 'sharp';
import { runUploadCliSmoke } from './upload-cli.mjs';
import { MCP_DOCS, REST_DOCUMENTATION, TRACKARR_DOCS } from '../../shared/utils/integrationDocs.ts';
import { PANIC_LOCK_ID } from '../../server/utils/panic.ts';

// No listener is required. The test stops at the client's OAuth redirect.
export const MCP_TEST_CALLBACK = 'http://127.0.0.1:44997/callback';
export const REST_CATALOGUE_FIXTURE = 'Catalogue fixture Film 2026 1080p WEB DL DDP MULTI SUBS SOURCE GROUP';
// The read-only REST release allowed this name for third-party clients.
const clientId = 'trackarr-upload';
const secret = () => randomBytes(32).toString('base64url');

function browser(base, address, session = '', { keepAlive = true } = {}) {
  const cookies = new Map(session ? [[session.split('=')[0], session]] : []);
  return async (path, { method = 'GET', body, sessionOverride, cookieOverrides = {}, acceptLanguage } = {}) => {
    const url = new URL(path, base);
    assert.equal(url.origin, base, 'send cookies only to the fixture app');
    const requestCookies = new Map(cookies);
    if (sessionOverride) requestCookies.set(sessionOverride.split('=')[0], sessionOverride);
    for (const [name, value] of Object.entries(cookieOverrides)) requestCookies.set(name, `${name}=${value}`);
    const headers = { cookie: [...requestCookies.values()].join('; '), 'x-forwarded-for': address };
    if (acceptLanguage) headers['accept-language'] = acceptLanguage;
    if (!keepAlive) headers.connection = 'close';
    if (body && !(body instanceof URLSearchParams)) {
      headers.origin = base;
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(url, { method, headers, body, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      cookies.set(pair.split('=')[0], pair);
    }
    return response;
  };
}

async function json(response, status = 200) {
  assert.equal(response.status, status);
  return response.json();
}

function redirect(response) {
  assert.equal(response.status, 303);
  return response.headers.get('location');
}

async function connect(base, member, selected, requested = ['catalog.read', 'uploads.read', 'uploads.create'], { otherSession, surface = 'rest', omitResource = false } = {}) {
  const proof = secret();
  const state = secret();
  const resource = base + (surface === 'mcp' ? '/mcp' : '/api/v1');
  const params = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: MCP_TEST_CALLBACK,
    resource, scope: requested.join(' '), state,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(proof).digest('base64url'),
  });
  if (omitResource) params.delete('resource');
  const start = new URL(redirect(await member('/mcp/oauth/auth?' + params)), base);
  assert.equal(start.pathname, '/api/mcp/consent');
  const request = start.searchParams.get('open');
  assert.ok(request);
  assert.equal(new URL(redirect(await member(start)), base).pathname, '/integrations/mcp/consent');
  const inspection = await member('/api/mcp/consent?request=' + request);
  assert.equal(inspection.headers.get('cache-control'), 'no-store');
  const details = await json(inspection);
  assert.deepEqual(details.scopes, requested.filter(scope => scope !== 'offline_access'));
  assert.equal(details.surface, surface);
  assert.equal(details.returnHost, new URL(MCP_TEST_CALLBACK).host);
  const approval = {
    method: 'POST', body: { request, review: details.review, scopes: selected, approve: true },
  };
  if (otherSession) {
    const stale = await json(await member('/api/mcp/consent', { ...approval, sessionOverride: otherSession }), 409);
    assert.equal(stale.data.code, 'consent_session_changed');
  }
  const { redirect: resume } = await json(await member('/api/mcp/consent', approval));
  const callback = new URL(redirect(await member(resume)));
  assert.equal(callback.origin + callback.pathname, MCP_TEST_CALLBACK);
  assert.equal(callback.searchParams.get('state'), state);
  assert.equal(callback.searchParams.get('iss'), base + '/mcp/oauth');
  const code = callback.searchParams.get('code');
  assert.ok(code);
  const token = await json(await member('/mcp/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, grant_type: 'authorization_code', redirect_uri: MCP_TEST_CALLBACK,
      ...(omitResource ? {} : { resource }), code, code_verifier: proof,
    }),
  }));
  assert.ok(token.access_token);
  return token;
}

async function checkMultipartLimit(base, uploadToken) {
  const cap = 11 * 1024 * 1024;
  const screenshot = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#825b36' } }).webp().toBuffer();
  const fullScreenshot = Buffer.alloc(1024 * 1024);
  screenshot.copy(fullScreenshot);
  const boundary = 'fixture';
  const fileHeader = (field, filename) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\n\r\n`);
  const separator = Buffer.from('\r\n');
  const footer = Buffer.from(`--${boundary}--\r\n`);
  const fixtureName = 'Near the upload limit ' + randomBytes(6).toString('hex') + '.txt';
  const nearLimitTorrent = bencode.encode({
    info: { name: fixtureName, private: 1, length: Buffer.byteLength(fixtureName),
      'piece length': 16384, pieces: createHash('sha1').update(fixtureName).digest() },
  });
  const parts = [fileHeader('torrent', 'x.torrent'), nearLimitTorrent, separator];
  const screenshotHeader = fileHeader('screenshot', 'x.webp');
  for (let i = 0; i < 10; i++) parts.push(screenshotHeader, fullScreenshot, separator);
  const remaining = cap - parts.reduce((bytes, part) => bytes + part.length, 0)
    - screenshotHeader.length - separator.length - footer.length;
  parts.push(screenshotHeader, fullScreenshot.subarray(0, remaining), separator, footer);
  const body = Buffer.concat(parts);
  assert.equal(body.length, cap);
  const nearLimit = await json(await fetch(base + '/api/v1/uploads', {
    method: 'POST', headers: {
      authorization: 'Bearer ' + uploadToken, 'content-type': 'multipart/form-data; boundary=' + boundary,
    }, body,
  }), 201);
  assert.equal(nearLimit.data.created, true, 'An exact-limit multipart upload should survive internal delegation');
}

async function revokeDuringPublication(databaseUrl, connectionId, sendUpload) {
  assert.equal(new URL(databaseUrl).hostname, '127.0.0.1');
  const control = postgres(databaseUrl, { max: 1 });
  let response;
  try {
    await control.begin(async tx => {
      // Make the scoped upload reach its final transaction, then revoke the
      // grant under the lock shared by publication and panic mode.
      await tx`select pg_advisory_xact_lock(${PANIC_LOCK_ID})`;
      response = sendUpload();
      void response.catch(() => {});
      for (let attempt = 0; attempt < 100; attempt++) {
        await tx`select pg_stat_clear_snapshot()`;
        const [waiting] = await tx`
          select exists (
            select 1 from pg_stat_activity
            where datname = current_database() and wait_event = 'advisory'
              and query like '%pg_advisory_xact_lock_shared%'
          ) as ready
        `;
        if (waiting.ready) {
          await tx`delete from mcp_connections where id = ${connectionId}`;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      throw new Error('The publication did not reach its write transaction');
    });
    assert.equal((await response).status, 401, 'Revocation before commit must stop the publication');
  } finally {
    await response?.catch(() => {});
    await control.end();
  }
}

async function checkRestPolicyRollback(databaseUrl, admin) {
  assert.equal(new URL(databaseUrl).hostname, '127.0.0.1');
  const control = postgres(databaseUrl, { max: 1 });
  try {
    const policy = await readFile(new URL('../../scripts/db-legacy-import-policy.sql', import.meta.url), 'utf8');
    const [guard] = await control.unsafe(policy);
    assert.equal(guard.legacy_imports_enabled, false);
    const [row] = await control`select value from settings where key = 'mcp_settings'`;
    const previous = JSON.parse(row.value);
    assert.deepEqual(previous, {
      apiEnabled: true, audience: 'members', scopes: ['catalog.read', 'uploads.read'],
      requestLimit: 60, windowSeconds: 3600, enableLogging: true,
    });

    // An older build can update its policy without overwriting import preferences.
    const readOnlyUpdate = { ...previous, requestLimit: 61 };
    await control`update settings set value = ${JSON.stringify(readOnlyUpdate)} where key = 'mcp_settings'`;
    const { settings } = await json(await admin('/api/admin/mcp'));
    assert.deepEqual(settings, {
      ...readOnlyUpdate, scopes: [...previous.scopes, 'uploads.create'],
      mcpEnabled: false, legacyImportEnabled: false, writeLimit: 10,
    });
  } finally {
    await control.end();
  }
}

export async function runRestSmoke(base, adminSession, memberSession, { databaseUrl, panicPassword } = {}) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  // The trusted loopback proxy represents separate test clients. The real CLI
  // process keeps the loopback address, and account quotas still apply.
  const admin = browser(base, '10.10.0.1', adminSession);
  const member = browser(base, '10.10.0.2', memberSession);
  const anonymous = browser(base, '10.10.0.3');
  const settingsPath = '/api/admin/mcp';
  const restDiscoveryPath = '/.well-known/oauth-protected-resource/api/v1';
  const restActions = '/api/v1/actions';
  const { apiKey } = await json(await member('/api/auth/api-key'));
  const apiRequest = (path, token, body) => fetch(base + path, {
    headers: {
      authorization: 'Bearer ' + token,
      'x-forwarded-for': '10.10.0.4',
      ...(body && !(body instanceof FormData) && { 'content-type': 'application/json' }),
    },
    ...(body && { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  const legacy = () => apiRequest('/api/upload-assistant/config', apiKey);
  const desired = {
    apiEnabled: true, legacyImportEnabled: true,
    audience: 'members', scopes: ['catalog.read', 'uploads.read', 'uploads.create'],
    requestLimit: 60, writeLimit: 1, windowSeconds: 3600, enableLogging: true,
  };
  const configure = async changes => {
    Object.assign(desired, changes);
    const { revision } = await json(await admin(settingsPath));
    return json(await admin(settingsPath, { method: 'PUT', body: { revision, settings: desired } }));
  };

  assert.equal((await anonymous(restDiscoveryPath)).status, 404);
  assert.equal((await legacy()).status, 200);
  await configure({});
  assert.ok(!(await anonymous('/.well-known/oauth-protected-resource/mcp')).ok, 'The REST stage does not advertise an MCP resource');
  const discovery = await json(await anonymous(restDiscoveryPath));
  assert.equal(discovery.resource, base + '/api/v1');
  assert.equal(discovery.resource_documentation, REST_DOCUMENTATION.reference);
  assert.equal((await anonymous(restActions)).headers.get('www-authenticate'),
    'Bearer resource_metadata="' + base + restDiscoveryPath + '"');
  assert.equal((await apiRequest(restActions, apiKey)).status, 401);

  const readOnly = await connect(base, member, ['catalog.read'], ['catalog.read', 'uploads.create', 'offline_access'], { otherSession: adminSession, omitResource: true });
  assert.ok(readOnly.refresh_token);
  const refresh = token => member('/mcp/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, grant_type: 'refresh_token', resource: base + '/api/v1',
      refresh_token: token,
    }),
  });
  const renewed = await json(await refresh(readOnly.refresh_token));
  assert.ok(renewed.refresh_token);
  assert.notEqual(renewed.refresh_token, readOnly.refresh_token);
  const index = await json(await apiRequest(restActions, renewed.access_token));
  assert.deepEqual(index.documentation, REST_DOCUMENTATION);
  assert.deepEqual(index.actions.map(action => action.name), ['search_catalog', 'get_release']);
  assert.ok(index.actions.every(action => action.inputSchema.type === 'object'));
  assert.equal((await apiRequest(restActions + '/upload_release', renewed.access_token, {})).status, 404);
  assert.deepEqual(await json(await apiRequest(restActions + '/search_catalog', renewed.access_token, {
    query: 'REST fixture with no release',
  })), { data: [] });
  const search = query => apiRequest(restActions + '/search_catalog', renewed.access_token, { query });
  const matching = await json(await search(REST_CATALOGUE_FIXTURE));
  assert.ok(matching.data.some(release => release.name === REST_CATALOGUE_FIXTURE));
  assert.deepEqual(await json(await search(REST_CATALOGUE_FIXTURE + ' UnmatchedTerm')), { data: [] });

  const memberToken = await connect(base, member, ['uploads.read']);
  assert.ok(Array.isArray((await json(await apiRequest('/api/v1/uploads', memberToken.access_token))).data));
  await configure({ requestLimit: 1 });
  let readLimited = await search('fixture');
  // The first request can use the next window's single slot if the UTC hour rolls over.
  if (readLimited.status === 200) {
    await readLimited.body?.cancel();
    readLimited = await search('fixture');
  }
  assert.equal(readLimited.status, 429);
  assert.ok(Number(readLimited.headers.get('retry-after')) > 0);
  await configure({ requestLimit: 60 });

  const releaseScopes = desired.scopes;
  const importScopes = ['import.prepare', 'import.download'];
  await configure({ scopes: [...releaseScopes, ...importScopes] });
  const prepareOnly = await connect(base, member, ['import.prepare'], importScopes);
  const { data: prepareConfig } = await json(await apiRequest('/api/v1/import/config', prepareOnly.access_token));
  assert.equal(prepareConfig.capabilities.download, false);
  assert.equal(new URL(prepareConfig.announceUrl).searchParams.has('passkey'), false);
  const personalized = await connect(base, member, importScopes, importScopes);
  const { data: downloadConfig } = await json(await apiRequest('/api/v1/import/config', personalized.access_token));
  assert.equal(downloadConfig.capabilities.download, true);
  assert.ok(new URL(downloadConfig.announceUrl).searchParams.get('passkey'));
  await configure({ scopes: releaseScopes });

  const { access_token: uploadToken } = await connect(base, member, desired.scopes);
  const name = 'API REST fixture ' + randomBytes(6).toString('hex') + '.txt';
  const bytes = Buffer.from(name);
  const torrent = bencode.encode({
    info: { name, private: 1, length: bytes.length, 'piece length': 16384, pieces: createHash('sha1').update(bytes).digest() },
  });
  function upload(seed) {
    const form = new FormData();
    form.set('torrent', new Blob([torrent], { type: 'application/x-bittorrent' }), name + '.torrent');
    if (seed) form.set('seedImport', 'true');
    return apiRequest('/api/v1/uploads', uploadToken, form);
  }

  const writeWindow = () => Math.floor(Date.now() / (desired.windowSeconds * 1000));
  const firstWriteWindow = writeWindow();
  assert.equal((await upload(true)).status, 403, 'Restoring an export requires an explicit import permission');
  let limited = await upload(true);
  // A rollover can give the forbidden request a fresh quota slot, but this
  // grant cannot publish the seed import. The later upload stays untouched.
  if (limited.status === 403 && writeWindow() !== firstWriteWindow) {
    await limited.body?.cancel();
    limited = await upload(true);
  }
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await configure({ writeLimit: 10 });
  const { data: created } = await json(await upload(false), 201);
  assert.equal(created.created, true);
  assert.ok((await json(await apiRequest('/api/v1/uploads', uploadToken))).data
    .some(entry => entry.infoHash === created.data.infoHash));

  await checkMultipartLimit(base, uploadToken);

  await configure({ legacyImportEnabled: false });
  assert.equal((await legacy()).status, 403);
  assert.equal((await member('/api/upload-assistant/config')).status, 200);
  if (databaseUrl) await checkRestPolicyRollback(databaseUrl, admin);
  const { accounts } = await json(await admin('/api/admin/mcp/activity?panel=accounts'));
  assert.equal(accounts.length, 1);
  const accountPath = '/api/admin/mcp/accounts/' + accounts[0].id;
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: true } }));
  assert.equal((await apiRequest(restActions, uploadToken)).status, 403);
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: false } }));

  await configure({ apiEnabled: false, legacyImportEnabled: true });
  assert.equal((await apiRequest(restActions, uploadToken)).status, 404);
  assert.equal((await legacy()).status, 200);
  await configure({ apiEnabled: true });

  const reused = await json(await refresh(readOnly.refresh_token), 400);
  assert.equal(reused.error, 'invalid_grant');
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 401);
  assert.equal((await apiRequest(restActions, memberToken.access_token)).status, 200);
  const { connections } = await json(await member('/api/mcp/connections'));
  const uploadConnection = databaseUrl
    ? connections.find(({ scopes }) => scopes.includes('uploads.create'))
    : undefined;
  if (databaseUrl) {
    assert.ok(uploadConnection);
    const pendingName = 'Revoked publication ' + randomBytes(6).toString('hex') + '.txt';
    const pendingTorrent = bencode.encode({
      info: { name: pendingName, private: 1, length: Buffer.byteLength(pendingName),
        'piece length': 16384, pieces: createHash('sha1').update(pendingName).digest() },
    });
    const form = new FormData();
    form.set('torrent', new Blob([pendingTorrent]), pendingName + '.torrent');
    await revokeDuringPublication(databaseUrl, uploadConnection.id, () => apiRequest('/api/v1/uploads', uploadToken, form));
  }
  for (const { id } of connections) {
    if (id === uploadConnection?.id) continue;
    assert.equal((await member('/api/mcp/connections/' + id, { method: 'DELETE' })).status, 204);
  }
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 401);
  assert.equal((await apiRequest(restActions, memberToken.access_token)).status, 401);
  assert.equal((await apiRequest(restActions, uploadToken)).status, 401);

  await runUploadCliSmoke(base, member, admin, configure);
  console.log('REST + upload CLI smoke passed: partial consent, refresh, scoped upload, quotas, revocation and device authorization.');
  await configure({ scopes: releaseScopes });

  if (panicPassword) {
    const grant = await connect(base, member, ['catalog.read'], ['catalog.read', 'offline_access']);
    assert.ok(grant.refresh_token);
    await json(await apiRequest('/api/v1/releases?query=panic-fixture', grant.access_token));
    const before = await json(await admin('/api/admin/mcp/activity?panel=config'));
    assert.ok(before.stats.total > 0);
    const journal = await json(await admin('/api/admin/mcp/activity?panel=logs'));
    assert.ok(journal.logs.length > 0);

    await json(await admin('/api/admin/panic/encrypt', {
      method: 'POST', body: { confirm: 'ENCRYPT_ALL_DATA', panicPassword },
    }));
    await json(await anonymous('/api/admin/panic/restore', { method: 'POST', body: { panicPassword } }));

    assert.equal((await apiRequest(restActions, grant.access_token)).status, 401);
    assert.equal((await refresh(grant.refresh_token)).status, 400);
    const after = await json(await admin('/api/admin/mcp/activity?panel=config'));
    assert.equal(after.stats.total, 0);
    const restoredJournal = await json(await admin('/api/admin/mcp/activity?panel=logs'));
    assert.deepEqual(restoredJournal.logs, []);
    console.log('Panic mode revoked REST grants and cleared their PostgreSQL activity.');
  }
}

async function checkMcpShutdownAfterRollback(databaseUrl, admin, anonymous, discoveryPath) {
  assert.equal(new URL(databaseUrl).hostname, '127.0.0.1');
  const control = postgres(databaseUrl, { max: 1 });
  try {
    const [row] = await control`select value from settings where key = 'mcp_settings'`;
    const previous = JSON.parse(row.value);
    assert.equal(previous.apiEnabled, true);
    assert.equal(previous.mcpEnabled, undefined);
    // REST-only builds write the base policy and never read the extension.
    const off = JSON.stringify({ ...previous, apiEnabled: false });
    await control`update settings set value = ${off} where key = 'mcp_settings'`;
    const [extension] = await control`select value from settings where key = 'mcp_extension_settings'`;
    assert.equal(JSON.parse(extension.value).mcpEnabled, false);
    await control`update settings set value = ${row.value} where key = 'mcp_settings'`;
    const { settings } = await json(await admin('/api/admin/mcp'));
    assert.equal(settings.apiEnabled, true);
    assert.equal(settings.mcpEnabled, false);
    assert.equal((await anonymous(discoveryPath)).status, 404);
  } finally {
    await control.end();
  }
}

export async function runMcpSmoke(base, adminSession, memberSession, { databaseUrl } = {}) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  // The protocol is stateless. Use a fresh socket for each exchange in
  // this fixture so a closing pooled socket cannot interrupt the scenario.
  const connection = { keepAlive: false };
  const admin = browser(base, '10.11.0.1', adminSession, connection);
  const member = browser(base, '10.11.0.2', memberSession, connection);
  const anonymous = browser(base, '10.11.0.3', '', connection);
  const settingsPath = '/api/admin/mcp';
  const restActions = '/api/v1/actions';
  const discoveryPath = '/.well-known/oauth-protected-resource/mcp';
  const scopes = ['account.read', 'account.edit'];
  const settings = {
    apiEnabled: true, mcpEnabled: false, legacyImportEnabled: true,
    audience: 'members', scopes, requestLimit: 60, writeLimit: 1,
    windowSeconds: 3600, enableLogging: true,
  };
  async function configure(changes) {
    Object.assign(settings, changes);
    const { revision } = await json(await admin(settingsPath));
    const { settings: saved } = await json(await admin(settingsPath, { method: 'PUT', body: { revision, settings } }));
    Object.assign(settings, saved);
  }

  let sequence = 0;
  function call(path, token, body) {
    return fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: 'Bearer ' + token, 'x-forwarded-for': '10.11.0.4',
        accept: 'application/json, text/event-stream',
        connection: 'close',
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }
  function rpc(token, method, params = {}) {
    return call('/mcp', token, { jsonrpc: '2.0', id: ++sequence, method, params });
  }
  async function result(response) {
    assert.equal(response.status, 200);
    const text = await response.text();
    const payload = response.headers.get('content-type')?.includes('text/event-stream')
      ? text.split('\n').find(line => line.startsWith('data: '))?.slice(6)
      : text;
    assert.ok(payload);
    const body = JSON.parse(payload);
    assert.equal(body.error, undefined);
    assert.equal(body.result.isError, undefined);
    return body.result;
  }

  await configure({});
  assert.equal((await anonymous(discoveryPath)).status, 404);
  await configure({ mcpEnabled: true });
  const discovery = await json(await anonymous(discoveryPath));
  assert.equal(discovery.resource, base + '/mcp');
  assert.equal(discovery.resource_documentation, MCP_DOCS);

  const { access_token: restToken } = await connect(base, member, scopes, scopes, { omitResource: true });
  const { access_token: readToken } = await connect(base, member, ['account.read'], ['account.read'], { surface: 'mcp' });
  const { access_token: writeToken } = await connect(base, member, scopes, scopes, { surface: 'mcp' });
  assert.equal((await rpc(restToken, 'tools/list')).status, 401);
  assert.equal((await call(restActions, readToken)).status, 401);

  const introduction = await result(await rpc(readToken, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Trackarr MCP smoke', version: '1' },
  }));
  assert.equal(introduction.serverInfo.websiteUrl, TRACKARR_DOCS);
  assert.ok(introduction.instructions.includes(REST_DOCUMENTATION.reference));

  const { resources } = await result(await rpc(readToken, 'resources/list'));
  const documentation = resources.find(resource => resource.name === 'trackarr-documentation');
  assert.ok(documentation);
  const { contents } = await result(await rpc(readToken, 'resources/read', { uri: documentation.uri }));
  assert.ok(contents[0].text.includes(MCP_DOCS));
  assert.ok(contents[0].text.includes(REST_DOCUMENTATION.openapi));

  const listing = await result(await rpc(readToken, 'tools/list'));
  assert.deepEqual(listing.tools.map(({ name }) => name), ['get_my_profile']);
  const biography = { bio: 'MCP smoke fixture', privateProfile: false };
  const writeWindow = () => Math.floor(Date.now() / (settings.windowSeconds * 1000));
  const restWriteWindow = writeWindow();
  await json(await call(restActions + '/edit_my_profile', restToken, biography));
  const writeProfile = () => rpc(writeToken, 'tools/call', {
    name: 'edit_my_profile', arguments: biography,
  });
  let limited = await writeProfile();
  if (limited.ok) {
    // A successful MCP write is valid only when the REST write used the prior
    // fixed window. Otherwise separate REST and MCP counters would pass here.
    assert.notEqual(writeWindow(), restWriteWindow);
    await result(limited);
    limited = await writeProfile();
  }
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  const profile = await result(await rpc(readToken, 'tools/call', { name: 'get_my_profile' }));
  assert.equal(JSON.parse(profile.content[0].text).bio, 'MCP smoke fixture');

  let loggedBothSurfaces = false;
  for (let attempt = 0; attempt < 20 && !loggedBothSurfaces; attempt++) {
    const { logs } = await json(await admin('/api/admin/mcp/activity?panel=logs'));
    loggedBothSurfaces = logs.some(entry => entry.surface === 'rest' && entry.tool === 'edit_my_profile' && entry.outcome === 'ok') &&
      logs.some(entry => entry.surface === 'mcp' && entry.tool === 'get_my_profile' && entry.outcome === 'ok');
    if (!loggedBothSurfaces) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(loggedBothSurfaces, 'The same journal distinguishes successful REST and MCP actions');


  const { connections } = await json(await member('/api/mcp/connections'));
  const readConnection = connections.find(item => item.surface === 'mcp' && item.scopes.length === 1);
  assert.ok(readConnection);
  assert.equal((await member('/api/mcp/connections/' + readConnection.id, { method: 'DELETE' })).status, 204);
  assert.equal((await rpc(readToken, 'tools/list')).status, 401);
  await configure({ requestLimit: 1 });
  const readProfile = () => call(restActions + '/get_my_profile', restToken, {});
  let totalLimit = await readProfile();
  if (totalLimit.ok) {
    await json(totalLimit);
    totalLimit = await readProfile();
  }
  assert.equal(totalLimit.status, 429);
  assert.ok(Number(totalLimit.headers.get('retry-after')) > 0);

  await configure({ apiEnabled: false });
  assert.equal(settings.mcpEnabled, false);
  assert.equal((await anonymous(discoveryPath)).status, 404);
  await configure({ apiEnabled: true });
  assert.equal((await anonymous(discoveryPath)).status, 404, 'Re-enabling REST leaves MCP off');
  if (databaseUrl) {
    await configure({ mcpEnabled: true });
    await checkMcpShutdownAfterRollback(databaseUrl, admin, anonymous, discoveryPath);
  }
  console.log('MCP smoke passed: opt-in discovery, separate OAuth audiences, scopes, documentation, shared REST quotas and revocation.');
}
