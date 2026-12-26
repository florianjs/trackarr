const COLUMNS = { cpu: 'CPU (ms)', html: 'HTML (KB)', gzip: 'gzip (KB)', queries: 'SQL queries', calls: 'Browser API calls' };
// CPU depends on the machine: it is reported, never a failure
const LIMITS = { html: (budget) => budget * 1.05, queries: (budget) => budget + 0.5, calls: (budget) => budget };

export function overBudget(results, budget) {
  return Object.entries(results).flatMap(([page, row]) => !budget[page] ? [`${page} has no budget`] : Object.entries(LIMITS).flatMap(([name, limit]) =>
    row[name] == null || budget[page][name] == null || row[name] <= limit(budget[page][name]) ? []
      : [`${page}, ${COLUMNS[name]}: ${row[name]} instead of ${budget[page][name]}`]));
}

/** The new reference. What was not measured (no Chrome) keeps its budget */
export function nextBudget(results, budget) {
  return Object.fromEntries(Object.entries(results).map(([page, row]) => [page, { ...row, calls: row.calls ?? budget[page]?.calls ?? null }]));
}

export function table(results, budget) {
  const cell = (row, reference, name) => row[name] == null ? 'not measured'
    : row[name] + (reference?.[name] == null || reference[name] === row[name] ? '' : ` (${reference[name]})`);
  return [
    `| Page | ${Object.values(COLUMNS).join(' | ')} |`,
    `| --- |${' ---: |'.repeat(Object.keys(COLUMNS).length)}`,
    ...Object.entries(results).map(([page, row]) => `| ${page} | ${Object.keys(COLUMNS).map((name) => cell(row, budget[page], name)).join(' | ')} |`),
    '', 'In brackets: the reference, when it differs.',
  ].join('\n');
}
