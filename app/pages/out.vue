<template>
  <div class="min-h-[65vh] flex items-center justify-center px-4 py-12">
    <section aria-labelledby="external-link-title" class="w-full max-w-xl bg-bg-secondary border border-border rounded-lg p-6 space-y-5">
      <div class="flex items-start gap-3">
        <Icon name="ph:arrow-square-out" class="mt-0.5 text-2xl text-text-muted shrink-0" />
        <div>
          <h1 id="external-link-title" class="text-xl font-semibold text-text-primary">{{ t('externalLink.title') }}</h1>
          <p class="mt-1 text-sm text-text-muted">{{ t('externalLink.intro') }}</p>
        </div>
      </div>

      <template v-if="destination">
        <dl class="rounded border border-border bg-bg-tertiary p-4 space-y-3 text-sm">
          <div>
            <dt class="text-xs text-text-muted">{{ t('externalLink.host') }}</dt>
            <dd class="mt-1 font-medium text-text-primary break-all">{{ destination.hostname }}</dd>
          </div>
          <div>
            <dt class="text-xs text-text-muted">{{ t('externalLink.address') }}</dt>
            <dd class="mt-1 font-mono text-xs text-text-secondary break-all">{{ destination.href }}</dd>
          </div>
        </dl>
        <p class="text-xs text-text-muted">{{ t('externalLink.privacy') }}</p>
        <div class="flex flex-wrap justify-end gap-3">
          <button type="button" class="btn btn-secondary" @click="goBack">{{ t('externalLink.back') }}</button>
          <a :href="destination.href" rel="nofollow noopener noreferrer" referrerpolicy="no-referrer" class="btn btn-primary">
            {{ t('externalLink.continue') }}<Icon name="ph:arrow-square-out" aria-hidden="true" />
          </a>
        </div>
      </template>

      <template v-else-if="mounted && !pending">
        <p class="text-sm text-warning">{{ t('externalLink.invalid') }}</p>
        <div class="flex justify-end">
          <button type="button" class="btn btn-secondary" @click="goBack">{{ t('externalLink.back') }}</button>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { warningDestination, type DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { data: policy, pending } = await useSharedFetch<DescriptionPolicy>('/api/description-policy', { server: false });
const mounted = ref(false);
const destination = computed(() => {
  if (!mounted.value || !route.hash || policy.value?.externalLinkMode !== 'warn') return null;
  // Vue Router decodes route.hash. Read the original fragment so that
  // escaped characters in the destination survive our single decode.
  return warningDestination(window.location.hash, window.location.origin);
});

useHead({ title: () => t('externalLink.title') });

onMounted(() => {
  mounted.value = true;
});

function goBack() {
  if (window.history.length > 1) router.back();
  else navigateTo('/');
}
</script>
