<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center gap-2">
        <Icon name="ph:link-break" class="text-text-muted" />
        <h3 class="text-sm font-medium text-text-primary">{{ t('safeguards.admin.descriptions.title') }}</h3>
      </div>
    </div>
    <div v-if="fetchError && !form" class="card-body flex flex-wrap items-center justify-between gap-3 text-sm">
      <span class="text-error">{{ t('safeguards.error') }}</span>
      <button type="button" class="btn text-xs" :disabled="pending" @click="() => refresh()">
        {{ t('safeguards.retry') }}
      </button>
    </div>
    <div v-if="form" class="card-body space-y-5">
      <p class="text-xs text-text-muted">{{ t('safeguards.admin.descriptions.intro') }}</p>
      <div v-if="message" class="text-xs px-3 py-2 rounded border" :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'">
        {{ message.text }}
      </div>

      <!-- Links to other sites -->
      <div class="space-y-2">
        <label for="external-link-mode" class="block text-sm text-text-primary">
          {{ t('safeguards.admin.descriptions.linkMode') }}
        </label>
        <select id="external-link-mode" v-model="form.externalLinkMode" class="input w-full max-w-md" :disabled="saving" @change="save()">
          <option value="block">{{ t('safeguards.admin.descriptions.linkModeBlock') }}</option>
          <option value="warn">{{ t('safeguards.admin.descriptions.linkModeWarn') }}</option>
          <option value="direct">{{ t('safeguards.admin.descriptions.linkModeDirect') }}</option>
        </select>
        <p class="text-xs text-text-muted">{{ t('safeguards.admin.descriptions.linkModeHint') }}</p>
      </div>

      <!-- Images hosted on other sites -->
      <div class="space-y-2 pt-4 border-t border-border">
        <label class="flex items-center gap-2 text-sm text-text-primary">
          <input v-model="form.blockExternalImages" type="checkbox" :disabled="saving" @change="save()" />
          {{ t('safeguards.admin.descriptions.blockImages') }}
        </label>
        <p class="text-xs text-text-muted">{{ t('safeguards.admin.descriptions.blockImagesHint') }}</p>
      </div>

      <!-- Trusted hosts -->
      <div class="space-y-2 pt-4 border-t border-border">
        <label class="block">
          <span class="block text-sm text-text-primary mb-1">{{ t('safeguards.admin.descriptions.trustedHosts') }}</span>
          <textarea
            v-model="hostsDraft"
            rows="4"
            spellcheck="false"
            :disabled="saving"
            placeholder="pixhost.to"
            class="w-full bg-bg-tertiary border border-border rounded px-3 py-2 text-xs font-mono text-text-primary disabled:opacity-50"
          />
        </label>
        <p class="text-xs text-text-muted">{{ t('safeguards.admin.descriptions.trustedHostsHint') }}</p>
        <button type="button" class="btn text-xs" :disabled="saving" @click="save()">
          {{ t('safeguards.admin.descriptions.saveHosts') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DescriptionPolicy } from '~~/shared/utils/descriptionPolicy';

const { t } = useI18n();
const { data: form, error: fetchError, pending, refresh } = await useFetch<DescriptionPolicy>(
  '/api/admin/security/descriptions'
);
const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
// One host per line; kept apart from the saved list so typing survives a toggle
const hostsDraft = ref((form.value?.trustedHosts ?? []).join('\n'));

const draftHosts = () =>
  hostsDraft.value
    .split(/[\s,]+/)
    .map((host) => host.trim())
    .filter(Boolean);

async function save() {
  if (!form.value) return;
  saving.value = true;
  message.value = null;
  try {
    form.value = await $fetch<DescriptionPolicy>('/api/admin/security/descriptions', {
      method: 'PUT',
      body: {
        externalLinkMode: form.value.externalLinkMode,
        blockExternalImages: form.value.blockExternalImages,
        trustedHosts: draftHosts(),
      },
    });
    hostsDraft.value = form.value.trustedHosts.join('\n');
    // Pages already open keep the old policy until their next load
    await refreshNuxtData('shared:/api/description-policy');
    message.value = { ok: true, text: t('safeguards.admin.saved') };
  } catch (err) {
    message.value = { ok: false, text: (err as { data?: { message?: string } }).data?.message ?? t('safeguards.error') };
    // Checkboxes already flipped: reload what is saved, keep the typed hosts
    const saved = await $fetch<DescriptionPolicy>('/api/admin/security/descriptions').catch(() => null);
    if (saved) form.value = saved;
  } finally {
    saving.value = false;
  }
}
</script>
