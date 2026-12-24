<template>
  <form class="card mb-6" @submit.prevent="save">
    <div class="card-header"><h2><Icon name="ph:pencil-simple" />{{ t('rewards.edit') }}</h2></div>
    <fieldset class="card-body grid md:grid-cols-[minmax(190px,1fr)_3fr] gap-6" :disabled="busy">
      <div class="flex flex-col items-center gap-3 text-center">
        <MemberPortrait :ring="profile.outfit?.avatar_frame" large :url="preview" :name="profile.username" :icon="frame?.icon" :image="frame?.image" />
        <strong class="break-all mt-2"><MemberName :value="profile.outfit?.name_color">{{ profile.username }}</MemberName></strong>
        <span v-if="title" class="member-chip">{{ trophyName(title) }}</span>
        <input ref="picker" hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" @change="pick" />
        <button type="button" class="btn btn-secondary" @click="picker?.click()"><Icon name="ph:image" />{{ t('bonus.avatar.upload') }}</button>
        <button v-if="preview" type="button" class="text-sm text-red-400" @click="remove">{{ t('bonus.avatar.remove') }}</button>
      </div>
      <div class="min-w-0 space-y-4">
        <label class="block">{{ t('rewards.bio') }}
          <textarea v-model="bio" class="input w-full mt-2" rows="3" maxlength="300" />
          <span class="block text-xs text-end text-text-muted">{{ bio.length }} / 300</span>
        </label>
        <div v-if="profile.trophiesEnabled && rewards.length" class="space-y-3">
          <div v-for="mode in ['title','medal']" :key="mode">
            <p class="mb-2">{{ t(mode==='title'?'rewards.label':'rewards.frame') }}</p>
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-secondary" :aria-pressed="!(mode==='title'?titleId:frameId)"
                @click="mode==='title'?titleId=null:frameId=null">{{ t('rewards.none') }}</button>
              <button v-for="item in rewards" :key="item.id" type="button"
                class="btn" :class="(mode==='title'?titleId:frameId)===item.id?'btn-primary':'btn-secondary'"
                :aria-pressed="(mode==='title'?titleId:frameId)===item.id" @click="mode==='title'?titleId=item.id:frameId=item.id">
                <img v-if="mode==='medal'" class="w-9 rounded-full" :src="trophyArt(item.icon,item.image)" alt="" />
                {{ trophyName(item) }}
              </button>
            </div>
          </div>
        </div>
        <NuxtLink v-if="profile.trophiesEnabled" class="member-chip" to="/trophies"><Icon name="ph:trophy" />{{ t('rewards.title') }} ↗</NuxtLink>
        <section class="space-y-3 rounded-lg border border-border p-4">
          <h3 class="font-semibold">{{ t('profilePrivacy.title') }}</h3>
          <label class="flex items-center gap-2 cursor-pointer">
            <input v-model="privateProfile" type="checkbox" />
            {{ t('profilePrivacy.hideCompletely') }}
          </label>
          <div class="space-y-2">
            <label v-for="section in profilePrivacySections" :key="section" class="flex flex-wrap items-center justify-between gap-3">
              <span>{{ t(`profilePrivacy.sections.${section}`) }}</span>
              <select v-model="profilePrivacy[section]" class="input w-auto min-w-36">
                <option v-for="level in privacyLevels" :key="level" :value="level">
                  {{ t(`profilePrivacy.levels.${level}`) }}
                </option>
              </select>
            </label>
          </div>
          <p class="text-sm text-text-secondary">{{ t('profilePrivacy.uploadsScope') }}</p>
          <p class="text-sm text-text-secondary">
            {{ t(privateProfile ? 'profilePrivacy.hiddenPreview' : 'profilePrivacy.preview', {
              visible: memberVisibleCount, total: profilePrivacySections.length,
            }) }}
          </p>
        </section>
        <p v-if="failure" role="alert" class="text-red-400">{{ failure }}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <button type="button" class="btn btn-secondary" @click="emit('cancel')">{{ t('common.cancel') }}</button>
          <button class="btn btn-primary">{{ t(busy ? 'common.saving' : 'common.save') }}</button>
        </div>
      </div>
    </fieldset>
  </form>
