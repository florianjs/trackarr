/** How often an open page asks the server whether the canary still stands */
const REVALIDATE_MS = 5 * 60_000;
const TICK_MS = 60_000;

/**
 * Clock for everything that shows the warrant canary. A page left open must
 * follow it on its own:
 *
 * - `now` ticks every minute and when the tab comes back, so that "valid"
 *   turns into "expired" at the expiry and not at the next reload;
 * - `revalidate` (optional) is called at most every 5 minutes while the tab is
 *   visible, so that a canary withdrawn by an admin leaves open pages too. An
 *   expiry timer alone would keep the withdrawn statement until its old date.
 *
 * `now` is null until the page is mounted: the server render has no reader's
 * clock to judge with.
 */
export function useCanaryClock(revalidate?: () => Promise<unknown> | unknown) {
  const now = ref<Date | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastRevalidation = 0;

  const tick = () => {
    now.value = new Date();
    if (!revalidate || document.visibilityState !== 'visible') return;
    if (now.value.getTime() - lastRevalidation < REVALIDATE_MS) return;
    lastRevalidation = now.value.getTime();
    // A failed check changes nothing: the next one will tell
    void Promise.resolve(revalidate()).catch(() => {});
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') tick();
  };

  onMounted(() => {
    // What the page was rendered with is fresh: the first check comes later
    lastRevalidation = Date.now();
    tick();
    timer = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
  });
  onBeforeUnmount(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  });

  return now;
}
