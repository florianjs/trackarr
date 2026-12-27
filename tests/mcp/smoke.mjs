import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import bencode from 'bencode';
import sharp from 'sharp';
import { runUploadCliSmoke } from './upload-cli.mjs';
import { MCP_DOCS, REST_DOCUMENTATION, TRACKARR_DOCS } from '../../shared/utils/integrationDocs.ts';

// No listener is required. The test stops at the client's OAuth redirect.
export const MCP_TEST_CALLBACK = 'http://127.0.0.1:44997/callback';
const clientId = 'mcp-smoke';
const secret = () => randomBytes(32).toString('base64url');

function browser(base, session = '') {
  const cookies = new Map(session ? [[session.split('=')[0], session]] : []);
  return async (path, { method = 'GET', body } = {}) => {
    const url = new URL(path, base);
    assert.equal(url.origin, base, 'send cookies only to the fixture app');
    const headers = { cookie: [...cookies.values()].join('; ') };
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

async function connect(base, member, selected, path = '/mcp', requested = ['account.read', 'account.edit', 'admin.tracker.read'], staff = false) {
  const proof = secret();
  const state = secret();
  const resource = base + path;
  const params = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: MCP_TEST_CALLBACK,
    resource, scope: requested.join(' '), state,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(proof).digest('base64url'),
  });
  const start = new URL(redirect(await member('/mcp/oauth/auth?' + params)), base);
  assert.equal(start.pathname, '/api/mcp/consent');
  const request = start.searchParams.get('open');
  assert.ok(request);
  assert.equal(new URL(redirect(await member(start)), base).pathname, '/integrations/mcp/consent');
  const details = await json(await member('/api/mcp/consent?request=' + request));
  assert.deepEqual(details.scopes, requested.filter(scope => scope !== 'offline_access' && (staff || !scope.startsWith('admin.'))));
  assert.equal(details.surface, path === '/mcp' ? 'mcp' : 'rest');
  const { redirect: resume } = await json(await member('/api/mcp/consent', {
    method: 'POST', body: { request, scopes: selected, approve: true },
  }));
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
      resource, code, code_verifier: proof,
    }),
  }));
  assert.ok(token.access_token);
  return token;
}

