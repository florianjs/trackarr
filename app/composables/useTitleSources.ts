import { animationProviders, type AnimationProvider, type TitleSource } from '~~/shared/utils/animation';

export function useTitleSources() {
  const { data } = useFetch<{ enabled: boolean } & Record<AnimationProvider, boolean>>('/api/tmdb/status', {
    server: false, key: 'title-sources',
  });
  const animation = computed(() => animationProviders.filter(source => data.value?.[source]));
  const sources = computed<TitleSource[]>(() => data.value?.enabled ? ['tmdb', ...animation.value] : animation.value);
  return { animation, sources };
}
