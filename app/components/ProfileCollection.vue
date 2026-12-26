<template>
  <div v-if="hasControls" class="wardrobe">
    <div class="flex flex-wrap gap-2 items-center">
      <strong class="me-auto">{{ t('bonus.shop.inventory') }}</strong>
      <NuxtLink to="/shop" class="member-chip">{{ t('bonus.shop.title') }} ↗</NuxtLink>
    </div>
    <div class="flex flex-wrap gap-2 my-3">
      <button v-for="type in slots" :key="type" class="slot" :aria-pressed="!showScenes && slot===type" @click="showScenes=false; slot=type">
        {{ t('bonus.admin.types.'+type) }} <small>{{ owned(type).length }}</small>
      </button>
      <button v-if="visibility.profile_scenes" class="slot" :aria-pressed="showScenes" @click="showScenes=true">
        <Icon name="ph:sparkle" /> {{ t('bonus.shop.ambience') }} <small>{{ profileScenes.length }}</small>
      </button>
    </div>
    <p v-if="showScenes && outfit.profile_banner" class="text-sm text-text-secondary mb-3">{{ t('bonus.shop.bannerFirst') }}</p>
    <div v-if="showScenes" class="scenes">
      <button v-for="choice in sceneChoices" :key="choice" class="choice" :aria-pressed="profileScene===choice"
        :disabled="busy" @click="setScene(choice)">
        <span class="swatch">
          <Icon v-if="choice==='none'" name="ph:prohibit" class="text-xl" />
          <Icon v-else-if="choice==='auto'" name="ph:magic-wand" class="text-2xl" />
          <ProfileScene v-else :scene="choice" mini />
        </span>
        <span>{{ t(choice==='none'?'rewards.none':choice==='auto'?'bonus.shop.autoScene':'bonus.shop.scene_'+choice) }}</span>
        <Icon v-if="profileScene===choice" class="selected" name="ph:check-circle-fill" />
      </button>
    </div>
    <div v-else class="choices" :class="{ wide:slot==='profile_banner' }">
      <button class="choice" :aria-pressed="!outfit[slot]" :disabled="busy" @click="wear(null)">
        <Icon name="ph:prohibit" class="text-xl" />{{ t('rewards.none') }}
      </button>
      <button v-for="item in owned(slot)" :key="slot+item.variant" class="choice"
        :disabled="busy" :aria-pressed="outfit[slot]===item.variant" @click="wear(item.variant)">
        <CosmeticPreview :name="name" :url="url" :type="slot" :value="item.variant" />
        <span>{{ variants[slot][item.variant-1] }}</span>
        <Icon v-if="outfit[slot]===item.variant" class="selected" name="ph:check-circle-fill" />
      </button>
      <NuxtLink class="choice more" to="/shop" :title="t('bonus.shop.title')"><Icon name="ph:plus" class="text-xl" />{{ t('bonus.nav.shop') }}</NuxtLink>
    </div>
    <p v-if="failed" role="alert" class="text-red-400">{{ t('common.error') }}</p>
  </div>
</template>
<script setup lang="ts">
import { cosmeticTypes, variants, type CosmeticType, type Outfit } from '~~/shared/utils/cosmetics';
import { defaultCosmeticVisibility, visibleCosmeticTypes, type CosmeticVisibility } from '~~/shared/utils/cosmeticVisibility';
import { profileScenes, sceneChoices, type SceneChoice } from '~~/shared/utils/profileScenes';
const props = withDefaults(defineProps<{ profileScene:SceneChoice; inventory:{type:CosmeticType;variant:number}[]; outfit:Outfit; name:string; url:string|null; visibility?:CosmeticVisibility }>(), {
  visibility: () => ({ ...defaultCosmeticVisibility }),
});
const emit = defineEmits<{changed:[outfit:Outfit]; scene:[choice:SceneChoice]}>();
const { t } = useI18n();
const owned = (type:CosmeticType) => props.inventory.filter(item => item.type===type);
const slots = computed(() => visibleCosmeticTypes(props.visibility));
const slot = ref<CosmeticType>(slots.value.find(type => owned(type).length) ?? slots.value[0] ?? 'avatar_frame');
const hasControls = computed(() => slots.value.length > 0 || props.visibility.profile_scenes);
const busy = ref(false);
const failed = ref(false);
const showScenes = ref(slots.value.length === 0 && props.visibility.profile_scenes);
watch(slots, active => {
  if (!active.includes(slot.value)) slot.value = active.find(type => owned(type).length) ?? active[0] ?? 'avatar_frame';
});
watch(() => props.visibility.profile_scenes, active => { if (!active) showScenes.value = false; });
async function setScene(profileScene:SceneChoice) {
  const previous = props.profileScene;
  if (busy.value || previous===profileScene) return;
  busy.value = true;
  failed.value = false;
  emit('scene',profileScene);
  try {
    await $fetch('/api/users/me/scene',{method:'PUT',body:{profileScene}});
  } catch {
    emit('scene',previous);
    failed.value = true;
  } finally { busy.value = false; }
}
async function wear(variant:number|null) {
  const type = slot.value;
  if (busy.value || (props.outfit[type] ?? null)===variant) return;
  busy.value = true;
  failed.value = false;
  try {
    await $fetch('/api/shop/equip',{method:'PUT',body:{type,variant}});
    emit('changed',{...props.outfit,[type]:variant ?? undefined});
    window.dispatchEvent(new Event('account-changed'));
  } catch { failed.value = true; }
  finally { busy.value = false; }
}
</script>
<style scoped>
.wardrobe { border-top:1px solid rgb(var(--line)); padding:18px clamp(14px,2vw,26px) }
.slot,.choice { border:1px solid rgb(var(--line)); border-radius:12px; font-size:13px; transition:background .16s }
.slot { padding:7px 12px; display:flex; gap:9px; align-items:center }
.slot small { font:12px var(--mono,monospace); opacity:.75 }
.choices { display:flex; gap:10px; overflow-x:auto; padding:3px; scrollbar-width:thin }
.choice { flex:none; position:relative; width:115px; padding:5px 5px 8px; display:flex; flex-direction:column; justify-content:center; text-align:center; gap:4px; min-height:110px }
.choice :deep(.sample) { min-height:88px }
.choice .iconify { align-self:center }
.choice .selected { position:absolute; top:6px; right:6px; font-size:18px; border-radius:50%; background:rgb(var(--surface)) }
.wide button:has(.sample) { width:235px }
.more { border-style:dashed }
.slot:hover,.choice:hover { background:var(--wash); color:var(--tone); border-color:var(--tone) }
[aria-pressed=true] { border-color:var(--tone); color:var(--tone); box-shadow:0 0 0 1px var(--tone); background:var(--wash) }
.choice .selected { color:rgb(var(--free)) }
.scenes { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,135px),1fr)); padding:3px }
.scenes .choice { width:100%; justify-content:flex-start; gap:7px; min-height:0 }
.swatch { position:relative; height:78px; display:grid; place-items:center; border-radius:8px; overflow:hidden; background:var(--wash) }
</style>
