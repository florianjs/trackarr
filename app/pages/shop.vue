<template>
  <div class="space-y-6">
    <MemberHeading icon="ph:storefront-duotone" :title="t('bonus.shop.title')" :subtitle="unitName ? t('bonus.shop.subtitleCustom', { unit: unitName }) : t('bonus.shop.subtitle')">
      <NuxtLink v-if="branding?.trophiesEnabled" to="/trophies?tab=shop" class="btn btn-secondary"><Icon name="ph:trophy" />{{ t('rewards.title') }} ↗</NuxtLink>
      <div class="flex items-center gap-6">
        <div class="sm:text-end">
          <p class="text-xs font-bold text-text-muted">
            {{ t('bonus.shop.seedingNow') }}
          </p>
          <p class="text-2xl font-bold text-text-primary">{{ me?.seedingNow ?? 0 }}</p>
        </div>
        <div class="sm:text-end">
          <p class="text-xs font-bold text-text-muted">
            {{ t('bonus.shop.balance') }}
          </p>
          <p class="text-2xl font-semibold num text-text-primary">{{ formatPoints(me?.points ?? 0) }}</p>
        </div>
      </div>
    </MemberHeading>

    <div v-if="me && !me.enabled" class="card">
      <div class="card-body text-sm text-text-muted">{{ t('bonus.disabled') }}</div>
    </div>

    <template v-else-if="me">
      <div
        v-if="message" role="status"
        class="text-xs px-3 py-2 rounded border"
        :class="message.ok ? 'border-success/30 bg-success/10 text-success' : 'border-error/30 bg-error/10 text-error'"
      >
        {{ message.text }}
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <!-- Items -->
        <div class="card lg:col-span-2 min-w-0">
          <div class="card-header">
            <div class="flex items-center gap-2">
              <Icon name="ph:storefront-bold" class="text-text-muted" />
              <h3 class="text-sm font-medium text-text-primary">
                {{ t('bonus.shop.items') }}
              </h3>
            </div>
          </div>
          <div class="card-body">
            <div class="flex flex-wrap gap-2 mb-4">
              <button v-for="type in filters" :key="type" class="btn" :class="filter===type?'btn-primary':'btn-secondary'"
                :aria-pressed="filter===type" @click="filter=type">{{ t(type==='all'?'common.all':type==='owned'?'bonus.shop.inventory':'bonus.admin.types.'+type) }}</button>
            </div>
            <div v-if="visible.length" ref="cards" class="grid grid-cols-1 sm:grid-cols-2 gap-3">

              <div
                v-for="item in visible.slice(0, shown)"
                :key="item.id"
                tabindex="-1"
                class="flex flex-col justify-between gap-3 member-row rounded-xl border border-border bg-bg-tertiary/50"
              >
                <div>
                  <CosmeticPreview v-if="isCosmetic(item.type)" :type="item.type" :value="item.value"
                    :name="user?.username || 'Trackarr'" :url="me.avatarUrl" class="mb-3" />
                  <p class="text-sm font-bold text-text-primary">{{ item.name }}</p>
                  <p class="text-xs text-text-secondary num mt-0.5">{{ itemEffect(item) }}</p>
                  <p v-if="item.description" class="text-xs text-text-muted mt-2">
                    {{ item.description }}
                  </p>
                </div>
                <div v-if="item.type === 'username_change'" class="space-y-1">
                  <label class="block text-xs font-medium">
                    {{ t('bonus.shop.newUsername') }}
                    <input v-model.trim="usernames[item.id]" class="input w-full mt-1" dir="ltr"
                      maxlength="20" autocomplete="off" autocapitalize="none" spellcheck="false"
                      :placeholder="t('auth.register.usernamePlaceholder')" :disabled="!!buying"
                      :aria-invalid="!!usernameError(item.id)" :aria-describedby="'rename-' + item.id"
                      @input="delete conflicts[item.id]" />
                  </label>
                  <p :id="'rename-' + item.id" class="text-xs text-danger" aria-live="polite">{{ usernameError(item.id) }}</p>
                </div>
                <div class="flex items-center justify-between">
                  <span class="member-chip num">{{ owned(item) ? t('bonus.shop.owned') : formatPoints(item.price) }}</span>
                  <button v-if="owned(item)" class="btn btn-secondary" :disabled="!!buying" :aria-pressed="owned(item)?.equipped"
                    @click="equip(owned(item)!)">
                    <Icon v-if="owned(item)?.equipped" name="ph:check-circle-fill" class="text-success" />
                    {{ t(owned(item)?.equipped?'common.remove':'bonus.shop.equip') }}
                  </button>
                  <span
                    v-else-if="item.type === 'gif_avatar' && me.canUseGifAvatar"
                    class="text-xs font-bold text-success"
                  >
                    {{ t('bonus.shop.owned') }}
                  </span>
                  <button
                    v-else
                    class="btn btn-primary !py-1.5 !px-3 text-xs"
                    :disabled="!!buying || me.points < item.price ||
                      (item.type === 'username_change' && (!usernames[item.id] || !!usernameError(item.id)))"
                    :title="me.points < item.price ? t('bonus.shop.notEnough') : undefined"
                    @click="buy(item)"
                  >
                    <Icon v-if="buying === item.id" name="ph:circle-notch" class="animate-spin" />
                    {{ t('bonus.shop.buy') }}
                  </button>
                </div>
              </div>
            </div>
            <p v-else class="text-xs text-text-muted">{{ t('bonus.shop.noItems') }}</p>
            <button v-if="visible.length > shown" type="button" class="btn btn-secondary w-full mt-4" @click="showMore">
              {{ t('safeguards.mod.more') }} <span class="num opacity-75">{{ shown }} / {{ visible.length }}</span>
            </button>
          </div>
        </div>

        <div class="space-y-6">
          <!-- How to earn -->
          <div class="card">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <Icon name="ph:coins-bold" class="text-text-muted" />
                <h3 class="text-sm font-medium text-text-primary">
                  {{ unitName ? t('bonus.shop.howToEarnCustom', { unit: unitName }) : t('bonus.shop.howToEarn') }}
                </h3>
              </div>
            </div>
            <ul class="card-body space-y-2 text-xs text-text-secondary">
              <li v-if="me.rules.pointsPerSeedDay > 0">
                {{ t('bonus.shop.earnSeed', { points: bonusAmount(me.rules.pointsPerSeedDay), max: me.rules.maxSeedingTorrents }) }}
                <span class="block text-xs text-text-muted">{{ t('bonus.shop.earnSeedNote') }}</span>
              </li>
              <li v-if="me.rules.pointsPerUpload > 0">
                {{ t('bonus.shop.earnUpload', { points: bonusAmount(me.rules.pointsPerUpload) }) }}
              </li>
              <li>
                <NuxtLink to="/bounties" class="hover:text-white underline-offset-2 hover:underline">
                  {{ t('bonus.shop.earnBounty') }}
                </NuxtLink>
              </li>
            </ul>
          </div>

          <!-- Avatar -->
          <div class="card">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <Icon name="ph:user-circle-bold" class="text-text-muted" />
                <h3 class="text-sm font-medium text-text-primary">
                  {{ t('bonus.avatar.title') }}
                </h3>
              </div>
            </div>
            <div class="card-body flex items-center gap-4">
              <div class="w-16 h-16 rounded bg-bg-tertiary border border-border overflow-hidden flex items-center justify-center shrink-0">
                <img v-if="me.avatarUrl" :src="me.avatarUrl" alt="" class="w-full h-full object-cover" />
                <Icon v-else name="ph:user-bold" class="text-2xl text-text-muted" />
              </div>
              <div class="space-y-2">
                <div class="flex gap-2">
                  <button class="btn btn-secondary !py-1.5 !px-3 text-xs" :disabled="avatarBusy" @click="avatarInput?.click()">
                    {{ t('bonus.avatar.upload') }}
                  </button>
                  <button
                    v-if="me.avatarUrl"
                    class="btn btn-secondary !py-1.5 !px-3 text-xs"
                    :disabled="avatarBusy"
                    @click="removeAvatar"
                  >
                    {{ t('bonus.avatar.remove') }}
                  </button>
                </div>
                <p class="text-xs text-text-muted">
                  {{ me.canUseGifAvatar ? t('bonus.avatar.hintGif') : t('bonus.avatar.hint') }}
                </p>
                <input
                  ref="avatarInput"
                  type="file"
                  class="hidden"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  @change="uploadAvatar"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- History -->
      <div class="card" id="history">
        <div class="card-header">
          <div class="flex items-center gap-2">
            <Icon name="ph:clock-counter-clockwise-bold" class="text-text-muted" />
            <h3 class="text-sm font-medium text-text-primary">
              {{ t('bonus.shop.history') }}
            </h3>
          </div>
        </div>
        <div class="card-body">
          <table v-if="me.transactions.length" class="w-full text-xs">
            <tbody>
              <tr v-for="tx in me.transactions" :key="tx.id" class="border-b border-border last:border-0">
                <td class="py-2 text-text-muted num whitespace-nowrap pe-4">{{ formatDateTime(tx.createdAt) }}</td>
                <td class="py-2 pe-4">
                  <span class="font-bold">{{ txLabel(tx.type) }}</span>
                  <span v-if="tx.description" class="text-text-muted"> · {{ tx.description }}</span>
                </td>
                <td class="py-2 text-end num font-medium" :class="tx.amount >= 0 ? 'text-success' : 'text-error'">
                  {{ tx.amount >= 0 ? '+' : '' }}{{ formatPoints(tx.amount) }}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else class="text-xs text-text-muted">{{ t('bonus.shop.noHistory') }}</p>
          <ListPagination v-model:page="page" :pages="me.pagination.pages" anchor="history" />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { animatedCosmetic, cosmeticTypes, variants, isCosmetic, type CosmeticType } from '~~/shared/utils/cosmetics';
