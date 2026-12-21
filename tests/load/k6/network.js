// k6 counts from the client's perspective. Report from the server's.
export function networkSummary(metrics, label, scenario = '') {
  const suffix = scenario ? `{scenario:${scenario}}` : '';
  const values = name => metrics[name + suffix]?.values;
  const requests = values('http_reqs')?.count;
  const inbound = values('data_sent');
  const outbound = values('data_received');
  if (!requests || !inbound || !outbound) return [];
  const perRequest = counter => (counter.count / requests).toFixed(1);
  const mbps = counter => (counter.rate * 8 / 1e6).toFixed(4);
  return [`network ${label} requests=${requests} in_B=${inbound.count} out_B=${outbound.count} ` +
    `in_B/req=${perRequest(inbound)} out_B/req=${perRequest(outbound)} ` +
    `in_Mbit/s=${mbps(inbound)} out_Mbit/s=${mbps(outbound)}`];
}

export function numwant(value = '50') {
  if (!/^\d+$/.test(value) || Number(value) > 82) throw new Error('NUMWANT must be 0–82');
  return Number(value);
}
