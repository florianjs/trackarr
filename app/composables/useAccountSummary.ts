/**
 * Balance, avatar and equipped items of the member. The menu and the optional
 * balance share one request, refreshed by refreshBarBalance().
 */
export async function useAccountSummary(server = false) {
  const { user } = useUserSession();
  const request = useRequestFetch();
  const { data: account } = await useAsyncData('bar-balance', async () => {
    const id = user.value?.id;
    if (!id) return { id, summary: undefined };
    const me = await request('/api/bonus/me', { query: { summary: 1 } });
    const equipped = (type: string) => me.inventory.find(item => item.type === type && item.equipped)?.variant;
    return { id, summary: {
      points: me.enabled ? me.points : null, avatarUrl: me.avatarUrl,
      frame: equipped('avatar_frame'), color: equipped('name_color'),
    } };
  }, { server, watch: [() => user.value?.id] });
  return computed(() => account.value?.id === user.value?.id ? account.value?.summary : undefined);
}