import { isReservedUsername, usernameSchema } from '~~/shared/utils/userModeration';
const { user, fetch: fetchSession } = useUserSession();
const { data: branding } = useSharedFetch<{ trophiesEnabled: boolean }>('/api/branding');
import { avatarFile } from '~/utils/webp';
interface ShopItem {
  id: string;
  name: string;
  description: string | null;
  type: string;
  price: number;
  value: number;
}

interface InventoryItem { type: CosmeticType; variant: number; equipped: boolean }
interface BonusMe {
  inventory: InventoryItem[];
  pagination: { pages: number };
  enabled: boolean;
  points: number;
  avatarUrl: string | null;
  canUseGifAvatar: boolean;
  seedingNow: number;
  rules: {
    pointsPerSeedDay: number;
    maxSeedingTorrents: number;
    pointsPerUpload: number;
    bountyMinPoints: number;
  };
  transactions: {
    id: string;
    amount: number;
    type: string;
    description: string | null;
    createdAt: string;
  }[];
}

const { bonusAmount, unitName } = useBonusUnit();
const { t, te, locale } = useI18n();

const { page, clampPage } = useListPage();
const { data: me, refresh: refreshMe } = await useFetch<BonusMe>('/api/bonus/me', { query: { page } });
clampPage(() => me.value?.pagination.pages);
// Answers 403 when the bonus system is disabled: the notice above covers it
const { data: items, refresh:refreshItems } = await useFetch<ShopItem[]>('/api/shop/items', {
  default: () => [],
});

