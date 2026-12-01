// Keeps N shoutbox event streams open, as open browser tabs do, for SECONDS.
// node hold-streams.mjs  (env: N=200 SECONDS=240 FIRST_USER=50001 VERIFIER=... WEB=https://trackarr.localhost)
// Run next to a k6 load with SHOUT_POLL=0 to measure what the push really costs.
const WEB = process.env.WEB || 'https://trackarr.localhost';
const N = Number(process.env.N || 200);
const SECONDS = Number(process.env.SECONDS || 240);
const FIRST = Number(process.env.FIRST_USER || 50001);
const ip = (u) => `10.${(u >> 16) & 255}.${(u >> 8) & 255}.${u & 255}`;
let ready = 0, changed = 0, closed = 0, failed = 0;

async function open(user) {
  const headers = { 'X-Test-Client': ip(user) };
  const challenge = await (await fetch(`${WEB}/api/auth/challenge?username=load_u${user}`, { headers })).json();
  const login = await fetch(`${WEB}/api/auth/login`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Origin: WEB },
    body: JSON.stringify({ username: `load_u${user}`, challenge: challenge.challenge, verifier: process.env.VERIFIER }),
  });
  if (!login.ok) { failed++; return; }
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const res = await fetch(`${WEB}/api/shoutbox/stream`, { headers: { ...headers, Cookie: cookie, Accept: 'text/event-stream' } });
  if (!res.ok) { failed++; return; }
  const decoder = new TextDecoder();
  try {
    for await (const chunk of res.body) {
      const text = decoder.decode(chunk);
      if (text.includes('event: ready')) ready++;
      if (text.includes('event: changed')) changed++;
    }
  } catch { /* closed at the end of the run */ }
  closed++;
}

for (let i = 0; i < N; i++) {
  open(FIRST + i).catch(() => failed++);
  await new Promise((r) => setTimeout(r, 100)); // 10 logins per second
}
console.log(`opening done: ${ready} streams ready, ${failed} failed`);
await new Promise((r) => setTimeout(r, SECONDS * 1000));
console.log(`held ${SECONDS}s: ready=${ready} changed events=${changed} closed by server=${closed} failed=${failed}`);
process.exit(0);
