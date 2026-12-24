import { useEventListener } from '@vueuse/core';

/**
 * For work that only lives in the open tab: keeps the screen on when the
 * browser allows it, and asks before the tab is closed or the page left.
 */
export function useLongJob(message: () => string) {
  const active = ref(false);
  let lock: WakeLockSentinel | undefined;
  let asking = false;

  async function hold() {
    // Browsers drop the lock when the tab is hidden, and refuse it on battery saver
    if (asking || !active.value || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    // One request at a time, or a second lock would never be released
    asking = true;
    const taken = await navigator.wakeLock.request('screen').catch(() => undefined);
    asking = false;
    if (active.value) lock = taken;
    else void taken?.release();
  }
  function release() {
    void lock?.release().catch(() => {});
    lock = undefined;
  }

  watch(active, (on) => { if (on) void hold(); else release(); });
  if (import.meta.client) {
    useEventListener(document, 'visibilitychange', () => { void hold(); });
    useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => { if (active.value) event.preventDefault(); });
  }
  const confirmed = async () => !active.value || await requestConfirmation(message());
  onBeforeRouteLeave(confirmed);
  onBeforeRouteUpdate(confirmed);
  onScopeDispose(() => { active.value = false; release(); });
  return active;
}
