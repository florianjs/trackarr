<template>
  <div class="space-y-5">
    <div class="card">
      <label class="card-body flex gap-4 items-center justify-between">
        <span><strong>{{ t('admin.layout.globalTrophies') }}</strong>
          <span class="block text-sm mt-1 text-text-secondary">{{ t('admin.layout.trophyHint') }}</span>
        </span>
        <ToggleSwitch :aria-label="t('admin.layout.globalTrophies')" :model-value="!!branding?.trophiesEnabled"
          :disabled="busy || !branding" @update:model-value="toggleSite" />
      </label>
    </div>
    <div class="flex items-center justify-between gap-3 flex-wrap">
      <div class="flex flex-wrap gap-2 min-w-0">
        <select v-model="status" class="input" :aria-label="t('rewards.title')">
          <option value="all">{{ t('common.all') }}</option>
          <option value="on">{{ t('common.enabled') }}</option>
          <option value="off">{{ t('common.disabled') }}</option>
        </select>
        <input v-model="search" type="search" class="input w-full sm:w-72" :placeholder="t('common.search')" :aria-label="t('common.search')" />
      </div>
      <button class="btn btn-primary" :disabled="busy" @click="edit()"><Icon name="ph:plus" />{{ t('common.add') }}</button>
    </div>
    <form v-if="draft" class="card" @submit.prevent="save()">
      <fieldset :disabled="busy" class="card-body space-y-5 min-w-0">
        <div class="grid md:grid-cols-3 gap-3">
          <label>{{ t('common.name') }}<input ref="field" v-model.trim="draft.name" class="input w-full" required maxlength="44" /></label>
          <label>{{ t('rewards.condition') }}
            <select v-model="draft.metric" class="input w-full">
              <option v-for="key in metrics" :key="key" :value="key">{{ t(key === 'bio' ? 'rewards.bioLength' : 'rewards.' + key) }}</option>
            </select>
          </label>
          <label>{{ t('rewards.threshold') }}<input v-model.number="draft.target" class="input w-full" type="number" :step="step" :min="step" :max="maximum" required /></label>
        </div>
        <label v-if="!['price', 'quest'].includes(draft.metric)" class="flex gap-2 items-center">
          <input v-model="draft.secret" type="checkbox" />{{ t('rewards.secret') }}
        </label>
        <div class="art-picker">
          <img width="80" height="80" class="rounded-full" :src="preview || trophyArt(draft.icon, draft.image)" :alt="t('rewards.icon')" />
          <div class="space-y-2">
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-secondary" @click="picker?.click()"><Icon name="ph:upload-simple" />{{ t('poster.choose') }}</button>
              <button v-if="preview || draft.image" type="button" class="btn" @click="selectIcon(draft.icon)">{{ t('common.remove') }}</button>
              <input ref="picker" hidden type="file" accept="image/png,image/jpeg,image/webp" @change="pickImage" />
            </div>
            <p class="text-xs text-text-secondary">{{ t('rewards.imageHint') }}</p>
          </div>
        </div>
        <div class="flex gap-2 flex-wrap">
          <button v-for="icon in trophyIconCount" :key="icon" type="button" class="rounded-full p-1 border-2"
            :class="!preview && !draft.image && draft.icon === icon ? 'border-current' : 'border-transparent'" :aria-pressed="!preview && !draft.image && draft.icon === icon" @click="selectIcon(icon)">
            <img class="rounded-full" width="48" height="48" :src="trophyArt(icon)" :alt="t('rewards.icon') + ' ' + icon" />
          </button>
        </div>
        <div class="flex gap-2 justify-end">
          <button class="btn" type="button" @click="clearPreview(); draft = null">{{ t('common.cancel') }}</button>
          <button class="btn btn-primary" type="submit" :disabled="!draft.name">{{ t('common.save') }}</button>
        </div>
      </fieldset>
    </form>
    <p v-if="error" role="alert">{{ t('common.error') }}</p>
    <div class="card divide-y divide-border">
      <div v-for="item in filtered" :key="item.id" class="flex items-center flex-wrap gap-3 p-3">
        <img class="rounded-full" :class="{ 'grayscale opacity-50': !item.enabled }" width="50" height="50" :src="trophyArt(item.icon, item.image)" alt="" />
        <div class="flex-1 min-w-32 break-words"><strong>{{ trophyName(item) }}</strong> <span v-if="item.secret" class="text-xs text-text-secondary"> · {{ t('rewards.secret') }}</span>
          <p class="text-sm text-text-secondary">{{ t(item.metric === 'bio' ? 'rewards.bioLength' : 'rewards.' + item.metric) }} · {{ item.target }}</p>
        </div>
        <label class="inline-flex items-center gap-2 text-sm sm:min-w-32" :class="item.enabled ? 'text-success' : 'text-text-muted'">
          <ToggleSwitch :aria-label="trophyName(item)" :model-value="item.enabled" :disabled="busy" @update:model-value="toggle(item.id, $event)" />
          {{ t(item.enabled ? 'common.enabled' : 'common.disabled') }}
        </label>
        <button class="btn btn-secondary" :disabled="busy" @click="edit(item)">{{ t('common.edit') }}</button>
        <button class="btn text-red-400" :disabled="busy" :aria-label="t('common.delete') + ' ' + trophyName(item)" @click="save(item)"><Icon name="ph:trash" /></button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { toWebP } from '~/utils/webp';