useHead({ title: () => t('bonus.shop.title') });

const buying = ref<string | null>(null);
const avatarBusy = ref(false);
const avatarInput = ref<HTMLInputElement | null>(null);
const message = ref<{ ok: boolean; text: string } | null>(null);

function errorText(err: unknown, fallback: string): string {
  const e = err as { data?: { message?: string } };
  return e.data?.message || fallback;
}

function formatPoints(n: number): string {
  return bonusAmount(Math.floor(n).toLocaleString(locale.value));
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString(locale.value, { dateStyle: 'short', timeStyle: 'short' });
}

function txLabel(type: string): string {
  const key = `bonus.tx.${type}`;
  return te(key) ? t(key) : type;
}

const filter = ref<string>('all');
// A full catalogue is over a hundred cards: the balance history below stays reachable
const PAGE_SIZE = 24;
const shown = ref(PAGE_SIZE);
watch(filter, () => (shown.value = PAGE_SIZE));
const cards = ref<HTMLElement | null>(null);
// The new cards come before the button, which goes away on the last page:
// continue from the first of them for keyboard and screen reader users
async function showMore() {
  const first = shown.value;
  shown.value += PAGE_SIZE;
  await nextTick();
  (cards.value?.children[first] as HTMLElement | undefined)?.focus({ preventScroll: true });
}
const filters = computed(() => ['all', ...['username_change', ...cosmeticTypes].filter(k => items.value.some(i => i.type === k)), 'owned']);
function owned(item: ShopItem) {
  return me.value?.inventory?.find(c => c.type === item.type && c.variant === item.value);
}
const visible = computed<ShopItem[]>(() => {
  if (filter.value === 'owned') {
    // Removed or renamed listings must never take cosmetics out of an inventory.
    return (me.value?.inventory ?? []).map(c => ({
      type: c.type, id: c.type+'-'+c.variant, value: c.variant, price:0, description:null,
      name: items.value.find(i => i.type===c.type && i.value===c.variant)?.name ?? variants[c.type][c.variant-1]!,
    }));
  }
  return items.value.filter(item => filter.value==='all' || filter.value===item.type);
});
async function equip(item: InventoryItem) {
  if (buying.value) return;
  buying.value = item.type;
  try {
    await $fetch('/api/shop/equip',{method:'PUT',body:{type:item.type,variant:item.equipped?null:item.variant}});
    await refreshMe();
    window.dispatchEvent(new Event('account-changed'));
    message.value = {ok:true,text:t('common.saved')};
  } catch { message.value = {ok:false,text:t('common.error')}; }
  finally { buying.value = null; }
}

