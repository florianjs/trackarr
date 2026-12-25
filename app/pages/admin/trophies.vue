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
          <option value="quest">{{ t('quests.builder.filter') }}</option>
          <option value="on">{{ t('common.enabled') }}</option>
          <option value="off">{{ t('common.disabled') }}</option>
        </select>
        <input v-model="search" type="search" class="input w-full sm:w-72" :placeholder="t('common.search')" :aria-label="t('common.search')" />
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-secondary" :disabled="busy" @click="edit(undefined, true)"><Icon name="ph:flag-checkered" />{{ t('quests.builder.newPrize') }}</button>
        <button class="btn btn-primary" :disabled="busy" @click="edit()"><Icon name="ph:plus" />{{ t('common.add') }}</button>
      </div>
    </div>
    <form v-if="draft" class="card" @submit.prevent="save()">
      <fieldset :disabled="busy" class="card-body space-y-5 min-w-0">
        <div class="method">
          <h2>{{ t('quests.builder.assignment') }}</h2>
          <div class="routes">
            <button v-for="way in ways" :key="way.key" type="button" :data-method="way.key"
              :aria-pressed="method === way.key" :disabled="locked && way.key !== 'grant'" @click="method !== way.key && (draft.metric = way.metric)">
              <Icon :name="'ph:' + way.icon" />
              <strong>{{ t('quests.builder.' + way.key) }}</strong>
              <Icon v-if="method === way.key" name="ph:check-circle-fill" class="selected" />
              <small>{{ way.key === 'grant' ? t('quests.builder.attach') : t('quests.builder.' + way.help) }}</small>
            </button>
          </div>
          <div v-if="method === 'grant'" class="info">
            <Icon name="ph:flag-checkered" /><div>
              <strong>{{ t('quests.builder.prize') }}</strong>
              <p v-if="locked">{{ t('quests.builder.linkedHint') }}</p>
              <p v-else>{{ t('quests.builder.prizeHint') }}</p>
            </div>
            <NuxtLink v-if="locked" :to="linkFor(draft.id)">{{ assignment(draft.id) }} ↗</NuxtLink>
          </div>
        </div>
        <div class="spec" :class="method">
          <label>{{ t('common.name') }}<input ref="field" v-model.trim="draft.name" class="input w-full" required maxlength="44" /></label>
          <label v-if="method === 'automatic'">{{ t('rewards.condition') }}
            <select v-model="draft.metric" class="input w-full">
              <option v-for="key in conditions" :key="key" :value="key">{{ t(key === 'bio' ? 'rewards.bioLength' : 'rewards.' + key) }}</option>
            </select>
          </label>
          <label v-if="method !== 'grant' && draft.metric !== 'avatar'">
            {{ method === 'shop' ? unitName || t('quests.milestonePoints') : t('rewards.threshold') }}
            <input v-model.number="draft.target" class="input w-full" type="number" :step="step" :min="step" :max="maximum" required />
          </label>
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
          <div v-if="item.metric === 'quest'" class="source">
            <span><Icon name="ph:flag-checkered" />{{ t('quests.builder.prize') }}</span>
            <NuxtLink v-if="assignment(item.id)" :to="linkFor(item.id)">{{ assignment(item.id) }} ↗</NuxtLink>
            <template v-else-if="item.enabled">
              <NuxtLink :to="linkFor(item.id)">{{ t('quests.nav.label') }} ↗</NuxtLink>
              <NuxtLink :to="{ path: '/admin/quests', query: { rules: '1', reward: item.id } }">{{ t('quests.builder.milestones') }} ↗</NuxtLink>
            </template>
            <span v-else>{{ t('quests.builder.available') }}</span>
          </div>
          <p v-else class="text-sm text-text-secondary">
            {{ item.metric === 'price' ? bonusAmount(item.target) : t(item.metric === 'bio' ? 'rewards.bioLength' : 'rewards.' + item.metric) + ' · ' + item.target }}
          </p>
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
const { unitName, bonusAmount } = useBonusUnit();
const route = useRoute();
const { data: quests } = await useFetch('/api/admin/quests');
const { data: settings } = await useFetch('/api/admin/quests/settings');
const ways = [
  { key: 'automatic', icon: 'medal-duotone', metric: 'uploads', help: 'automaticHint' },
  { key: 'grant', icon: 'flag-checkered-duotone', metric: 'quest', help: 'grant' },
  { key: 'shop', icon: 'storefront-duotone', metric: 'price', help: 'shopHint' },
] as const;
const conditions = metrics.filter(m => m !== 'quest' && m !== 'price');
const method = computed(() => draft.value?.metric === 'quest' ? 'grant' : draft.value?.metric === 'price' ? 'shop' : 'automatic');
const questFor = (id: string) => quests.value?.find(row => row.rewardTrophyId === id);
const stepFor = (id: string) => settings.value?.ladder.find(step => step.trophyId === id);
function assignment(id: string) {
  const count = stepFor(id)?.days;
  const name = count ? t('quests.seedStreak') + ' · ' + t('quests.days', { count },count) : questFor(id)?.name;
  return name ? t('quests.builder.linked', { name }) : '';
}
function linkFor(id: string) {
  const quest = questFor(id);
  return { path: '/admin/quests', query: quest ? { quest: quest.id } : stepFor(id) ? { rules: '1' } : { reward: id } };
}
const locked = computed(() => !!draft.value?.id && !!assignment(draft.value.id));
onMounted(() => { if (route.query.new === 'quest') void edit(undefined, true); });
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
const filtered = computed(() => items.value?.filter(item => (status.value === 'quest' ? item.metric === 'quest' : status.value === 'all' || item.enabled === (status.value === 'on')) && trophyName(item).toLowerCase().includes(search.value.trim().toLowerCase())));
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
  if (metric === 'quest' || metric === 'avatar' || draft.value.target > maximum.value) draft.value.target = maximum.value;
  if (!['gib','ratio'].includes(metric ?? '')) draft.value.target = Math.ceil(draft.value.target);
});
async function edit(item?: Trophy, quest = false) {
  clearPreview();
  original.value = item;
  draft.value = item ? { ...item, name: trophyName(item) } : { id: '', name: '', icon: 1, metric: quest ? 'quest' : 'uploads', target: 1, secret: false };
  await nextTick();
  field.value?.focus({ preventScroll: true });
  field.value?.closest('form')?.scrollIntoView({ block: 'start' });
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
      if (!remove && metric === 'quest') status.value = 'quest';
      else if (!remove && status.value === 'quest') status.value = 'all';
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
form { scroll-margin-top:84px; border-radius:16px }
.method h2 { font-size:18px; font-weight:600; margin-bottom:14px }
.routes,.spec { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px }
.routes button { padding:16px; display:grid; grid-template-columns:auto 1fr auto; align-items:center; gap:4px 10px; text-align:start; border-radius:12px; border:1px solid rgb(var(--line-strong)); font-size:15px }
.routes button:hover,.routes button[aria-pressed=true] { border-color:var(--site-tone); background:rgb(var(--free)/.09) }
.routes button:disabled { opacity:.5 }
.routes .iconify { font-size:22px; color:var(--site-tone) }
.routes small { grid-column:2/-1; color:rgb(var(--ink-2)); font-size:13px }
.spec.shop { grid-template-columns:2fr 1fr }
.spec.grant { grid-template-columns:1fr }
.spec label { font-size:13px; font-weight:600 }
.spec .input { margin-top:5px; font-weight:400 }
.info,.source,.source span { display:flex; align-items:center; gap:10px; font-size:13px }
.info { padding:15px; border-radius:12px; margin-top:14px; background:rgb(var(--free)/.07) }
.info p { color:rgb(var(--ink-2)); margin-top:3px }
.info .iconify { font-size:24px; color:var(--site-tone); flex:none }
.info a { margin-inline-start:auto }
.source { flex-wrap:wrap; margin-top:5px }
.source span { border-radius:6px; background:rgb(var(--free)/.11); color:var(--site-tone); padding:3px 8px; gap:5px; font-weight:600 }
.source a,.info a { color:var(--site-tone); overflow-wrap:anywhere }
.source a:hover,.info a:hover { text-decoration:underline }
@media(max-width:1050px) {
  .routes,.spec,.spec.shop { grid-template-columns:minmax(0,1fr) }
  .routes button { padding:12px }
  .info { flex-wrap:wrap }
}
</style>
