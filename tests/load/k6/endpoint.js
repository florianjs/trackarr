// One URL at a fixed rate, to see what a single endpoint costs:
// ./k6.sh endpoint.js name URL_PATH=/api/branding RATE=200 DURATION=20s
import http from 'k6/http';
const WEB = __ENV.WEB_URL || 'https://trackarr.localhost';
export const options = {
  scenarios: { one: { executor: 'constant-arrival-rate', rate: Number(__ENV.RATE || 100), timeUnit: '1s', duration: __ENV.DURATION || '20s', preAllocatedVUs: 50, maxVUs: 500 } },
  insecureSkipTLSVerify: true,
  hosts: __ENV.CADDY_IP ? { 'trackarr.localhost': __ENV.CADDY_IP } : {},
  summaryTrendStats: ['med', 'p(95)', 'max'],
};
export default function () {
  const n = __VU * 100000 + __ITER;
  http.get(`${WEB}${__ENV.URL_PATH}`, { headers: { 'X-Test-Client': `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` } });
}
export function handleSummary(data) {
  const d = data.metrics.http_req_duration.values, f = data.metrics.http_req_failed.values;
  return { stdout: `${__ENV.URL_PATH} med=${d.med.toFixed(1)}ms p95=${d['p(95)'].toFixed(1)}ms failed=${(f.rate * 100).toFixed(1)}%\n` };
}
