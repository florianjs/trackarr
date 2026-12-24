<template>
  <div class="space-y-6">
    <MemberHeading icon="ph:trophy-duotone" :title="t('rewards.title')" :subtitle="t('rewards.intro')">
      <span class="member-chip"><Icon name="ph:coins" />{{ t('bonus.points', { n: number(trophiesOff.value ? bonusPoints.value : data?.points ?? 0) }) }}</span>
      <NuxtLink :to="profile" class="btn btn-secondary"><Icon name="ph:user-circle" />{{ t('rewards.edit') }}</NuxtLink>
    </MemberHeading>
    <MemberQuestCard />
    <div class="flex flex-wrap gap-2">
      <button v-for="tab in tabs" :key="tab.key" class="btn" :class="filter === tab.key ? 'btn-primary' : 'btn-secondary'"
        :aria-pressed="filter === tab.key" @click="filter = tab.key">
        {{ t(tab.label) }} <span class="num opacity-75">{{ items.filter(tab.test).length + (tab.hidden ? data?.hidden ?? 0 : 0) }}</span>
      </button>
    </div>
    <p v-if="error && !trophiesOff.value" role="alert">{{ t('common.error') }} <button class="btn" @click="refresh()">{{ t('common.refresh') }}</button></p>
    <p v-else-if="!visible.length && !mysteries" class="card p-6 text-text-secondary">{{ t('bonus.shop.noItems') }}</p>
    <div class="collection">
      <article v-for="item in visible" :key="item.id" class="card reward" :style="{ '--gem': frameColor(item.icon) }">
        <img :src="trophyArt(item.icon, item.image)" alt="" width="90" height="90" loading="lazy" />
        <h2>{{ trophyName(item) }}</h2>
        <div v-if="item.secret" class="my-4 space-y-2 text-sm">
          <span class="text-xs font-semibold" style="color:var(--tone)"><Icon name="ph:sparkle-fill" /> {{ t('rewards.secret') }}</span>
          <p>{{ condition(item) }}</p>
        </div>
        <div v-else-if="item.metric === 'price'" class="my-4 flex gap-2 items-center justify-center num"><Icon name="ph:coins" />{{ t('bonus.points', { n: number(item.target) }) }}</div>
        <template v-else>
        <p class="text-sm text-text-secondary">{{ t(item.metric === 'bio' ? 'rewards.bioLength' : 'rewards.' + item.metric) }}</p>
        <div class="my-4 space-y-2 num text-sm">
          <div>{{ number(item.value) }} / {{ number(item.target) }}</div>
          <div class="meter"><div :style="{ width: Math.min(100, (item.value) / item.target * 100) + '%' }" /></div>
        </div>
        </template>
        <NuxtLink v-if="item.owned" :to="profile" class="btn btn-secondary" :title="t('rewards.edit')">
          <Icon name="ph:check-circle-fill" class="text-success" />{{ t('bonus.shop.owned') }}<Icon name="ph:arrow-up-right" />
        </NuxtLink>
        <button v-else class="btn btn-primary" :disabled="!!busy || (item.metric === 'price' ? !data?.enabled || data.points < item.target : !item.ready)" @click="claim(item)">
          <Icon v-if="busy === item.id" name="ph:spinner" class="animate-spin" />
          <template v-if="item.metric === 'price'">{{ !data?.enabled ? t('common.disabled') : data.points < item.target ? t('bonus.shop.notEnough') : t('bonus.shop.buy') }}</template>
          <template v-else><Icon v-if="!item.ready" name="ph:lock-simple" />{{ t('rewards.claim') }}</template>
        </button>
      </article>
      <article v-for="i in mysteries" :key="'secret-' + i" class="card reward mystery">
        <div class="unknown"><Icon name="ph:question" /></div>
        <h2>{{ t('rewards.secret') }}</h2>
        <p class="text-sm text-text-secondary">{{ t('rewards.mystery') }}</p>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { frameColor, trophyArt } from '~~/shared/utils/trophies';
import { useNotificationStore } from '~/stores/notifications';

