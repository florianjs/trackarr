// N members sign in at the same instant (cold settings cache): the case that froze the pool
import http from 'k6/http';
import exec from 'k6/execution';
import { Rate, Trend } from 'k6/metrics';
const WEB = 'https://trackarr.localhost';
const N = Number(__ENV.N || 60);
const ok = new Rate('login_ok');
const ms = new Trend('login_ms', true);
export const options = {
  scenarios: { burst: { executor: 'per-vu-iterations', vus: N, iterations: 1, maxDuration: '90s' } },
  insecureSkipTLSVerify: true,
  hosts: { 'trackarr.localhost': __ENV.CADDY_IP },
};
export default function () {
  const user = exec.vu.idInTest + Number(__ENV.OFFSET || 5000);
  const headers = { 'X-Test-Client': `10.${(user >> 16) & 255}.${(user >> 8) & 255}.${user & 255}` };
  const start = Date.now();
  const c = http.get(`${WEB}/api/auth/challenge?username=load_u${user}`, { headers, timeout: '80s' });
  const r = c.status === 200
    ? http.post(`${WEB}/api/auth/login`, JSON.stringify({ username: `load_u${user}`, challenge: c.json('challenge'), verifier: __ENV.VERIFIER }), { headers: { ...headers, 'Content-Type': 'application/json', Origin: WEB }, timeout: '80s' })
    : c;
  ok.add(r.status === 200);
  ms.add(Date.now() - start);
}
export function handleSummary(data) {
  const o = data.metrics.login_ok.values, t = data.metrics.login_ms.values;
  return { stdout: `logins ok ${o.passes}/${o.passes + o.fails}, median ${t.med.toFixed(0)} ms, max ${t.max.toFixed(0)} ms\n` };
}
