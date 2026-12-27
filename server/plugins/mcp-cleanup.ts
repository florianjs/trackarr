import { collectExpiredMcpOAuthRecords } from '../mcp/adapter';
import { pruneMcpActivity } from '../utils/mcpActivity';

export default defineNitroPlugin(app => {
  if (process.env.NODE_ENV === 'test') return;
  const timer = setInterval(() => {
    void Promise.all([collectExpiredMcpOAuthRecords(), pruneMcpActivity()]).catch(() => {
      console.warn('[MCP] Expired authorization cleanup deferred');
    });
  }, 60 * 60 * 1000);
  timer.unref();
  app.hooks.hook('close', () => { clearInterval(timer); });
});