</template>

<script setup lang="ts">
import { trophyArt } from '~~/shared/utils/trophies';
import { avatarFile } from '~/utils/webp';
import { useNotificationStore } from '~/stores/notifications';
import {
  normalizeProfilePrivacy,
  profilePrivacySections,
  type ProfilePrivacy,
  type ProfilePrivacyLevel,
} from '~~/shared/utils/profilePrivacy';

type Reward = { id: string; name: string; icon: number; image: string | null };
const privacyLevels: ProfilePrivacyLevel[] = ['members', 'staff', 'onlyMe'];
const props = defineProps<{ profile: {
  username: string; avatarUrl: string | null; bio?: string; privateProfile: boolean;
  profilePrivacy?: ProfilePrivacy; outfit?: import('~~/shared/utils/cosmetics').Outfit;
  trophiesEnabled?: boolean; title?: Reward | null; frame?: Reward | null; collected?: Reward[];
} }>();
const emit = defineEmits(['saved', 'cancel']);
const { t } = useI18n();
const trophyName = useTrophyName();
const notices = useNotificationStore();
const bio = ref(props.profile.bio ?? '');
const privateProfile = ref(props.profile.privateProfile);
const profilePrivacy = ref(normalizeProfilePrivacy(props.profile.profilePrivacy));
const titleId = ref(props.profile.title?.id ?? null);
const frameId = ref(props.profile.frame?.id ?? null);
const rewards = computed(() => props.profile.collected ?? []);
const frame = computed(() => rewards.value.find(item => item.id === frameId.value));
const title = computed(() => rewards.value.find(item => item.id === titleId.value));
const memberVisibleCount = computed(() => privateProfile.value ? 0
  : profilePrivacySections.filter(section => profilePrivacy.value[section] === 'members').length);
const busy = ref(false);
const failure = ref('');
const picker = ref<HTMLInputElement>();
const photo = shallowRef<File | null | undefined>();
const preview = ref(props.profile.avatarUrl);
function cleanup() {
  if (preview.value?.startsWith('blob:')) URL.revokeObjectURL(preview.value);
}
onBeforeUnmount(cleanup);
async function pick() {
  const file = picker.value?.files?.[0];
  if (!file || !picker.value) return;
  picker.value.value = '';
  busy.value = true;
  failure.value = '';
  try {
    photo.value = await avatarFile(file);
    cleanup();
    preview.value = URL.createObjectURL(photo.value);
  } catch {
    failure.value = t('bonus.avatar.hint');
  } finally { busy.value = false; }
}
function remove() {
  cleanup();
  photo.value = null;
  preview.value = null;
}
async function save() {
  if (busy.value) return;
  busy.value = true;
  failure.value = '';
  try {
    if (photo.value) {
      const body = new FormData();
      body.append('avatar', photo.value);
      await $fetch('/api/users/me/avatar', { method: 'POST', body });
    } else if (photo.value === null && props.profile.avatarUrl) {
      await $fetch('/api/users/me/avatar', { method: 'DELETE' });
    }
    photo.value = undefined;
    await $fetch('/api/users/me/profile', { method: 'PUT', body: {
      bio: bio.value, privateProfile: privateProfile.value, profilePrivacy: profilePrivacy.value,
      titleId: titleId.value, frameId: frameId.value,
    } });
    notices.success(t('common.saved'));
    window.dispatchEvent(new Event('account-changed'));
    notifyTrophyProgress();
    emit('saved');
  } catch (error: any) {
    failure.value = t(error.statusCode === 403 && photo.value ? 'bonus.shop.itemGifAvatar' : 'appearance.saveFailed');
  } finally { busy.value = false; }
}
</script>
