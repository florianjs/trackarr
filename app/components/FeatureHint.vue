<template>
  <aside v-if="visible" class="feature-hint" :aria-label="t('hints.new')" :data-hint="feature">
    <Icon class="text-lg shrink-0 text-accent" name="ph:sparkle-fill" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <strong class="font-semibold me-2">{{ t('hints.new') }}</strong>
      <i18n-t :keypath="'hints.' + feature" scope="global" tag="span" class="text-text-secondary">
        <template #action><slot :dismiss="dismiss" /></template>
      </i18n-t>
    </div>
    <button type="button" class="dismiss" :aria-label="t('hints.dismiss')" :title="t('hints.dismiss')" @click="dismiss">
      <Icon name="ph:x-bold" aria-hidden="true" />
    </button>
  </aside>
</template>

<script setup lang="ts">
import { hintKey, type FeatureHintId } from '~/utils/featureHints';

const props = defineProps<{ feature: FeatureHintId }>();
const { t } = useI18n();
const { user } = useUserSession();
const demo = useDemoMode();
const key = computed(() => hintKey(props.feature, user.value, demo.value));
const seen = useState<string[]>('dismissed-hints', () => []);
const ready = ref(false);
const visible = computed(() => ready.value && key.value && !seen.value.includes(key.value));

onMounted(() => {
  watch(key, (id) => {
    if (!id || seen.value.includes(id)) return;
    try {
      if (localStorage.getItem(id) === '1') seen.value.push(id);
    } catch { /* Storage is optional. */ }
  }, { immediate: true, flush: 'sync' });
  ready.value = true;
});

function dismiss() {
  const id = key.value;
  if (!id || seen.value.includes(id)) return;
  seen.value.push(id);
  try {
    localStorage.setItem(id, '1');
  } catch { /* Keep the dismissal for this session. */ }
}

defineExpose({ dismiss });
</script>

<style scoped>
.feature-hint {
  display:flex;
  align-items:center;
  gap:.65rem;
  padding:.45rem .5rem;
  padding-inline-start:1rem;
  border-inline-start:3px solid rgb(var(--free));
  border-radius:var(--control-radius, 8px);
  background:rgb(var(--free) / .075);
  font-size:.9rem;
  line-height:1.55;
  overflow-wrap:anywhere;
}
.dismiss {
  display:grid;
  place-items:center;
  flex:none;
  width:2.5rem;
  height:2.5rem;
  border-radius:inherit;
  color:rgb(var(--ink-2));
}
.dismiss:hover { background:rgb(var(--free) / .12) }
.dismiss:focus-visible { outline:2px solid currentColor }
</style>
