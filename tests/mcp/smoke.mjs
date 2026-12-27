import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { REST_DOCUMENTATION } from '../../shared/utils/integrationDocs.ts';

// No listener is required. The test stops at the client's OAuth redirect.
export const MCP_TEST_CALLBACK = 'http://127.0.0.1:44997/callback';
export const REST_CATALOGUE_FIXTURE = 'Catalogue fixture Film 2026 1080p WEB DL DDP MULTI SUBS SOURCE GROUP';
const clientId = 'mcp-smoke';
const secret = () => randomBytes(32).toString('base64url');

function browser(base, session = '') {
  const cookies = new Map(session ? [[session.split('=')[0], session]] : []);
  return async (path, { method = 'GET', body, sessionOverride } = {}) => {
    const url = new URL(path, base);
    assert.equal(url.origin, base, 'send cookies only to the fixture app');
    const requestCookies = new Map(cookies);
    if (sessionOverride) requestCookies.set(sessionOverride.split('=')[0], sessionOverride);
    const headers = { cookie: [...requestCookies.values()].join('; ') };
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

async function connect(base, member, selected, requested = ['catalog.read', 'uploads.read', 'catalog.download'], otherSession) {
  const proof = secret();
  const state = secret();
  const resource = base + '/api/v1';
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
  const inspection = await member('/api/mcp/consent?request=' + request);
  assert.equal(inspection.headers.get('cache-control'), 'no-store');
  const details = await json(inspection);
  assert.deepEqual(details.scopes, requested.filter(scope => scope !== 'offline_access'));
  assert.equal(details.surface, 'rest');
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
      resource, code, code_verifier: proof,
    }),
  }));
  assert.ok(token.access_token);
  return token;
}


export async function runRestSmoke(base, adminSession, memberSession, panicPassword) {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const admin = browser(base, adminSession);
  const member = browser(base, memberSession);
  const anonymous = browser(base);
  const settingsPath = '/api/admin/mcp';
  const restDiscoveryPath = '/.well-known/oauth-protected-resource/api/v1';
  const restActions = '/api/v1/actions';
  const { apiKey } = await json(await member('/api/auth/api-key'));
  const apiRequest = (path, token, body) => fetch(base + path, {
    headers: {
      authorization: 'Bearer ' + token,
      ...(body && { 'content-type': 'application/json' }),
    },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const legacy = () => apiRequest('/api/upload-assistant/config', apiKey);
  const desired = {
    apiEnabled: true, audience: 'members',
    scopes: ['catalog.read', 'uploads.read', 'catalog.download'],
    requestLimit: 60, windowSeconds: 3600, enableLogging: true,
  };
  const configure = async changes => {
    Object.assign(desired, changes);
    const { revision } = await json(await admin(settingsPath));
    return json(await admin(settingsPath, { method: 'PUT', body: { revision, settings: desired } }));
  };

  assert.equal((await anonymous(restDiscoveryPath)).status, 404);
  assert.equal((await legacy()).status, 200);
  await configure({});
  assert.equal((await legacy()).status, 200);
  assert.ok(!(await anonymous('/.well-known/oauth-protected-resource/mcp')).ok);
  const discovery = await json(await anonymous(restDiscoveryPath));
  assert.equal(discovery.resource, base + '/api/v1');
  assert.equal(discovery.resource_documentation, REST_DOCUMENTATION.reference);
  assert.equal((await anonymous(restActions)).headers.get('www-authenticate'),
    'Bearer resource_metadata="' + base + restDiscoveryPath + '"');
  assert.equal((await apiRequest(restActions, apiKey)).status, 401);

  const readOnly = await connect(base, member, ['catalog.read'],
    ['catalog.read', 'uploads.read', 'offline_access'], adminSession);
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
  assert.equal((await apiRequest('/api/v1/uploads', renewed.access_token)).status, 404);
  assert.equal((await apiRequest('/api/v1/uploads', renewed.access_token, {})).status, 404);
  assert.equal((await apiRequest('/api/v1/import/config', renewed.access_token)).status, 404);
  assert.deepEqual(await json(await apiRequest(restActions + '/search_catalog', renewed.access_token, {
    query: 'REST fixture with no release',
  })), { data: [] });
  const search = query => apiRequest(restActions + '/search_catalog', renewed.access_token, { query });
  const matching = await json(await search(REST_CATALOGUE_FIXTURE));
  assert.ok(matching.data.some(release => release.name === REST_CATALOGUE_FIXTURE));
  assert.deepEqual(await json(await search(REST_CATALOGUE_FIXTURE + ' UnmatchedTerm')), { data: [] });

  const memberToken = await connect(base, member, desired.scopes);
  assert.ok(Array.isArray((await json(await apiRequest('/api/v1/uploads', memberToken.access_token))).data));
  await configure({ requestLimit: 1 });
  let limited = await search('fixture');
  // The first request can use the next window's single slot if the UTC hour rolls over.
  if (limited.status === 200) {
    await limited.body?.cancel();
    limited = await search('fixture');
  }
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await configure({ requestLimit: 60 });
  const { accounts } = await json(await admin('/api/admin/mcp/activity?panel=accounts'));
  assert.equal(accounts.length, 1);
  const accountPath = '/api/admin/mcp/accounts/' + accounts[0].id;
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: true } }));
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 403);
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: false } }));

  await configure({ apiEnabled: false });
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 404);
  assert.equal((await legacy()).status, 200);
  await configure({ apiEnabled: true });

  const reused = await json(await refresh(readOnly.refresh_token), 400);
  assert.equal(reused.error, 'invalid_grant');
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 401);
  assert.equal((await apiRequest(restActions, memberToken.access_token)).status, 200);
  const { connections } = await json(await member('/api/mcp/connections'));
  for (const { id } of connections) {
    assert.equal((await member('/api/mcp/connections/' + id, { method: 'DELETE' })).status, 204);
  }
  assert.equal((await apiRequest(restActions, renewed.access_token)).status, 401);
  assert.equal((await apiRequest(restActions, memberToken.access_token)).status, 401);
  console.log('Read-only REST smoke passed: partial consent, refresh, member scopes, quota, blocking and revocation.');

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
