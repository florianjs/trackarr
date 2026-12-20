export function useDemoMode() {
  const { data } = useNuxtData<{ demoMode?: boolean }>('shared:/api/branding');
  // Undefined while branding is pending or unavailable.
  return computed(() => data.value?.demoMode);
}
