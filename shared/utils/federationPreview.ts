import { BATCH, INTERVAL, MAX_BATCH_BYTES } from './federationLimits';

// Planning allowance for database rows/indexes and one temporary batch.
// This is neither a quota nor a measurement of the remote server.
export function transferPlan(count:number, bytes:number) {
  const batches = Math.max(Math.ceil(count/BATCH), Math.ceil(bytes/MAX_BATCH_BYTES));
  return {
    bytes:count ? Math.ceil(bytes*1.25) + count*4096 + MAX_BATCH_BYTES : 0,
    minutes:Math.max(0,batches-1)*INTERVAL/60_000,
  };
}

export interface OfferCategory {
  id: string;
  name: string;
  candidates: number;
  bytes: number;
  excluded: number;
  incomplete: number;
}

export interface CheckedCategory {
  category: string;
  valid: number;
  sensitive: number;
  incompatible: number;
  bytes: number;
}

export function previewSelection(categories: OfferCategory[], saved: string[], selected: string[]) {
  const before = new Set(saved);
  const after = new Set(selected);
  const totals = { candidates:0, bytes:0, excluded:0, incomplete:0, added:0, removed:0 };
  for (const row of categories) {
    if (!after.has(row.id)) {
      if (before.has(row.id)) totals.removed += row.candidates;
      continue;
    }
    if (!before.has(row.id)) totals.added += row.candidates;
    totals.candidates += row.candidates;
    totals.bytes += row.bytes;
    totals.excluded += row.excluded;
    totals.incomplete += row.incomplete;
  }
  return totals;
}

export function mergeChecks(previous: CheckedCategory[], page: CheckedCategory[]) {
  const rows = new Map(previous.map(row => [row.category, { ...row }]));
  for (const item of page) {
    const row = rows.get(item.category);
    if (!row) rows.set(item.category, { ...item });
    else {
      row.valid += item.valid;
      row.sensitive += item.sensitive;
      row.incompatible += item.incompatible;
      row.bytes += item.bytes;
    }
  }
  return [...rows.values()];
}
