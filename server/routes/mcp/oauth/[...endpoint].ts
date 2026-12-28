import { fromNodeMiddleware, useBase } from 'h3';
import { captureMcpPanicGeneration, limitMcpEntry, requireRestAvailable } from '../../../mcp/access';
import { MCP_ISSUER_PATH } from '../../../mcp/config';
import { getMcpProvider } from '../../../mcp/provider';
import { runMcpOAuthRequest } from '../../../mcp/adapter';

export default defineEventHandler(async event => {
  await limitMcpEntry(event, 'oauth');
  const panicGeneration = await captureMcpPanicGeneration();
  const { config } = await requireRestAvailable(event);
  const path = event.path.split('?')[0]!.slice(MCP_ISSUER_PATH.length);
  const authorization = event.method === 'GET' && /^\/auth(?:\/[A-Za-z0-9_-]{20,128})?$/.test(path);
  const token = event.method === 'POST' && (path === '/token' || path === '/token/revocation');
  const deviceAuthorization = event.method === 'POST' && path === '/device/auth';
  const deviceVerification = (event.method === 'GET' && /^\/device(?:\/[A-Za-z0-9_-]{20,128})?$/.test(path)) ||
    (event.method === 'POST' && path === '/device');
  const endSessionConfirm = event.method === 'POST' && path === '/session/end/confirm';
  if (!authorization && !token && !deviceAuthorization && !deviceVerification && !endSessionConfirm) throw createError({ statusCode: 404, message: 'OAuth route not found' });
  if (event.path.length > 8192) throw createError({ statusCode: 414, message: 'OAuth URL too long' });
  if (token || deviceAuthorization || endSessionConfirm || event.method === 'POST' && path === '/device') {
    const length = getHeader(event, 'content-length') ?? '';
    if (!/^\d+$/.test(length)) throw createError({ statusCode: 411, message: 'Content-Length required' });
    if (Number(length) > 8192) throw createError({ statusCode: 413, message: 'OAuth request too large' });
    if (getHeader(event, 'content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
      throw createError({ statusCode: 415, message: 'OAuth requests must use form encoding' });
    }
  }

  // The issuer's canonical origin is operator configured. Koa uses these
  // headers to set secure cookies and build the mounted resume URL.
  event.node.req.headers['x-forwarded-proto'] = new URL(config.origin).protocol.slice(0, -1);
  event.node.req.headers['x-forwarded-host'] = config.host;
  return runMcpOAuthRequest(panicGeneration, () =>
    useBase(MCP_ISSUER_PATH, fromNodeMiddleware(getMcpProvider().callback()))(event)
  );
});
