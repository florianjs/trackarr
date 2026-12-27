import { collectExpiredMcpOAuthRecords } from '../mcp/adapter';
import { mcpConfig } from '../mcp/config';

export default defineNitroPlugin(app => {
  if (!mcpConfig || process.env.NODE_ENV === 'test') return;
  const timer = setInterval(() => {
    void collectExpiredMcpOAuthRecords().catch(() => {
      console.warn('[MCP] Expired authorization cleanup deferred');
    });
  }, 60 * 60 * 1000);
  timer.unref();
  app.hooks.hook('close', () => { clearInterval(timer); });
});
