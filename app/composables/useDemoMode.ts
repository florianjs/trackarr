export function useDemoMode() {
  const { data } = useNuxtData<{ demoMode?: boolean }>('shared:/api/branding');
  return computed(() => data.value?.demoMode === true);
}
