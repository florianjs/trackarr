<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>

<script setup lang="ts">
import { authDocumentDescription, authDocumentTitle, plainBrandingText, type AuthBranding } from '~/utils/authBranding';
import { publicShareImage, publicShareUrl, shouldLoadShareBranding } from '~/utils/shareMetadata';

// Light/dark/system theme on <html>, for every layout (auth pages included)
useThemeAttribute();

// lang and dir on <html>: Arabic reads right to left (issue #167)
const { localeProperties } = useI18n();
useHead({
  htmlAttrs: {
    lang: () => localeProperties.value.language,
    dir: () => localeProperties.value.dir ?? 'ltr',
  },
});

const route = useRoute();
if (import.meta.server && shouldLoadShareBranding(route.path)) {
  const request = useRequestURL({ xForwardedHost: true, xForwardedProto: true });
  const { data: branding } = await useSharedFetch<AuthBranding & { siteSubtitle: string | null }>('/api/branding');
  const title = authDocumentTitle(branding.value);
  // Without a subtitle, repeat the name: nothing says what kind of site it is
  const description = authDocumentDescription(branding.value) || title;
  const image = publicShareImage(request, branding.value?.siteLogoImage || branding.value?.siteFavicon);
  useSeoMeta({
    description,
    ogType: 'website',
    ogTitle: title,
    ogDescription: description,
    ogSiteName: plainBrandingText(branding.value?.siteName) || title,
    ogUrl: publicShareUrl(request),
    ogImage: image,
    ogImageAlt: title,
    twitterCard: 'summary',
    twitterTitle: title,
    twitterDescription: description,
    twitterImage: image,
    twitterImageAlt: title,
  });
}
</script>
