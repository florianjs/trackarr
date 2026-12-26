<template>
  <form class="grid gap-6 lg:grid-cols-2 border-t border-border p-5 text-sm" @submit.prevent="submit">
    <fieldset class="space-y-4 min-w-0" :disabled="saving">
      <label>{{ t('plugins.sponsorName') }}
        <input v-model.trim="title" class="input" required maxlength="80" dir="auto" />
      </label>
      <label>{{ t('plugins.destination') }}
        <input v-model.trim="destination" class="input" type="url" required maxlength="512" dir="ltr"
          placeholder="https://example.org" :aria-invalid="!!destination && !host" />
        <span v-if="destination && !host" class="text-error">{{ t('plugins.invalidLink') }}</span>
      </label>
      <label>{{ t('plugins.sponsorImage') }}
        <input type="file" accept="image/png,image/jpeg,image/webp" class="input min-w-0" @change="pick" />
        <span v-if="imageError" class="text-error" role="alert">{{ t('plugins.badSponsor') }}</span>
      </label>
      <label>{{ t('plugins.alt') }}
        <input v-model.trim="alt" class="input" required maxlength="180" dir="auto" />
      </label>
      <div class="grid gap-3 sm:grid-cols-2">
        <label>{{ t('plugins.starts') }}<input v-model="start" type="datetime-local" class="input" required /></label>
        <label>{{ t('plugins.ends') }}<input v-model="end" type="datetime-local" class="input" required /></label>
      </div>
      <fieldset class="flex flex-wrap gap-3">
        <legend class="mb-2">{{ t('plugins.exempt') }}</legend>
        <label v-for="role in PAGE_ROLES" :key="role" class="choice">
          <input v-model="exempt" type="checkbox" :value="role" />
          {{ t(role === 'staff' ? 'common.moderator' : 'sitePages.' + role) }}
        </label>
        <label v-for="role in roles" :key="role.id" class="choice">
          <input v-model="exemptRoles" type="checkbox" :value="role.id" /> <bdi>{{ role.name }}</bdi>
        </label>
        <button v-if="error" type="button" class="underline text-error" @click="refresh()">{{ t('common.refresh') }}</button>
      </fieldset>
      <p v-if="invalid" class="text-error" role="alert">{{ t('plugins.sponsorIncomplete') }}</p>
      <button type="submit" class="btn btn-primary">{{ t(saving ? 'common.saving' : 'common.save') }}</button>
    </fieldset>
    <div class="min-w-0 sample">
      <p class="mb-3 text-text-secondary">{{ t('plugins.preview') }}</p>
      <PluginSponsor v-if="image && !imageError" :key="image" preview @unavailable="imageError = true"
        :creative="{ title: title || t('plugins.sponsorName'), alt, image, host, endsAt: end }" />
      <div v-else class="empty"><Icon name="ph:handshake-duotone" class="text-4xl" />{{ t('plugins.sponsorImage') }}</div>
    </div>
  </form>
</template>
<script setup lang="ts">
import { PAGE_ROLES } from '~~/shared/utils/sitePages';
import { SPONSOR_BYTES, sponsorHost, sponsorSchema, type Sponsor } from '~~/shared/utils/sponsor';
const props = defineProps<{ initial?: Sponsor; revision: number; saving: boolean }>();
const emit = defineEmits<{ submitSponsor: [config: Sponsor, media?: File] }>();
const { t } = useI18n();
const { data: roles, error, refresh } = await useFetch<{ id: string; name: string }[]>('/api/admin/roles');
const initial = props.initial;
const title = ref(initial?.title ?? '');
const alt = ref(initial?.alt ?? '');
const destination = ref(initial?.destination ?? '');
const host = computed(() => sponsorHost(destination.value));
const exempt = ref([...(initial?.exempt ?? [])]);
const exemptRoles = ref([...(initial?.exemptRoles ?? [])]);
const invalid = ref(false);
const imageError = ref(false);
const file = ref<File>();
const image = ref(initial?.media ? '/api/admin/plugins/sponsor?v=' + props.revision : '');
function local(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const start = ref(local(new Date(initial?.startsAt ?? Date.now())));
const end = ref(local(new Date(initial?.endsAt ?? Date.now() + 7 * 86400000)));
function release() {
  if (file.value) URL.revokeObjectURL(image.value);
}
onBeforeUnmount(release);
function pick(event: Event) {
  const next = (event.target as HTMLInputElement).files?.[0];
  if (!next) return;
  release();
  imageError.value = next.size > SPONSOR_BYTES || !['image/png', 'image/jpeg', 'image/webp'].includes(next.type);
  file.value = imageError.value ? undefined : next;
  image.value = file.value ? URL.createObjectURL(file.value) : '';
}
function submit() {
  const config = sponsorSchema.safeParse({
    id: 'sponsor', title: title.value, destination: destination.value, alt: alt.value, media: initial?.media,
    startsAt: new Date(start.value).toJSON(), endsAt: new Date(end.value).toJSON(),
    exempt: exempt.value, exemptRoles: exemptRoles.value,
  });
  invalid.value = !config.success || !image.value || imageError.value || Date.parse(end.value) <= Date.now();
  if (config.success && !invalid.value) emit('submitSponsor', config.data, file.value);
}
</script>
<style scoped>
label { display:grid; gap:6px; min-width:0 }
input { min-width:0 }
.choice { display:flex; align-items:center; overflow-wrap:anywhere }
.sample { container-type:inline-size }
.empty { border:1px dashed rgb(var(--ink-2)/.4); background:rgb(var(--raised)); border-radius:14px; padding:48px 12px; display:grid; gap:10px; justify-items:center; color:rgb(var(--ink-2)) }
</style>
