import type { H3Event } from 'h3';
import type { McpSettings } from '../../shared/utils/mcp';
import { recordMcpUse, type ApiSurface } from '../mcp/access';
import { createApiActionInvoker } from './invoke';
import { consumeMcpQuota } from '../utils/mcpQuota';
import { recordMcpActivity, type McpActivityOutcome } from '../utils/mcpActivity';
import { createRestOperations, type RestOperation } from './operations';

interface Connection {
  id: string;
  userId: string;
  clientId: string;
  sessionVersion: number;
}

export function createApiSession(
  event: H3Event,
  connection: Connection,
  scopes: readonly string[],
  settings: McpSettings,
  origin: string,
  surface: ApiSurface,
) {
  const started = Date.now();
  let active: { name: string; operation: RestOperation } | undefined;
  let writeBudget: Promise<number> | undefined;
  let outcome: McpActivityOutcome = 'ok';
  let executed = false;

  async function beforeWrite() {
    writeBudget ??= consumeMcpQuota(event, connection.userId, {
      requestLimit: settings.writeLimit,
      windowSeconds: settings.windowSeconds,
    }, started, 'write');
    await writeBudget;
  }

  const invoke = createApiActionInvoker(event, connection, scope => scopes.includes(scope), {
    beforeWrite,
    onFailure: () => { outcome = 'error'; },
  });
  const operations = createRestOperations(scopes, connection.userId, origin, invoke);

  return {
    operations,
    async reserve(name: string) {
      const operation = operations.get(name);
      if (!operation) return;
      active = { name, operation };
      await consumeMcpQuota(event, connection.userId, settings, started);
      if (operation.kind === 'write') await beforeWrite();
      await recordMcpUse(connection.id);
    },
    async execute(operation: RestOperation, input: unknown) {
      executed = true;
      try {
        return await operation.run(input);
      } catch (error) {
        outcome = 'error';
        throw error;
      }
    },
    fail(error?: unknown) {
      outcome = (error as { statusCode?: number } | undefined)?.statusCode === 429 ? 'limited' : 'error';
    },
    async finish() {
      if (!active) return;
      await recordMcpActivity({
        connectionId: connection.id, userId: connection.userId, clientId: connection.clientId,
        surface, kind: active.operation.kind, outcome: !executed && outcome === 'ok' ? 'error' : outcome,
        tool: active.name, durationMs: Date.now() - started, log: settings.enableLogging,
      });
    },
  };
}
