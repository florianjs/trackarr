import { DEFAULT_DESCRIPTION_POLICY, type DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';

/**
 * Links and images to other sites allowed in descriptions (admin setting).
 * Descriptions render in the browser only, so this is not fetched on the
 * server; until it arrives the default applies, which blocks the most.
 */
export function useDescriptionPolicy() {
  const { data } = useLazyFetch<DescriptionPolicy>('/api/description-policy', {
    key: 'description-policy',
    server: false,
    default: () => DEFAULT_DESCRIPTION_POLICY,
  });
  return computed(() => data.value ?? DEFAULT_DESCRIPTION_POLICY);
}
