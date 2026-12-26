import { eq } from 'drizzle-orm';
import { db } from '../db';
import { users } from '../db/schema';
import { getIntegratedPluginSettings } from './integratedPlugins';
import { listSitePlugins } from './sitePlugins';
import {
  CONDITION_PLUGINS, conditionRatio, hiddenBy,
  type ConditionPlugin, type ConditionViewer, type HiddenReason, type PageDraft,
} from '../../shared/utils/sitePages';

const DAY = 86_400_000;

async function memberFacts(id: string): Promise<ConditionViewer['member']> {
  const [row] = await db.select({ created: users.createdAt, up: users.uploaded, down: users.downloaded })
    .from(users).where(eq(users.id, id)).limit(1);
  if (!row) return;
  return { days: (Date.now() - row.created.getTime()) / DAY, ratio: conditionRatio(row.up, row.down) };
}

async function activePlugins() {
  const [settings, stored] = await Promise.all([getIntegratedPluginSettings(), listSitePlugins()]);
  const on = new Set<ConditionPlugin>();
  if (settings.shoutboxEnabled) on.add('shoutbox');
  if (settings.rewards) on.add('quests');
  if (settings.watchlistEnabled) on.add('watchlist');
  for (const id of CONDITION_PLUGINS) {
    if (stored.some(row => row.config.id === id && row.enabled)) on.add(id);
  }
  return on;
}

/**
 * Leave out the blocks this viewer must not see, before any of their content
 * is read. Facts are loaded only when a block asks for them. A failed read
 * hides the blocks that depend on it and leaves the rest of the page alone.
 */
export async function visibleBlocks(
  page: PageDraft,
  viewer: Pick<ConditionViewer, 'role' | 'member'> & { userId?: string },
) {
  const uses = (key: 'age' | 'ratio' | 'plugin') => page.blocks.some(block => block.when?.[key]);
  const [member, plugins] = await Promise.all([
    viewer.userId && (uses('age') || uses('ratio')) ? memberFacts(viewer.userId).catch(() => undefined) : viewer.member,
    uses('plugin') ? activePlugins().catch(() => undefined) : undefined,
  ]);
  const now = Date.now();
  const hidden: Record<string, HiddenReason[]> = {};
  const blocks = page.blocks.flatMap(({ when, ...block }) => {
    const reasons = hiddenBy(when, { role: viewer.role, member, plugins }, now);
    if (!reasons.length) return [block];
    hidden[block.id] = reasons;
    return [];
  });
  return { page: { ...page, blocks }, hidden };
}
