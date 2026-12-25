<template>
  <NuxtLink v-if="amount != null" to="/shop" class="balance" :title="label" :aria-label="label">
    <Icon name="ph:coins-duotone" aria-hidden="true" />
    <bdi>{{ label }}</bdi>
  </NuxtLink>
</template>

<script setup lang="ts">
const props = defineProps<{ amount?: number | null }>();
const { locale } = useI18n();
const { bonusAmount } = useBonusUnit();
const label = computed(() => bonusAmount(Math.floor(props.amount ?? 0).toLocaleString(locale.value)));
</script>

<style scoped>
.balance { display:flex; align-items:center; gap:6px; border-radius:20px; padding:5px 11px; color:rgb(var(--ink)); font-size:13px; font-weight:600; font-variant-numeric:tabular-nums; background:rgb(var(--leech)/.09); border:1px solid rgb(var(--leech)/.23); white-space:nowrap; min-width:0 }
.balance:hover { background:rgb(var(--leech)/.17) }
.balance .iconify { color:rgb(var(--leech)); font-size:18px; flex:none }
bdi { overflow:hidden; text-overflow:ellipsis; max-width:clamp(72px,13vw,180px) }
@media(max-width:639px) { .balance { font-size:12px; padding:4px 7px; gap:4px } }
</style>