async function rpc(base, token, method, params = {}) {
  return fetch(base + '/mcp', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

async function rpcMessage(response) {
  assert.equal(response.status, 200);
  const text = await response.text();
  const payload = response.headers.get('content-type')?.includes('text/event-stream')
    ? text.split('\n').find(line => line.startsWith('data: '))?.slice(6)
    : text;
  assert.ok(payload);
  return JSON.parse(payload);
}

async function rpcResult(response) {
  const message = await rpcMessage(response);
  assert.equal(message.error, undefined);
  assert.equal(message.result.isError, undefined);
  return message.result;
}

export async function runMcpSmoke(base, adminSession, memberSession) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const admin = browser(base, adminSession);
  const member = browser(base, memberSession);
  const anonymous = browser(base);
  const settingsPath = '/api/admin/mcp';
  assert.equal((await anonymous('/.well-known/oauth-protected-resource/mcp')).status, 404);
  const restDiscoveryPath = '/.well-known/oauth-protected-resource/api/v1';
  const restActions = '/api/v1/actions';
  const { apiKey } = await json(await member('/api/auth/api-key'));
  assert.ok(apiKey?.startsWith('tk_'));
  const apiRequest = (path, token, body) => fetch(base + path, {
    headers: {
      authorization: 'Bearer ' + token,
      ...(body && { 'content-type': 'application/json' }),
    },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const legacy = () => apiRequest('/api/upload-assistant/config', apiKey);
  const desired = {
    apiEnabled: true, mcpEnabled: false, legacyImportEnabled: true,
    audience: 'members', scopes: ['account.read', 'account.edit', 'admin.tracker.read'],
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
  assert.equal((await anonymous('/.well-known/oauth-protected-resource/mcp')).status, 404);
  const restDiscovery = await json(await anonymous(restDiscoveryPath));
  assert.equal(restDiscovery.resource, base + '/api/v1');
  assert.equal(restDiscovery.resource_documentation, REST_DOCUMENTATION.reference);
  const issuer = await json(await anonymous('/.well-known/oauth-authorization-server/mcp/oauth'));
  assert.equal(issuer.service_documentation, REST_DOCUMENTATION.authentication);
  assert.equal((await anonymous(restActions)).headers.get('www-authenticate'),
    'Bearer resource_metadata="' + base + restDiscoveryPath + '"');
  assert.equal((await apiRequest(restActions, apiKey)).status, 401);
  const initialToken = await connect(base, member, ['account.read', 'account.edit'], '/api/v1',
    ['account.read', 'account.edit', 'admin.tracker.read', 'offline_access']);
  assert.ok(initialToken.refresh_token);
  const renewed = await json(await member('/mcp/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, grant_type: 'refresh_token', resource: base + '/api/v1',
      refresh_token: initialToken.refresh_token,
    }),
  }));
  assert.ok(renewed.refresh_token);
  assert.notEqual(renewed.refresh_token, initialToken.refresh_token);
  const restToken = renewed.access_token;
  const restListing = await json(await apiRequest(restActions, restToken));
  assert.deepEqual(restListing.documentation, REST_DOCUMENTATION);
  assert.deepEqual(restListing.actions.map(action => [action.name, action.kind]),
    [['get_my_profile', 'read'], ['edit_my_profile', 'write']]);
  assert.ok(restListing.actions.every(action => action.inputSchema.type === 'object'));
  await configure({ mcpEnabled: true });
  const discovery = await json(await anonymous('/.well-known/oauth-protected-resource/mcp'));
  assert.equal(discovery.resource, base + '/mcp');
  assert.equal(discovery.resource_documentation, MCP_DOCS);

  const { access_token: readToken } = await connect(base, member, ['account.read']);
  const introduction = await rpcResult(await rpc(base, readToken, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Trackarr smoke', version: '1' },
  }));
  assert.equal(introduction.serverInfo.websiteUrl, TRACKARR_DOCS);
  for (const link of Object.values(REST_DOCUMENTATION)) {
    assert.ok(introduction.instructions.includes(link), 'MCP advertises official REST documentation');
  }
  const { resources } = await rpcResult(await rpc(base, readToken, 'resources/list'));
  const documentation = resources.find(resource => resource.name === 'trackarr-documentation');
  assert.ok(documentation);
  const { contents } = await rpcResult(await rpc(base, readToken, 'resources/read', { uri: documentation.uri }));
  assert.ok(contents[0].text.includes(MCP_DOCS));
  assert.ok(contents[0].text.includes(REST_DOCUMENTATION.openapi));
  const listing = await rpcResult(await rpc(base, readToken, 'tools/list'));
  assert.deepEqual(listing.tools.map(({ name }) => name), ['get_my_profile']);

  const { access_token: token } = await connect(base, member, ['account.read', 'account.edit']);
  const write = bio => rpc(base, token, 'tools/call', {
    name: 'edit_my_profile', arguments: { bio, privateProfile: false },
  });
  assert.equal((await rpc(base, restToken, 'tools/list')).status, 401);
  assert.equal((await apiRequest(restActions, token)).status, 401);
  await json(await apiRequest(restActions + '/edit_my_profile', restToken,
    { bio: 'CI fixture profile', privateProfile: false }));
  const limited = await write('Over the write limit');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  const profile = await rpcResult(await rpc(base, readToken, 'tools/call', { name: 'get_my_profile' }));
  assert.equal(JSON.parse(profile.content[0].text).bio, 'CI fixture profile');
  const invalidCall = await rpcMessage(await rpc(base, readToken, 'tools/call', {
    name: 'get_my_profile', arguments: { unexpected: true },
  }));
  assert.ok(invalidCall.error || invalidCall.result?.isError);
  let recordedError = false;
  for (let attempt = 0; attempt < 20 && !recordedError; attempt++) {
    const { logs } = await json(await admin('/api/admin/mcp/activity?panel=logs'));
    recordedError = logs.some(log => log.tool === 'get_my_profile' && log.outcome === 'error' && log.surface === 'mcp') &&
      logs.some(log => log.tool === 'edit_my_profile' && log.outcome === 'ok' && log.surface === 'rest');
    if (!recordedError) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(recordedError, 'log in-band MCP errors as failed requests');

  await configure({ requestLimit: 5 });
  assert.equal((await legacy()).status, 200);
  const sharedLimit = await apiRequest(restActions + '/get_my_profile', restToken, {});
  assert.equal(sharedLimit.status, 429);
  assert.ok(Number(sharedLimit.headers.get('retry-after')) > 0);
  await configure({ requestLimit: 60, legacyImportEnabled: false });
  assert.equal((await legacy()).status, 403);
  assert.equal((await member('/api/upload-assistant/config')).status, 200);
  const { accounts } = await json(await admin('/api/admin/mcp/activity?panel=accounts'));
  assert.equal(accounts.length, 1);
  const accountPath = '/api/admin/mcp/accounts/' + accounts[0].id;
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: true } }));
  assert.equal((await rpc(base, token, 'tools/list')).status, 403);
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: false } }));

  await configure({ apiEnabled: false, legacyImportEnabled: true });
  assert.equal((await apiRequest(restActions, restToken)).status, 404);
  assert.equal((await rpc(base, token, 'tools/list')).status, 404);
  assert.equal((await legacy()).status, 200);
  const state = await json(await admin(settingsPath));
  assert.equal(state.settings.mcpEnabled, false);
  await configure({ apiEnabled: true, mcpEnabled: true });
  const revoked = await member('/mcp/oauth/token/revocation', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, token: renewed.refresh_token, token_type_hint: 'refresh_token',
    }),
  });
  assert.equal(revoked.status, 200);
  assert.equal((await apiRequest(restActions, restToken)).status, 401);
  const { connections } = await json(await member('/api/mcp/connections'));
  for (const { id } of connections) {
    assert.equal((await member('/api/mcp/connections/' + id, { method: 'DELETE' })).status, 204);
  }
  assert.equal((await rpc(base, token, 'tools/list')).status, 401);
  assert.equal((await rpc(base, readToken, 'tools/list')).status, 401);
  assert.equal((await apiRequest(restActions, restToken)).status, 401);
  // Construct two private v1 torrents representing only generated fixture bytes.
  const title = 'API REST fixture ' + randomBytes(6).toString('hex');
  function uploadForm(suffix) {
    const data = Buffer.from(title + suffix);
    const info = {
      name: title + suffix + '.txt', private: 1, length: data.length,
      'piece length': 16384, pieces: createHash('sha1').update(data).digest(),
    };
    const bytes = bencode.encode({ info });
    const form = new FormData();
    form.set('torrent', new Blob([bytes], { type: 'application/x-bittorrent' }), 'fixture.torrent');
    return form;
  }
  const uploadScopes = ['uploads.read', 'uploads.create'];
  await configure({ scopes: uploadScopes, writeLimit: 10 });
  const { access_token: uploadToken } = await connect(base, member, uploadScopes, '/api/v1', uploadScopes);
  const postFile = (path, token, body) => fetch(base + path, {
    method: 'POST', headers: { authorization: 'Bearer ' + token }, body,
  });
  const ungrantedImport = uploadForm(' unauthorized import');
  ungrantedImport.set('seedImport', 'true');
  assert.equal((await postFile('/api/v1/uploads', uploadToken, ungrantedImport)).status, 403);
  const { data: legacyUpload } = await json(await postFile('/api/torrents', apiKey, uploadForm(' legacy')));
  const screenshot = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#2a7b86' } }).webp().toBuffer();
  const restForm = uploadForm(' REST');
  restForm.set('tagIds', JSON.stringify(Array.from({ length: 20 }, () => randomUUID())));
  restForm.append('screenshot', new Blob([screenshot], { type: 'image/webp' }), 'fixture.webp');
  const { data: restUpload } = await json(await postFile('/api/v1/uploads', uploadToken, restForm), 201);
  assert.equal(restUpload.created, true);
  const details = await json(await member('/api/torrents/' + restUpload.data.infoHash));
  assert.match(details.description, /\[img\]\/uploads\/shot-/);
  const { data: duplicate } = await json(await postFile('/api/v1/uploads', uploadToken, uploadForm(' REST')));
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.data.id, restUpload.data.id);
  const invalidForm = uploadForm(' invalid');
  invalidForm.set('name', 'First name');
  invalidForm.append('name', 'Second name');
  assert.equal((await postFile('/api/v1/uploads', uploadToken, invalidForm)).status, 400);
  const { data: uploaded } = await json(await apiRequest('/api/v1/uploads?limit=10', uploadToken));
  const hashes = [legacyUpload.infoHash, restUpload.data.infoHash];
  assert.ok(hashes.every(hash => uploaded.some(release => release.infoHash === hash)));
  const matches = await json(await apiRequest('/api/torrents/matches', apiKey, { hashes, fingerprints: [] }));
  assert.deepEqual(matches.map(match => match.hash).sort(), hashes.slice().sort());
  const retryUpload = await json(await postFile('/api/torrents', apiKey, uploadForm(' legacy')));
  assert.equal(retryUpload.data.id, legacyUpload.id);
  const download = await apiRequest('/api/torrents/' + legacyUpload.infoHash + '/download', apiKey);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type'), /application\/x-bittorrent/);
  const downloaded = bencode.decode(new Uint8Array(await download.arrayBuffer()));
  assert.equal(createHash('sha1').update(bencode.encode(downloaded.info)).digest('hex'), legacyUpload.infoHash);
  const { access_token: mcpUploadToken } = await connect(base, member, ['uploads.create'], '/mcp', ['uploads.create']);
  const torrent = await uploadForm(' MCP').get('torrent').arrayBuffer();
  const published = await rpcResult(await rpc(base, mcpUploadToken, 'tools/call', {
    name: 'upload_release', arguments: {
      torrentBase64: Buffer.from(torrent).toString('base64'),
      screenshotsBase64: [screenshot.toString('base64')],
    },
  }));
  const mcpUpload = JSON.parse(published.content[0].text);
  assert.equal(mcpUpload.created, true);
  const mcpDetails = await json(await member('/api/torrents/' + mcpUpload.data.infoHash));
  assert.match(mcpDetails.description, /\[img\]\/uploads\/shot-/);

  // Every documented operation is discoverable with the full admin grant.
  const reference = await readFile(new URL('../../doc/reference/rest-v1.md', import.meta.url), 'utf8');
  const rows = [...reference.matchAll(/^\| `([a-z][a-z0-9_]+)` \| `([a-z.]+)` \| (Read|Write) \|/gm)];
  const allScopes = [...new Set(rows.map(row => row[2]))];
  await configure({ scopes: allScopes });
  const { access_token: adminToken } = await connect(base, admin, allScopes, '/api/v1', allScopes, true);
  const documented = rows.map(([, name, , kind]) => [name, kind.toLowerCase()]).sort();
  const { actions } = await json(await apiRequest(restActions, adminToken));
  const tagSchema = actions.find(action => action.name === 'set_my_release_tags')?.inputSchema;
  assert.ok(tagSchema?.required.includes('tagIds'), 'A tag update must explicitly allow removal');
  assert.deepEqual(actions.map(({ name, kind }) => [name, kind]).sort(), documented);
  await runUploadCliSmoke(base, member, admin, configure);
  console.log('REST + MCP + upload CLI smoke passed: OAuth audiences, refresh and revocation, shared quotas, legacy and REST uploads, cross-seed lookup, personal download and documented actions.');
}
