import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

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

async function connect(base, member, selected) {
  const proof = secret();
  const state = secret();
  const resource = base + '/mcp';
  const params = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: MCP_TEST_CALLBACK,
    resource, scope: 'account.read account.edit admin.tracker.read', state,
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(proof).digest('base64url'),
  });
  const start = new URL(redirect(await member('/mcp/oauth/auth?' + params)), base);
  assert.equal(start.pathname, '/api/mcp/consent');
  const request = start.searchParams.get('open');
  assert.ok(request);
  assert.equal(new URL(redirect(await member(start)), base).pathname, '/integrations/mcp/consent');
  const details = await json(await member('/api/mcp/consent?request=' + request));
  assert.deepEqual(details.scopes, ['account.read', 'account.edit']);
  const { redirect: resume } = await json(await member('/api/mcp/consent', {
    method: 'POST', body: { request, scopes: selected, approve: true },
  }));
  const callback = new URL(redirect(await member(resume)));
  assert.equal(callback.origin + callback.pathname, MCP_TEST_CALLBACK);
  assert.equal(callback.searchParams.get('state'), state);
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
  return token.access_token;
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
  const { revision } = await json(await admin(settingsPath));
  await json(await admin(settingsPath, {
    method: 'PUT',
    body: {
      revision,
      settings: {
        audience: 'members', scopes: ['account.read', 'account.edit', 'admin.tracker.read'],
        requestLimit: 60, writeLimit: 1, windowSeconds: 3600, enableLogging: true,
      },
    },
  }));
  const discovery = await json(await anonymous('/.well-known/oauth-protected-resource/mcp'));
  assert.equal(discovery.resource, base + '/mcp');

  const readToken = await connect(base, member, ['account.read']);
  const listing = await rpcResult(await rpc(base, readToken, 'tools/list'));
  assert.deepEqual(listing.tools.map(({ name }) => name), ['get_my_profile']);

  const token = await connect(base, member, ['account.read', 'account.edit']);
  const write = bio => rpc(base, token, 'tools/call', {
    name: 'edit_my_profile', arguments: { bio, privateProfile: false },
  });
  await rpcResult(await write('CI fixture profile'));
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
    recordedError = logs.some(log => log.tool === 'get_my_profile' && log.outcome === 'error');
    if (!recordedError) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(recordedError, 'log in-band MCP errors as failed requests');

  const { accounts } = await json(await admin('/api/admin/mcp/activity?panel=accounts'));
  assert.equal(accounts.length, 1);
  const accountPath = '/api/admin/mcp/accounts/' + accounts[0].id;
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: true } }));
  assert.equal((await rpc(base, token, 'tools/list')).status, 403);
  await json(await admin(accountPath, { method: 'PUT', body: { blocked: false } }));

  const { connections } = await json(await member('/api/mcp/connections'));
  for (const { id } of connections) {
    assert.equal((await member('/api/mcp/connections/' + id, { method: 'DELETE' })).status, 204);
  }
  assert.equal((await rpc(base, token, 'tools/list')).status, 401);
  assert.equal((await rpc(base, readToken, 'tools/list')).status, 401);
  console.log('MCP smoke passed: partial consent, delegated write, quota, account block and revocation.');
}
