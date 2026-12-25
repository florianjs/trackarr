import { type DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';

// A forum post can contain an image. Until the administrator's setting arrives,
// do not give a built-in trusted image host a chance to receive the reader's IP.
const LOADING_FORUM_POLICY: DescriptionPolicy = {
  externalLinkMode: 'block',
  blockExternalImages: true,
  trustedHosts: [],
};

export function useForumDescriptionPolicy() {
  const { data } = useSharedFetch<DescriptionPolicy>('/api/description-policy', {
    lazy: true,
    server: false,
  });
  return computed(() => data.value ?? LOADING_FORUM_POLICY);
}
