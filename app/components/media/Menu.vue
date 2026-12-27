<template>
  <div class="menu" :class="{ open }">
    <button ref="opener" type="button" class="control" :class="{ lit }" :aria-label="label" :title="label"
      aria-haspopup="true" :aria-expanded="open" @click="emit('toggle')">
      <Icon :name="icon" />
    </button>
    <div v-if="open" ref="panel" class="panel" :dir="localeProperties.dir" role="menu" :aria-label="label" @keydown="move">
      <p class="heading">{{ label }}
        <button type="button" class="shut" :aria-label="t('common.close')" @click="close"><Icon name="ph:x-bold" /></button>
      </p>
      <button v-for="item in items" :key="String(item.value)" type="button" role="menuitemradio" class="item"
        :aria-checked="item.value === value" @click="pick(item.value)">
        <Icon name="ph:check-bold" class="tick" />
        <span class="min-w-0"><bdi class="block truncate">{{ item.name }}</bdi><small v-if="item.detail"><bdi>{{ item.detail }}</bdi></small></span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
export interface MediaMenuItem { value: number | null; name: string; detail?: string }
const props = defineProps<{
  label: string; icon: string; items: MediaMenuItem[]; value: number | null | undefined; open: boolean; lit?: boolean;
}>();
const emit = defineEmits<{ toggle: []; pick: [value: number | null] }>();
const { t, localeProperties } = useI18n();
const opener = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const choices = () => [...panel.value?.querySelectorAll<HTMLButtonElement>('.item') ?? []];

watch(() => props.open, open => {
  if (open) (choices().find(el => el.ariaChecked === 'true') ?? choices()[0])?.focus();
}, { flush: 'post' });

function close() {
  emit('toggle');
  opener.value?.focus();
}
function pick(value: number | null) {
  emit('pick', value);
  close();
}
function move(event: KeyboardEvent) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    const all = choices();
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  } else if (event.key === 'Escape') close();
  else if (event.key !== 'Enter' && event.key !== ' ') return;
  if (step || event.key === 'Escape') event.preventDefault();
  event.stopPropagation();
}
</script>

<style scoped>
.menu { position:relative }
.panel { position:absolute; inset-block-end:calc(100% + 14px); right:-8px; width:max-content; min-width:210px; max-width:min(320px,72vw); max-height:min(320px,46vh); overflow-y:auto;
  padding:8px; border-radius:12px; background:#15171cf5; border:1px solid #ffffff1f; box-shadow:0 18px 50px #000a; text-align:start }
.heading { padding:6px 10px 8px; font-size:12px; color:#ffffff9c }
.shut { display:none }
.item { display:grid; grid-template-columns:18px minmax(0,1fr); gap:8px; align-items:center; width:100%; min-height:42px; padding:7px 10px; border-radius:8px; font-size:14px; text-align:start; color:#fff }
.item:hover,.item:focus-visible { background:#ffffff17; outline:none }
.item small { display:block; font-size:12px; color:#ffffff9c }
.tick { color:var(--glow); visibility:hidden }
.item[aria-checked=true] .tick { visibility:visible }
@container (max-width:560px) { .menu { position:static } .panel { z-index:2; inset-inline:8px; inset-block-end:8px; width:auto; max-width:none; max-height:calc(max(56.25cqw,240px) - 16px); padding-top:0 }
  .heading { position:sticky; top:0; z-index:1; display:flex; align-items:center; justify-content:space-between; margin-inline:-8px; padding:4px 6px 4px 18px; background:#15171c }
  .shut { display:grid; place-items:center; width:44px; height:40px; font-size:16px; color:#fff }
}
</style>