const { t, locale } = useI18n();
const trophyName = useTrophyName();
const { user } = useUserSession();
const { celebrate, condition } = useTrophyToast();
const notices = useNotificationStore();
const profile = computed(() => '/users/' + user.value?.id + '?edit=1');
const { data, error, refresh } = await useFetch('/api/trophies');
// When the site-wide trophy switch is off, /api/trophies returns 404. Points-
// only quests and milestones must still be visible, so do not abort the page:
// hide the trophy list but keep the quest card and the points summary.
const trophiesOff = computed(() => error.value?.statusCode === 404);
if (error.value && !trophiesOff.value) throw createError({ statusCode: error.value.statusCode });
const items = computed(() => trophiesOff.value ? [] : data.value?.items ?? []);
// When trophies are disabled the /api/trophies endpoint returns 404, so the
// points chip would show 0. Fetch the live balance from the bonus endpoint
// instead so the displayed balance stays accurate.
const bonusPoints = ref(0);
if (trophiesOff.value) {
  const { data: bonusData } = await useFetch('/api/bonus/me?summary=1');
  bonusPoints.value = bonusData.value?.points ?? 0;
}
type Entry = typeof items.value[number];
const filter = ref(useRoute().query.tab === 'shop' ? 'shop' : 'all');
const tabs = [
  { key: 'all', hidden: true, label: 'common.all', test: () => true },
  { key: 'earn', label: 'rewards.earn', test: (item: Entry) => !item.secret && item.metric !== 'price' },
  { key: 'shop', label: 'bonus.shop.title', test: (item: Entry) => item.metric === 'price' },
  { key: 'secret', hidden: true, label: 'rewards.secrets', test: (item: Entry) => item.secret },
  { key: 'owned', label: 'bonus.shop.owned', test: (item: Entry) => item.owned },
];
const mysteries = computed(() => ['all', 'secret'].includes(filter.value) ? data.value?.hidden ?? 0 : 0);
watch(() => data.value?.discoverable, async ready => {
  if (!ready || !import.meta.client) return;
  try {
    const found = await $fetch('/api/trophies/discover', { method: 'POST' });
    celebrate(...found);
    await refresh();
  } catch { notices.error(t('common.error')); }
}, { immediate: true });
const visible = computed(() => items.value.filter(tabs.find(tab => tab.key === filter.value)!.test));
const number = (value: number) => value.toLocaleString(locale.value, { maximumFractionDigits: 2 });
const busy = ref('');
async function claim(item: Entry) {
  const price = item.metric === 'price' ? item.target : 0;
  if (busy.value || (price && !await requestConfirmation(t('bonus.shop.confirmBuy', { name: trophyName(item), price }), { price, balance: data.value?.points ?? 0, art: trophyArt(item.icon, item.image) }))) return;
  busy.value = item.id;
  try {
    const result = await $fetch('/api/trophies', { method: 'POST', body: { id: item.id, price } });
    if (result?.acquired) celebrate(item);
  } catch {
    notices.error(t('common.error'));
  } finally {
    await refresh();
    busy.value = '';
  }
}
useHead({ title: () => t('rewards.title') });
</script>

<style scoped>
.collection { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(224px,100%),1fr)); gap:16px }
.reward { display:flex; flex-direction:column; text-align:center; padding:22px; background:radial-gradient(ellipse at 50% 12%,color-mix(in srgb,var(--gem) 14%,transparent),transparent 59%),rgb(var(--surface)); overflow-wrap:anywhere }
.reward img { border-radius:50%; margin:0 auto 16px; box-shadow:0 6px 24px color-mix(in srgb,var(--gem) 17%,transparent); transition:transform .2s }
@media(prefers-reduced-motion:no-preference) { .reward:hover img { transform:translateY(-3px) } }
.reward h2 { font:600 19px/1.2 var(--display,var(--font-heading)); margin-bottom:6px; flex:1 }
.reward .btn { justify-content:center; width:100% }
.meter { height:4px; background:rgb(var(--ink)/.1); border-radius:4px; overflow:hidden }
.meter div { background:var(--gem); height:100% }
.mystery { --gem:var(--tone); justify-content:center; min-height:250px; border-style:dashed }
.mystery h2 { flex:none }
.unknown { margin:0 auto 18px; width:84px; height:84px; border-radius:50%; display:grid; place-items:center; font-size:42px; color:var(--tone); background:var(--wash); border:1px dashed currentColor }
</style>