const usernames = reactive<Record<string, string>>({});
const conflicts = reactive<Record<string, boolean>>({});

function usernameError(id: string) {
  const name = usernames[id];
  if (!name) return '';
  if (name === user.value?.username) return t('bonus.shop.sameUsername');
  if (conflicts[id]) return t('bonus.shop.usernameTaken');
  if (isReservedUsername(name)) return t('auth.register.errors.reserved');
  return usernameSchema.safeParse(name).success ? '' : t('auth.register.usernamePlaceholder');
}

function itemEffect(item: ShopItem): string {
  if (item.type === 'username_change') return t('bonus.shop.usernameHint');
  if (isCosmetic(item.type)) return t('bonus.admin.types.'+item.type)
    + (animatedCosmetic(item.type,item.value) ? ' · ' + t('bonus.shop.animated') : '');
  if (item.type === 'upload_credit') return t('bonus.shop.itemUpload', { size: formatSize(item.value) });
  if (item.type === 'invite') return t('bonus.shop.itemInvite', { count: item.value }, item.value);
  if (item.type === 'freeleech_token') return t('tokens.count', { n: item.value });
  if (item.type === 'gif_avatar') return t('bonus.shop.itemGifAvatar');
  return '';
}

async function buy(item: ShopItem) {
  const username = item.type === 'username_change' ? usernames[item.id] : undefined;
  if (item.type === 'username_change' && (!username || usernameError(item.id))) return;
  const question = username
    ? t('bonus.shop.confirmRename', { name: username, price: formatPoints(item.price) })
    : t('bonus.shop.confirmBuy', { unit: unitName.value || t('bonus.unit'), name: item.name, price: item.price });
  if (!await requestConfirmation(question, { price: item.price, balance: me.value?.points ?? 0 })) return;
  buying.value = item.id;
  message.value = null;
  try {
    await $fetch('/api/shop/purchase', { method: 'POST', body: { itemId: item.id, price: item.price, username } });
    notifyTrophyProgress();
    if (username) {
      delete usernames[item.id];
      await fetchSession();
    }
    message.value = { ok: true, text: username
      ? t('bonus.shop.renamed', { name: username })
      : t('bonus.shop.bought', { name: item.name }) };
    await refreshMe();
    window.dispatchEvent(new Event('account-changed'));
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (username && status === 409) {
      conflicts[item.id] = true;
    } else if (status === 412) {
      message.value = { ok:false, text:t('bonus.shop.priceChanged') };
      await refreshItems();
    } else {
      message.value = { ok: false, text: errorText(err, t('bonus.shop.notEnough')) };
    }
  } finally {
    buying.value = null;
  }
}

async function uploadAvatar(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  avatarBusy.value = true;
  message.value = null;
  try {
    const form = new FormData();
    form.append('avatar', await avatarFile(file));
    await $fetch('/api/users/me/avatar', { method: 'POST', body: form });
    notifyTrophyProgress();
    message.value = { ok: true, text: t('bonus.avatar.updated') };
    await refreshMe();
    window.dispatchEvent(new Event('account-changed'));
  } catch (err) {
    message.value = { ok: false, text: errorText(err, t('bonus.avatar.hint')) };
  } finally {
    avatarBusy.value = false;
  }
}

async function removeAvatar() {
  if (!await requestConfirmation(t('bonus.avatar.confirmRemove'))) return;
  avatarBusy.value = true;
  try {
    await $fetch('/api/users/me/avatar', { method: 'DELETE' });
    message.value = { ok: true, text: t('bonus.avatar.removed') };
    await refreshMe();
    window.dispatchEvent(new Event('account-changed'));
  } finally {
    avatarBusy.value = false;
  }
}
</script>
