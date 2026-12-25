<template>
  <!-- Greeting -->
  <div :class="{ intro: modern }" class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h2 v-if="modern && options.greeting" class="text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">{{ greeting }}</h2>
      <h1 v-else-if="options.greeting" class="text-2xl font-semibold tracking-tight">{{ greeting }}</h1>
      <p v-if="memberSince && options.since" class="text-sm text-text-muted mt-0.5">
        {{ t('dashboard.memberSince', { date: memberSince }) }}
      </p>
    </div>
    <div v-if="options.buttons.length" class="flex flex-wrap gap-2">
      <NuxtLink v-if="options.buttons.includes('browse')" to="/torrents" :title="t('dashboard.browse')" class="btn btn-secondary">
        <Icon name="ph:files" aria-hidden="true" /><span>{{ t('dashboard.browse') }}</span>
      </NuxtLink>
      <NuxtLink v-if="options.buttons.includes('assistant')" to="/upload/assistant" :title="t('assistant.entry')" class="btn btn-secondary">
        <Icon name="ph:magic-wand" aria-hidden="true" /><span>{{ t('assistant.entry') }}</span>
      </NuxtLink>
      <NuxtLink v-if="options.buttons.includes('upload')" to="/upload" class="btn btn-primary">
        <Icon name="ph:upload-simple" aria-hidden="true" />{{ t('dashboard.upload') }}
      </NuxtLink>
    </div>
  </div>

  <!-- Account strip: the numbers a member checks every visit -->
  <section v-if="options.stats.length" :class="{ compact: modern }" class="card grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x md:rtl:divide-x-reverse divide-border" :aria-label="t('dashboard.account')">
    <div v-if="options.stats.includes('ratio')" class="p-4 col-span-2 md:col-span-1">
      <p class="text-xs text-text-muted">{{ t('shell.meter.ratio') }}</p>
      <p class="num text-3xl font-medium mt-1" :class="ratioClass">{{ ratioLabel }}</p>
      <p class="num text-xs mt-1 space-x-3 rtl:space-x-reverse">
        <span class="text-seed">↑ {{ formatSize(account.uploaded) }}</span>
        <span class="text-leech">↓ {{ formatSize(account.downloaded) }}</span>
      </p>
    </div>
    <div v-if="options.stats.includes('seeding')" class="p-4">
      <p class="text-xs text-text-muted">{{ t('dashboard.seeding') }}</p>
      <p class="num text-3xl font-medium mt-1">{{ account.seeding }}</p>
      <p class="text-xs text-text-muted mt-1">
        {{ t('dashboard.leeching', { n: account.leeching }, account.leeching) }}
      </p>
    </div>
    <NuxtLink
      v-if="account.points !== null && options.stats.includes('points')"
      to="/shop"
      class="p-4 hover:bg-bg-hover/60 transition-colors"
    >
      <p class="text-xs text-text-muted">{{ unitName || t('dashboard.points') }}</p>
      <p class="num text-3xl font-medium mt-1">{{ Math.floor(account.points).toLocaleString(locale) }}</p>
      <p class="text-xs text-text-muted mt-1">{{ t('dashboard.spendPoints') }}</p>
    </NuxtLink>
    <NuxtLink
      v-if="options.stats.includes('hnr')"
      :to="user ? `/users/${user.id}` : '/'"
      class="p-4 hover:bg-bg-hover/60 transition-colors"
    >
      <p class="text-xs text-text-muted">{{ t('dashboard.hnr') }}</p>
      <p class="num text-3xl font-medium mt-1" :class="account.hnr > 0 ? 'text-danger' : ''">{{ account.hnr }}</p>
      <p class="text-xs mt-1" :class="account.hnr > 0 ? 'text-danger' : 'text-text-muted'">
        {{ account.hnr > 0 ? t('dashboard.hnrWarning') : t('dashboard.hnrNone') }}
      </p>
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
import type { DashboardAccount } from '~/utils/home';
import type { BlockOptions } from '~~/shared/utils/homeOptions';

const props = defineProps<{
  account: DashboardAccount;
  modern: boolean;
  greeting: string;
  options: BlockOptions<'account'>;
}>();
const { unitName } = useBonusUnit();
const { t, locale } = useI18n();
const { user } = useUserSession();

const memberSince = computed(() =>
  props.account.memberSince
    ? new Date(props.account.memberSince).toLocaleDateString(locale.value, { month: 'long', year: 'numeric' })
    : null
);

const ratio = computed(() => {
  const { uploaded, downloaded } = props.account;
  return downloaded === 0 ? (uploaded > 0 ? Infinity : 0) : uploaded / downloaded;
});
const ratioLabel = computed(() => (ratio.value === Infinity ? '∞' : ratio.value.toFixed(2)));
const ratioClass = computed(() => {
  const { uploaded, downloaded } = props.account;
  if (uploaded === 0 && downloaded === 0) return 'text-text-secondary';
  if (ratio.value < 0.5) return 'text-danger';
  if (ratio.value < 1) return 'text-leech';
  return 'text-seed';
});
</script>

<style scoped>
.intro { display:contents }
.intro > div:first-child p { color:rgb(var(--ink-2)); font-size:12px }
.intro .btn { border-radius:var(--corner); min-height:38px; font-size:13px }
.intro .btn-primary { background:var(--accent); color:var(--accent-ink); border-color:transparent }
.intro .btn-primary:hover { filter:brightness(.92) }
.intro .btn-secondary { width:38px; padding:0; font-size:17px }
.intro .btn-secondary span:not(.iconify) { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
.compact { grid-column:1/-1; background:transparent; border:0; grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr)); gap:0 }
.compact > * { grid-column:auto; padding:4px 12px; min-width:0; border:0; border-inline-start:1px solid rgb(var(--line-strong)/.6); overflow-wrap:anywhere }
.compact > a { border-radius:0 var(--corner) var(--corner) 0 }
.compact p { line-height:1.35; font-size:11px; color:rgb(var(--ink-2)); margin:0 }
.compact p:nth-child(2) { font-weight:600; color:rgb(var(--ink)); font-size:17px; margin:2px 0 }
.compact p:nth-child(2).text-danger { color:rgb(var(--danger)) }
.compact p:nth-child(2).text-seed { color:rgb(var(--seed)) }
@container (min-width:1180px) {
  .compact { grid-row:1; grid-column:2 }
}
@container (max-width:740px) {
  .compact { grid-template-columns:repeat(2,minmax(0,1fr)); row-gap:14px }
}
@container (max-width:420px) {
  .intro .btn-primary { flex:1; font-size:12px; padding-inline:6px }
  .compact > * { padding:0 6px }
}
</style>
