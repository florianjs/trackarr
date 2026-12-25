export function notifyTrophyProgress() {
  window.dispatchEvent(new Event('trophy-progress'));
}

type Award = {
  id: string; name: string; nameKey?: string; icon: number; image?: string | null;
  secret: boolean; metric: string; target: number;
};

export function useTrophyToast() {
  const { t, locale } = useI18n();
  const { user } = useUserSession();
  const awards = useState<Award[]>('trophy-toasts:' + user.value?.id, () => []);
  function condition(item: Award) {
    const n = item.target.toLocaleString(locale.value);
    switch (item.metric) {
      case 'quest': return t('rewards.quest');
      case 'avatar': return t('rewards.whyAvatar');
      case 'filters': return t('rewards.whyFilters', { n });
      case 'bio': return t('rewards.whyBio', { n });
      case 'categories': return t('rewards.whyCategories', { n });
      case 'purchases': return t('rewards.whyPurchases', { n });
      case 'night': if (item.target === 1) return t('rewards.whyNight');
    }
    return t('rewards.' + item.metric) + ' ≥ ' + n;
  }
  function celebrate(...items: Award[]) {
    for (const item of items) {
      if (!awards.value.some(a => a.id === item.id)) awards.value.push(item);
    }
  }
  return { awards, celebrate, condition };
}
