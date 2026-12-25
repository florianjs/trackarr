/** The administrator's currency name is literal text, never an i18n message. */
export function useBonusUnit() {
  const appearance = useAppearance();
  const { t } = useI18n();
  const unitName = computed(() => appearance.value.layout.pointName?.trim());
  const bonusAmount = (n: string | number, key = 'bonus.points') =>
    unitName.value ? `${n} ${unitName.value}` : t(key, { n });
  return { unitName, bonusAmount };
}

// Keep the account menu and the optional balance in sync.
export const refreshBarBalance = () => refreshNuxtData('bar-balance');
