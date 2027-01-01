<template>
  <div class="space-y-6">
    <div v-if="message" class="text-xs px-3 py-2 rounded border" :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'">
      {{ message.text }}
    </div>

    <!-- Earning rules -->
    <div class="card">
      <div class="card-header">
        <h3 class="text-sm font-medium text-text-primary">{{ t('bonus.admin.settings') }}</h3>
      </div>
      <div v-if="settings" class="card-body space-y-4">
        <label class="flex items-center gap-2 text-sm">
          <input v-model="settings.enabled" type="checkbox" />
          {{ t('bonus.admin.enabled') }}
        </label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label v-for="field in numberFields" :key="field" class="space-y-1">
            <span class="text-xs font-bold text-text-muted">{{ t(`bonus.admin.${field}`) }}</span>
            <input v-model.number="settings[field]" type="number" min="0" step="any" class="input w-full !py-2 text-xs font-mono" />
          </label>
        </div>
        <button class="btn btn-primary !py-2 text-xs" :disabled="saving" @click="saveSettings">{{ t('bonus.admin.save') }}</button>
      </div>
    </div>

    <div v-if="settings" class="card">
      <div class="card-header">
        <h3 class="text-sm font-medium text-text-primary">{{ t('bonus.admin.profileCosmetics') }}</h3>
      </div>
      <div class="card-body flex flex-wrap items-center justify-between gap-3">
        <p class="text-xs text-text-secondary">{{ t('bonus.admin.profileCosmeticsHint') }}</p>
        <NuxtLink to="/admin/appearance?section=profiles" class="btn btn-secondary !py-2 text-xs">
          <Icon name="ph:palette" />{{ t('bonus.admin.profileCosmeticsOpen') }}
        </NuxtLink>
      </div>
    </div>

    <!-- Shop items -->
    <div class="card">
      <div class="card-header flex flex-wrap gap-2 items-center justify-between">
        <h3 class="text-sm font-medium text-text-primary">{{ t('bonus.admin.items') }}</h3>
        <button class="btn btn-secondary !py-1.5 !px-3 text-xs" @click="editItem()">
          <Icon name="ph:plus-bold" class="me-1" />{{ t('bonus.admin.addItem') }}
        </button>
      </div>
      <div class="card-body space-y-3">
        <!-- Editor -->
        <div v-if="draft" ref="editor" class="scroll-mt-24 p-4 rounded border border-border bg-bg-tertiary/50 space-y-3">
          <p class="text-xs font-bold text-text-muted">
            {{ draft.id ? t('bonus.admin.editItem') : t('bonus.admin.addItem') }}
          </p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.name') }}</span>
              <input v-model="draft.name" type="text" maxlength="100" class="input w-full !py-2 text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.type') }}</span>
              <select v-model="draft.type" @change="pick(1)" class="input w-full !py-2 text-xs">
                <option v-for="type in itemTypes" :key="type" :value="type">{{ t(`bonus.admin.types.${type}`) }}</option>
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.price') }}</span>
              <input v-model.number="draft.price" type="number" min="1" class="input w-full !py-2 text-xs font-mono" />
            </label>
            <div v-if="isCosmetic(draft.type)" class="sm:col-span-2 grid gap-2 designs">
              <button v-for="(name,index) in variants[draft.type]" :key="name" type="button" class="design"
                :aria-pressed="draft.variant===index+1" @click="pick(index+1)">
                <CosmeticPreview :type="draft.type" :value="index+1" :name="user?.username || 'Trackarr'" :url="account?.avatarUrl" />
                <span><Icon v-if="animatedCosmetic(draft.type,index+1)" name="ph:sparkle-fill" :title="t('bonus.shop.animated')" /> {{ name }}</span>
              </button>
            </div>
            <label v-else-if="draft.type === 'upload_credit'" class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.valueGb') }}</span>
              <input v-model.number="draft.valueGb" type="number" min="0.1" step="0.1" class="input w-full !py-2 text-xs font-mono" />
            </label>
            <label v-else-if="draft.type === 'invite'" class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.valueInvites') }}</span>
              <input v-model.number="draft.valueInvites" type="number" min="1" class="input w-full !py-2 text-xs font-mono" />
            </label>
            <label v-else-if="draft.type === 'freeleech_token'" class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('tokens.admin.amount') }}</span>
              <input v-model.number="draft.valueTokens" type="number" min="1" max="1000" class="input w-full !py-2 text-xs font-mono" />
            </label>
            <label class="space-y-1 sm:col-span-2">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.description') }}</span>
              <input v-model="draft.description" type="text" maxlength="500" class="input w-full !py-2 text-xs" />
            </label>
            <label class="space-y-1">
              <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.sortOrder') }}</span>
              <input v-model.number="draft.sortOrder" type="number" min="0" class="input w-full !py-2 text-xs font-mono" />
            </label>
            <label class="flex items-center gap-2 text-sm self-end pb-2">
              <input v-model="draft.isActive" type="checkbox" />
              {{ t('bonus.admin.active') }}
            </label>
          </div>
          <div class="flex flex-wrap gap-2">
            <button v-if="missing" type="button" class="btn btn-secondary" :disabled="saving || !validPrice(draft.price)" @click="addCollection(draft,missing)">
              <Icon name="ph:squares-four" />{{ t('bonus.shop.collection') }} ({{ missing }})
            </button>
            <button class="btn btn-primary !py-2 text-xs" :disabled="saving || !draft.name.trim()" @click="saveItem">{{ t('bonus.admin.save') }}</button>
            <button class="btn btn-secondary !py-2 text-xs" @click="draft = null">{{ t('bonus.bounties.form.cancel') }}</button>
          </div>
        </div>

        <div v-if="!draft" class="space-y-3">
          <div class="flex flex-wrap gap-2">
            <button v-for="type in scopes" :key="type" class="btn !text-xs" :class="scope===type ? 'btn-primary':'btn-secondary'"
              :aria-pressed="scope===type" @click="scope=type">
              {{ type==='all' ? t('common.all') : t('bonus.admin.types.'+type) }}
              <span class="num opacity-75">{{ listed(type).length }}</span>
            </button>
          </div>
          <div class="batch flex items-center flex-wrap gap-3">
            <label v-if="visible.length" class="inline-flex items-center gap-2 text-sm me-auto">
              <input type="checkbox" v-model="selectAll" :indeterminate="selected.length>0 && !selectAll" />
              {{ t('torrents.table.selectAll') }}
            </label>
            <label v-if="selected.length || remaining" class="inline-flex gap-2 items-center text-xs">
              {{ t('bonus.admin.price') }}
              <input v-model.number="batchPrice" class="input num !w-28" type="number" min="1" max="10000000" />
            </label>
            <button v-if="selected.length" class="btn btn-primary" :disabled="saving || !validPrice(batchPrice) || selected.length>500"
              @click="updatePrices([...selected],batchPrice)">
              <Icon name="ph:check-bold" />{{ t('bonus.shop.setPrice') }} ({{ selected.length }})
            </button>
            <button v-else-if="remaining" class="btn btn-secondary" :disabled="saving || !validPrice(batchPrice)"
              @click="addCollection({type:scope,price:batchPrice,isActive:true,sortOrder:0},remaining)">
              <Icon name="ph:squares-four" />{{ t('bonus.shop.collection') }} ({{ remaining }})
            </button>
          </div>
          <div class="divide-y divide-border max-h-[60vh] overflow-y-auto pe-1">
            <div v-for="item in visible" :key="item.id" class="listing">
              <input v-model="selected" type="checkbox" :value="item.id" :aria-label="t('torrents.table.select',{ name:item.name })" />
              <div class="swatch">
                <AvatarRing v-if="item.type==='avatar_frame'" class="absolute inset-0" :value="item.value" />
                <ProfileBanner v-else-if="item.type==='profile_banner'" class="w-full h-9 rounded" :value="item.value" />
                <MemberName v-else-if="item.type==='name_color'" class="text-xl" :value="item.value">Aa</MemberName>
                <span v-else class="text-xs num">{{ describeValue(item) }}</span>
              </div>
              <div class="min-w-0">
                <strong class="block truncate text-sm" :class="{ 'text-text-muted line-through':!item.isActive }">{{ item.name }}</strong>
                <span class="text-xs text-text-muted">{{ t('bonus.admin.types.'+item.type) }}
                  <template v-if="isCosmetic(item.type) && describeValue(item)!==item.name"> · {{ describeValue(item) }}</template>
                  <template v-if="animatedCosmetic(item.type,item.value)"> · {{ t('bonus.shop.animated') }}</template>
                </span>
              </div>
              <form class="price flex items-center gap-1" @submit.prevent="updatePrices([item.id],prices[item.id] ?? item.price)">
                <input :value="prices[item.id] ?? item.price" class="input num !w-28" type="number" min="1" max="10000000" required
                  :aria-label="item.name+' · '+t('bonus.admin.price')" :disabled="saving"
                  @input="prices[item.id]=($event.target as HTMLInputElement).valueAsNumber" @keydown.esc="delete prices[item.id]" />
                <template v-if="prices[item.id]!==undefined && prices[item.id]!==item.price">
                  <button class="text-success" :disabled="saving" :aria-label="t('bonus.admin.save')"><Icon name="ph:check-bold" /></button>
                  <button type="button" :aria-label="t('bonus.bounties.form.cancel')" @click="delete prices[item.id]"><Icon name="ph:x-bold" /></button>
                </template>
                <Icon v-else name="ph:coins" class="ms-1 text-text-muted" />
              </form>
              <div class="actions flex">
                <button class="text-text-muted hover:text-text-primary" :aria-label="t('bonus.admin.editItem')" @click="editItem(item)"><Icon name="ph:pencil-simple-bold" /></button>
                <button class="text-text-muted hover:text-error" :disabled="saving" :aria-label="t('bonus.admin.delete')" @click="deleteItem(item)"><Icon name="ph:trash-bold" /></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Grant -->
    <div class="card">
      <div class="card-header">
        <h3 class="text-sm font-medium text-text-primary">{{ t('bonus.admin.grant') }}</h3>
      </div>
      <div class="card-body grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
        <label class="space-y-1 sm:col-span-1">
          <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.grantUser') }}</span>
          <input v-model="grant.user" type="text" autocomplete="off" class="input w-full !py-2 text-xs font-mono" />
        </label>
        <label class="space-y-1">
          <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.grantAmount') }}</span>
          <input v-model.number="grant.amount" type="number" class="input w-full !py-2 text-xs font-mono" />
        </label>
        <label class="space-y-1">
          <span class="text-xs font-bold text-text-muted">{{ t('bonus.admin.grantReason') }}</span>
          <input v-model="grant.reason" type="text" maxlength="200" class="input w-full !py-2 text-xs" />
        </label>
        <button class="btn btn-primary !py-2 text-xs" :disabled="saving || !grant.user.trim() || !grant.amount || !grant.reason.trim()" @click="applyGrant">
          {{ t('bonus.admin.grantSubmit') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { animatedCosmetic, cosmeticTypes, isCosmetic, variants, type CosmeticType } from '~~/shared/utils/cosmetics';
interface BonusSettings {
  enabled: boolean;
  pointsPerSeedDay: number;
  maxSeedingTorrents: number;
  pointsPerUpload: number;
  bountyMinPoints: number;
}

interface ShopItem {
  id: string;
  name: string;
  description: string | null;
  type: 'upload_credit' | 'invite' | 'gif_avatar' | 'username_change' | 'freeleech_token' | CosmeticType;
  price: number;
  value: number;
  isActive: boolean;
  sortOrder: number;
}

interface Draft {
  id?: string;
  name: string;
  description: string;
  type: ShopItem['type'];
  price: number;
  valueGb: number;
  variant: number;
  valueInvites: number;
  valueTokens: number;
  isActive: boolean;
  sortOrder: number;
}

const GB = 1024 ** 3;
const itemTypes = ['upload_credit', 'invite', 'freeleech_token', 'gif_avatar', 'username_change', ...cosmeticTypes] as const;
const numberFields = ['pointsPerSeedDay', 'maxSeedingTorrents', 'pointsPerUpload', 'bountyMinPoints'] as const;

const { t } = useI18n();

const { data: settings } = await useFetch<BonusSettings>('/api/admin/bonus/settings');
const { data: items, refresh: refreshItems } = await useFetch<ShopItem[]>('/api/admin/shop/items', { default: () => [] });

const saving = ref(false);
const message = ref<{ ok: boolean; text: string } | null>(null);
const draft = ref<Draft | null>(null);
const grant = reactive({ user: '', amount: 0, reason: '' });

async function run(fn: () => Promise<string | void>) {
  saving.value = true;
  message.value = null;
  try {
    const text = await fn();
    message.value = { ok: true, text: text || t('bonus.admin.saved') };
  } catch (err) {
    message.value = { ok: false, text: (err as { data?: { message?: string } }).data?.message ?? 'Error' };
  } finally {
    saving.value = false;
  }
}

function describeValue(item: ShopItem): string {
  if (isCosmetic(item.type)) return variants[item.type][item.value-1] ?? '';
  if (item.type === 'upload_credit') return formatSize(item.value);
  if (item.type === 'invite' || item.type === 'freeleech_token') return `×${item.value}`;
  return '';
}

function saveSettings() {
  return run(async () => {
    settings.value = await $fetch<BonusSettings>('/api/admin/bonus/settings', { method: 'PUT', body: settings.value! });
  });
}

const editor = ref<HTMLElement>();
function editItem(item?: ShopItem) {
  nextTick(() => editor.value?.scrollIntoView({ block:'start' }));
  draft.value = {
    id: item?.id,
    name: item?.name ?? '',
    description: item?.description ?? '',
    type: item?.type ?? 'upload_credit',
    price: item?.price ?? 100,
    valueGb: item?.type === 'upload_credit' ? item.value / GB : 10,
    variant: item && isCosmetic(item.type) ? item.value : 1,
    valueInvites: item?.type === 'invite' ? item.value : 1,
    valueTokens: item?.type === 'freeleech_token' ? item.value : 1,
    isActive: item?.isActive ?? true,
    sortOrder: item?.sortOrder ?? 0,
  };
}

const { user } = useUserSession();
const { data: account } = await useFetch('/api/bonus/me', { pick:['avatarUrl'] });
const scopes = ['all', ...cosmeticTypes] as const;
type Scope = typeof scopes[number];
const scope = ref<Scope>('all');
const listed = (type: Scope) => items.value.filter(item => type==='all' || item.type===type);
const visible = computed(() => listed(scope.value));
const prices = reactive<Record<string,number>>({});
const batchPrice = ref(100);
const validPrice = (price:number) => Number.isInteger(price) && price>0 && price<=10_000_000;
const selected = ref<string[]>([]);
watch(scope, () => { selected.value = []; });
const selectAll = computed({
  get: () => visible.value.length > 0 && selected.value.length === visible.value.length,
  set: (checked:boolean) => { selected.value = checked ? visible.value.map(row=>row.id) : []; },
});
function missingCount(type:CosmeticType) {
  const values = new Set(listed(type).map(row => row.value));
  return variants[type].filter((_,i) => !values.has(i+1)).length;
}
const remaining = computed(() => scope.value==='all'
  ? cosmeticTypes.reduce((sum,type) => sum + missingCount(type),0) : missingCount(scope.value));
const missing = computed(() => {
  const d = draft.value;
  return d && !d.id && isCosmetic(d.type) ? missingCount(d.type) : 0;
});
async function updatePrices(ids:string[],price:number) {
  if (saving.value || !validPrice(price)) return;
  if (ids.length>1 && !await requestConfirmation(t('bonus.shop.priceHint',{n:ids.length,price}))) return;
  await run(async () => {
    await $fetch('/api/admin/shop/prices',{method:'PUT',body:{ids,price}});
    ids.forEach(id=>delete prices[id]);
    selected.value = selected.value.filter(id=>!ids.includes(id));
    await refreshItems();
  });
}
function pick(id:number) {
  const d = draft.value!;
  d.variant = id;
  if (isCosmetic(d.type)) d.name = variants[d.type][id-1]!;
}
async function addCollection(d: {type:ShopItem['type']|'all';price:number;isActive:boolean;sortOrder:number}, n:number) {
  if (!await requestConfirmation(t('bonus.shop.collectionHint', { n, price:d.price }))) return;
  await run(async () => {
    await $fetch('/api/admin/shop/collection', {method:'POST',
      body:{type:d.type, price:d.price, isActive:d.isActive, sortOrder:d.sortOrder}});
    draft.value = null;
    await refreshItems();
  });
}

function saveItem() {
  const d = draft.value!;
  const value =
    d.type === 'upload_credit' ? Math.round(d.valueGb * GB) : d.type === 'invite' ? d.valueInvites : d.type === 'freeleech_token' ? d.valueTokens : isCosmetic(d.type) ? d.variant : 0;
  const body = {
    name: d.name.trim(),
    description: d.description.trim() || null,
    type: d.type,
    price: d.price,
    value,
    isActive: d.isActive,
    sortOrder: d.sortOrder,
  };
  return run(async () => {
    await $fetch(d.id ? `/api/admin/shop/items/${d.id}` : '/api/admin/shop/items', {
      method: d.id ? 'PUT' : 'POST',
      body,
    });
    if (d.id) delete prices[d.id];
    selected.value = [];
    scope.value = 'all';
    draft.value = null;
    await refreshItems();
  });
}

async function deleteItem(item: ShopItem) {
  if (!await requestConfirmation(t('bonus.admin.confirmDelete', { name: item.name }))) return;
  return run(async () => {
    await $fetch(`/api/admin/shop/items/${item.id}`, { method: 'DELETE' });
    selected.value = selected.value.filter(id=>id!==item.id);
    await refreshItems();
  });
}

function applyGrant() {
  return run(async () => {
    const res = await $fetch<{ points: number; username: string | null }>('/api/admin/bonus/grant', {
      method: 'POST',
      body: { user: grant.user.trim(), amount: grant.amount, reason: grant.reason.trim() },
    });
    grant.amount = 0;
    grant.reason = '';
    return t('bonus.admin.granted', { username: res.username ?? grant.user.trim(), points: Math.floor(res.points) });
  });
}
</script>

<style scoped>
.batch { border:1px solid rgb(var(--line)); background:rgb(var(--ink)/.025); padding:12px; border-radius:12px }
.listing { display:grid; grid-template-columns:auto 50px minmax(0,1fr) 190px auto; align-items:center; gap:12px; padding:10px 0 }
.swatch { position:relative; height:50px; display:grid; place-items:center }
.listing button { width:32px; height:34px; display:grid; place-items:center }
@media(max-width:740px) {
  .listing { grid-template-columns:auto 42px minmax(0,1fr) auto; gap:6px }
  .listing .price { grid-column:2/-1; grid-row:2 }
  .listing .actions { grid-column:4; grid-row:1 }
  .swatch { height:42px }
}
.designs { grid-template-columns:repeat(auto-fit,minmax(min(126px,100%),1fr)) }
.design { padding:5px; background:rgb(var(--surface)); border-radius:12px; border:1px solid rgb(var(--line)); font-size:13px }
.design[aria-pressed=true] { border-color:rgb(var(--free)); box-shadow:0 0 0 1px rgb(var(--free)); color:rgb(var(--free)) }
.design > span { display:flex; align-items:center; justify-content:center; gap:4px; margin:6px 0 }
.design > span .iconify { color:rgb(var(--free)) }
</style>
