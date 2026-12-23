<template>
  <section class="card blocks">
    <div class="card-header">
      <div>
        <h2 class="font-semibold">{{ t('admin.layout.blocks') }} · {{ active }} / {{ rows.length }}</h2>
        <p class="text-sm text-text-secondary mt-1">{{ t('admin.layout.drag') }}</p>
      </div>
      <button type="button" class="btn btn-ghost" @click="home.sections = undefined">{{ t('common.reset') }}</button>
    </div>
    <ol class="divide-y divide-border">
      <li v-for="(row,i) in rows" :key="row.id" :data-block="row.id"
        :class="{ over: target === i, muted: !row.visible }"
        @dragover.prevent="target=i" @drop.prevent="drop(i)">
        <span draggable="true" class="handle" @dragstart="start($event,i)" @dragend="clear">
          <Icon name="ph:dots-six-vertical-bold" />
        </span>
        <span class="symbol"><Icon :name="blockIcon(row.id)" /></span>
        <strong class="grow">{{ label(row.id) }}</strong>
        <select v-if="row.id==='comments'||row.id==='downloads'" class="input mode" :aria-label="label(row.id)"
          :value="row.panorama?'wide':'rank'" @change="update(i, {panorama: ($event.target as HTMLSelectElement).value==='wide'})">
          <option value="rank">{{ t('admin.layout.rank') }}</option>
          <option value="wide">{{ t('admin.layout.panorama') }}</option>
        </select>
        <select v-if="!FULL_WIDTH_BLOCKS.includes(row.id)" class="input mode" :aria-label="t('appearance.layout.width')+' · '+label(row.id)"
          :value="row.half?'half':'full'" @change="update(i, {half: ($event.target as HTMLSelectElement).value==='half' || undefined})">
          <option value="full">{{ t('appearance.layout.full') }}</option>
          <option value="half">{{ t('appearance.layout.half') }}</option>
        </select>
        <div class="flex">
          <button v-for="step in [-1,1]" :key="step" type="button" class="move btn-ghost"
            :disabled="!rows[i+step]" :aria-label="t(step===1?'appearance.home.later':'appearance.home.earlier')+' · '+label(row.id)"
            @click="move(i,i+step)"><Icon :name="step===1?'ph:arrow-down':'ph:arrow-up'" /></button>
        </div>
        <ToggleSwitch :aria-label="label(row.id)" :model-value="row.visible" :disabled="active===1 && row.visible"
          @update:model-value="update(i,{visible:$event})" />
        <p v-if="row.id==='shoutbox' && row.visible" class="warning" role="status">
          <Icon name="ph:warning" class="shrink-0 text-base" />
          <span>{{ t('appearance.layout.shoutboxWarning') }}<template v-if="branding && !branding.shoutboxEnabled"> {{ t('appearance.layout.shoutboxOff') }}</template></span>
        </p>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { FULL_WIDTH_BLOCKS, homeSections, type HomeSettings } from '~~/shared/utils/appearance';
const home = defineModel<HomeSettings>({required:true});
const { t } = useI18n();
const { data: branding } = useSharedFetch<{ shoutboxEnabled?: boolean }>('/api/branding');
const { blockLabel: label, blockIcon } = useHomeBlocks();
const rows = computed(() => homeSections(home.value));
const active = computed(() => rows.value.filter(r => r.visible).length);
const from = ref(-1);
const target = ref(-1);
function update(index:number, changes: {visible?:boolean; panorama?:boolean; half?:boolean}) {
  home.value.sections = rows.value.map((row,i) => i===index ? {...row,...changes} : row);
}
function start(event:DragEvent,i:number) {
  from.value = i;
  event.dataTransfer?.setData('text/plain',rows.value[i]!.id);
  event.dataTransfer?.setDragImage((event.currentTarget as HTMLElement).parentElement!,20,20);
}
function clear() { from.value = target.value = -1; }
function drop(i:number) { if (from.value >= 0) move(from.value,i); clear(); }
function move(a:number,b:number) {
  const next = [...rows.value];
  next.splice(b,0,next.splice(a,1)[0]!);
  home.value.sections = next;
}
</script>

<style scoped>
.blocks { container-type:inline-size }
li { display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:9px 18px 9px 8px; font-size:14px; background:rgb(var(--surface)) }
li.over { box-shadow:inset 0 2px rgb(var(--free)); background:rgb(var(--free)/.1) }
.symbol,.handle,.move { display:grid; place-items:center; width:32px; height:32px; border-radius:8px; font-size:18px; flex:none }
.symbol { color:rgb(var(--free)); background:rgb(var(--free)/.1) }
.handle { cursor:grab; color:rgb(var(--ink-2)) }
.warning { flex-basis:100%; display:flex; gap:8px; margin-inline-start:44px; font-size:13px; color:rgb(var(--leech)) }
strong { flex:1; min-width:0; font-weight:500; overflow-wrap:anywhere }
.muted strong,.muted .symbol { color:rgb(var(--ink-2)) }
.mode { width:auto; font-size:13px }
.move:disabled { opacity:.25 }
@container(max-width:600px) {
  li { gap:5px; padding:9px; flex-wrap:wrap }
  .symbol { display:none }
  strong { flex:1; min-width:0 }
  .mode { order:1; margin-inline-start:36px; width:calc(100% - 36px) }
}
</style>