import { metrics, trophyArt, trophyIconCount, type Trophy } from '~~/shared/utils/trophies';
import { useNotificationStore } from '~/stores/notifications';
const { t } = useI18n();
const trophyName = useTrophyName();
const notices = useNotificationStore();
const { data: items, error, refresh } = await useFetch('/api/admin/trophies');
const draft = ref<Trophy | null>(null);
const original = ref<Trophy>();
const field = ref<HTMLInputElement>();
const busy = ref(false);
const search = ref('');
const { data: branding, refresh: refreshBranding } = await useSharedFetch<{ trophiesEnabled: boolean }>('/api/branding');
async function toggleSite(enabled: boolean) {
  busy.value = true;
  try {
    await $fetch('/api/admin/trophies', {method:'PUT', body:{enabled}});
    await refreshBranding();
    notices.success(t('common.saved'));
  } catch { notices.error(t('common.error')); }
  finally { busy.value = false; }
}
const status = ref('all');
async function toggle(id: string, enabled: boolean) {
  if (busy.value) return;
  busy.value = true;
  try {
    await $fetch('/api/admin/trophies', { method: 'POST', body: { action: 'toggle', id, enabled } });
    await refresh();
  } catch {
    notices.error(t('common.error'));
  } finally { busy.value = false; }
}
const filtered = computed(() => items.value?.filter(item => (status.value === 'all' || item.enabled === (status.value === 'on')) && trophyName(item).toLowerCase().includes(search.value.trim().toLowerCase())));
const picker = ref<HTMLInputElement>();
const photo = shallowRef<File>();
const preview = ref('');
function clearPreview() {
  if (preview.value) URL.revokeObjectURL(preview.value);
  photo.value = undefined;
  preview.value = '';
}
onBeforeUnmount(clearPreview);
function selectIcon(icon: number) {
  if (!draft.value) return;
  clearPreview();
  draft.value.image = null;
  draft.value.icon = icon;
}
async function pickImage() {
  const file = picker.value?.files?.[0];
  if (!file || !picker.value) return;
  picker.value.value = '';
  busy.value = true;
  try {
    const image = await toWebP(file, 'trophy');
    clearPreview();
    photo.value = image;
    preview.value = URL.createObjectURL(image);
  } catch {
    notices.error(t('appearance.images.failed'));
  } finally { busy.value = false; }
}
const step = computed(() => ['gib', 'ratio'].includes(draft.value?.metric ?? '') ? 0.01 : 1);
const maximum = computed(() => {
  switch (draft.value?.metric) {
    case 'avatar': case 'quest': return 1;
    case 'bio': return 300;
    case 'filters': return 30;
    default: return 1000000000;
  }
});
watch(() => draft.value?.metric, metric => {
  if (!draft.value) return;
  if (metric === 'price' || metric === 'quest') draft.value.secret = false;
  if (draft.value.target > maximum.value) draft.value.target = maximum.value;
});
async function edit(item?: Trophy) {
  clearPreview();
  original.value = item;
  draft.value = item ? { ...item, name: trophyName(item) } : { id: '', name: '', icon: 1, metric: 'uploads', target: 1, secret: false };
  await nextTick();
  field.value?.focus();
  field.value?.scrollIntoView({ block: 'center' });
}
async function save(remove?: Trophy) {
  const source = remove ?? draft.value;
  if (busy.value || !source || (remove && !await requestConfirmation(t('rewards.delete', { name: trophyName(remove) })))) return;
  const { id, icon, metric, target, secret } = source;
  const name = original.value && source.name === trophyName(original.value) ? original.value.name : source.name;
  busy.value = true;
  try {
    const payload = remove ? { action: 'delete', id } : {
      action: id ? 'update' : 'create', id, item: { name, icon, metric, target, secret },
      removeImage: source.image === null,
    };
    const form = new FormData();
    if (!remove && photo.value) {
      form.append('payload', JSON.stringify(payload));
      form.append('image', photo.value);
    }
    await $fetch('/api/admin/trophies', { method: 'POST', body: !remove && photo.value ? form : payload });
    if (!remove || draft.value?.id === id) {
      clearPreview();
      draft.value = null;
      search.value = '';
    }
    await refresh();
    notices.success(t('common.saved'));
  } catch {
    notices.error(t('common.error'));
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.art-picker { display:flex; flex-wrap:wrap; align-items:center; gap:18px; padding:16px; border-radius:14px; background:linear-gradient(110deg,color-mix(in srgb,var(--site-tone,#bbaaff) 12%,transparent),transparent); border:1px dashed rgb(var(--line)) }
.art-picker img { box-shadow:0 6px 24px #0003 }
button[aria-pressed=true] { color:var(--site-tone,#bbaaff) }
</style>
