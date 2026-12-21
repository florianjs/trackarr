// Timer ticks wait for the current request. User actions can start a newer
// request immediately, in which case the previous result must be ignored.
export function createPollSchedule(interval = 0) {
  let pending: { startedAt: number } | undefined;
  let quiet = 0;
  let nextPoll = 0;

  return {
    due() {
      return !pending && Date.now() + 100 >= nextPoll;
    },
    start() {
      pending = { startedAt: Date.now() };
      return pending;
    },
    finish(request: { startedAt: number }, unchanged = false) {
      if (request !== pending) return false;
      pending = undefined;
      // Wait two intervals after five quiet checks and three after ten.
      quiet = unchanged ? quiet + 1 : 0;
      nextPoll = request.startedAt + interval * (1 + Math.min(2, Math.floor(quiet / 5)));
      return true;
    },
    reset() {
      pending = undefined;
      quiet = nextPoll = 0;
    },
  };
}

export async function noticeFingerprint(snapshot: () => string | undefined) {
  const state = snapshot();
  if (!state) return;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  // The inbox can update the badge while the digest is running.
  if (state !== snapshot()) return;
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
