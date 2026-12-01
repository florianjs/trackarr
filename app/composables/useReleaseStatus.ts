import type { ReleaseStatus } from '~~/shared/utils/releases';

/**
 * Installed version against the published releases, for admins only: the
 * security update banner and the Version & Updates card share this state.
 * The server keeps GitHub's answer for a few hours, so asking on every page
 * costs nothing; `check()` (the refresh button) asks GitHub again.
 */
export function useReleaseStatus() {
  const { user } = useUserSession();
  const isAdmin = computed(() => Boolean(user.value?.isAdmin));

  const { data: status, pending } = useLazyFetch<ReleaseStatus & { checkedAt: string | null }>(
    '/api/admin/system/version',
    { key: 'release-status', server: false, immediate: isAdmin.value, watch: false }
  );

  async function check() {
    try {
      status.value = await $fetch('/api/admin/system/version', { query: { refresh: '1' } });
    } catch (error) {
      console.error('Failed to check for updates:', error);
    }
  }

  return { status, pending, check, isAdmin };
}
