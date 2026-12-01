import { DEFAULT_DESCRIPTION_POLICY, type DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';

/**
 * Links and images to other sites allowed in descriptions (admin setting).
 * Until it arrives the default applies, which blocks the most.
 */
export function useDescriptionPolicy() {
  const { data } = useSharedFetch<DescriptionPolicy>('/api/description-policy', { lazy: true });
  return computed(() => data.value ?? DEFAULT_DESCRIPTION_POLICY);
}
