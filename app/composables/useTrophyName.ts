export function useTrophyName() {
  const { t } = useI18n();
  return (item: { name: string; nameKey?: string }) => item.nameKey ? t(item.nameKey) : item.name;
}
