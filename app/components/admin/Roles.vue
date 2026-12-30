<template>
  <div class="space-y-5">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <NuxtLink class="btn btn-secondary" to="/admin/users"><Icon name="ph:users" />{{ t('admin.nav.users.label') }}</NuxtLink>
      <button class="btn btn-primary" :disabled="busy" @click="edit()"><Icon name="ph:plus" />{{ t('admin.roles.createTitle') }}</button>
    </div>
    <p v-if="error || noRoleError || defaultError" role="alert">{{ t('common.error') }}</p>
    <div v-if="noRole || roles?.length" class="card divide-y divide-border">
      <div v-if="noRole" id="no-role-permissions" class="flex gap-4 flex-wrap p-5 items-center">
        <div class="flex-1 min-w-40">
          <strong id="no-role-label" class="flex items-center gap-2 break-all"><Icon name="ph:users-three" />{{ t('admin.roles.noRoleTitle') }}</strong>
        </div>
        <div class="text-sm text-text-secondary">{{ t('admin.layout.permissions') }} · {{ noRoleEnabled }}/{{ noRolePermissionKeys.length }}</div>
        <button ref="noRoleTrigger" class="btn btn-secondary" :disabled="busy" :aria-expanded="editingNoRole"
          :aria-controls="editingNoRole ? 'role-editor' : undefined" aria-labelledby="no-role-edit-label no-role-label"
          @click="editNoRole"><span id="no-role-edit-label">{{ t('common.edit') }}</span></button>
      </div>
      <div v-if="defaultRole && roles?.length" class="flex gap-4 flex-wrap p-5 items-center">
        <div class="flex-1 min-w-40">
          <label for="default-role" class="flex items-center gap-2 font-bold"><Icon name="ph:user-plus" />{{ t('admin.roles.defaultTitle') }}</label>
          <p id="default-role-hint" class="text-sm text-text-secondary">{{ t('admin.roles.defaultHint') }}</p>
        </div>
        <select id="default-role" class="input w-auto" :value="defaultRole.roleId ?? ''" :disabled="busy"
          aria-describedby="default-role-hint" @change="saveDefault($event.target as HTMLSelectElement)">
          <option value="">{{ t('admin.users.noRole') }}</option>
          <option v-for="role in roles" :key="role.id" :value="role.id">{{ role.name }}</option>
        </select>
      </div>
      <div v-for="role in roles" :key="role.id" class="flex gap-4 flex-wrap p-5 items-center">
        <div class="flex-1 min-w-40">
          <strong class="flex items-center gap-2 break-all"><i :style="{background:role.color}" />{{ role.name }}</strong>
          <NuxtLink :to="{path:'/admin/users',query:{role:role.id}}" class="text-sm text-free hover:underline">{{ t('admin.nav.users.label') }} · {{ role.members }} ↗</NuxtLink>
        </div>
        <div class="text-sm text-text-secondary">
          {{ t('admin.layout.permissions') }} · {{ keys.filter(key=>role[key]).length }}/{{ keys.length }}
          <p v-if="role.minUploads">{{ t('rewards.uploads') }} ≥ {{ role.minUploads }} · {{ t('admin.layout.priority') }} {{ role.priority }}
            <span v-if="role.minGib"> · {{ t('admin.layout.volume') }} ≥ {{ role.minGib }}</span>
          </p>
        </div>
        <button class="btn btn-secondary" :disabled="busy" @click="edit(role)">{{ t('common.edit') }}</button>
        <button class="btn text-error" :disabled="busy" :aria-label="t('admin.roles.delete') + ' ' + role.name" @click="remove(role)"><Icon name="ph:trash" /></button>
      </div>
    </div>
    <form v-if="draft || editingNoRole" id="role-editor" class="card" aria-labelledby="role-editor-title"
      @submit.prevent="editingNoRole ? saveNoRole() : save()">
      <div class="card-header">
        <h2 id="role-editor-title" ref="editorHeading" tabindex="-1">{{ editingNoRole ? t('admin.roles.noRoleTitle') : draft?.id ? t('common.edit') : t('admin.roles.createTitle') }}</h2>
        <span v-if="draft" class="flex items-center gap-2 font-semibold break-all"><i :style="{background:draft.color}" />{{ draft.name }}</span>
      </div>
      <fieldset class="card-body space-y-5" :disabled="busy">
        <template v-if="editingNoRole">
          <p class="text-sm text-text-secondary">{{ t('admin.roles.noRoleHint') }}</p>
          <h3>{{ t('admin.layout.permissions') }}</h3>
          <div class="grid md:grid-cols-2 gap-2">
            <label v-for="key in noRolePermissionKeys" :key="key" class="policy" :class="{ 'opacity-60': !noRoleDraft[key] }">
              {{ t(rights[key]) }}
              <ToggleSwitch v-model="noRoleDraft[key]" :aria-label="t(rights[key])" />
            </label>
          </div>
          <div class="flex justify-end gap-3">
            <button type="button" class="btn btn-ghost" @click="closeEditor">{{ t('common.cancel') }}</button>
            <button type="submit" class="btn btn-primary">{{ t('common.save') }}</button>
          </div>
        </template>
        <template v-else-if="draft">
        <div class="flex items-center flex-wrap gap-3">
          <input ref="field" v-model.trim="draft.name" class="input flex-1 min-w-32" required maxlength="50" :aria-label="t('common.name')" :placeholder="t('admin.roles.namePlaceholder')" />
          <div class="flex items-center gap-2">
            <button v-for="color in palette" :key="color" type="button" class="rounded-full w-6 h-6" :style="{background:color}" :aria-label="color" :aria-pressed="color===draft.color" @click="draft.color=color">
              <Icon v-if="color===draft.color" name="ph:check-bold" class="text-black" />
            </button>
            <input v-model="draft.color" type="color" class="h-7 w-7 rounded cursor-pointer" :aria-label="t('admin.roles.color')" />
          </div>
        </div>
        <h3>{{ t('admin.layout.permissions') }}</h3>
        <div class="grid md:grid-cols-2 gap-2">
          <label v-for="(label,key) in rights" :key="key" class="policy" :class="{ 'opacity-60': !draft[key] }">
            {{ t(label) }}
            <ToggleSwitch v-model="draft[key]" :aria-label="t(label)" :disabled="key==='canUploadWithoutModeration' && !draft.canUpload" />
          </label>
        </div>
        <div class="border-t border-border pt-4 space-y-3">
          <label class="inline-flex items-center gap-3 font-semibold">
            <ToggleSwitch v-model="automatic" :aria-label="t('admin.layout.auto')" />{{ t('admin.layout.auto') }}
          </label>
          <template v-if="automatic">
            <div class="grid sm:grid-cols-3 gap-3">
              <label v-for="(label,key) in conditions" :key="key" class="text-sm">{{ t(label) }}
                <input v-model.number="draft[key]" type="number" :min="key==='minUploads'?1:0" max="1000000" required class="input w-full mt-2" />
              </label>
            </div>
            <p class="text-sm text-text-secondary">{{ t('admin.layout.rules') }}</p>
          </template>
        </div>
        <div class="flex justify-end gap-3">
          <button type="button" class="btn btn-ghost" @click="closeEditor">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary" :disabled="!draft.name">{{ t(draft.id?'common.save':'common.create') }}</button>
        </div>
        </template>
      </fieldset>
    </form>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';
import { defaultNoRolePermissions, noRolePermissionKeys, type NoRolePermissions } from '~~/shared/utils/noRolePermissions';

const rights = {
  canUpload: 'dashboard.upload', canUploadWithoutModeration: 'admin.roles.canBypass',
  canCreateTopics: 'forum.newTopic.title', canReply: 'rewards.posts',
  canComment: 'rewards.comments', canCreateBounties: 'bonus.bounties.new', canInvite: 'shell.nav.invites',
  canWatch: 'media.title', canMergeTorrents: 'admin.roles.canMerge',
};
const conditions = { minUploads: 'rewards.uploads', minGib: 'admin.layout.volume', priority: 'admin.layout.priority' };
type Role = Record<keyof typeof rights, boolean> & Record<keyof typeof conditions, number> &
  { id: string; name: string; color: string; members: number };
const keys = Object.keys(rights) as (keyof typeof rights)[];
const palette = ['#7addc8','#7fb7ff','#c2aaff','#ff93ac','#f7bc75','#d2ee72'];
const { t } = useI18n();
const notices = useNotificationStore();
const {data: roles, refresh, error} = await useFetch<Role[]>('/api/admin/roles?counts=1');
const { data: noRole, error: noRoleError } = await useFetch<NoRolePermissions>('/api/admin/roles/no-role-permissions');
const { data: defaultRole, refresh: refreshDefault, error: defaultError } = await useFetch<{ roleId: string | null }>('/api/admin/roles/default');
const noRoleDraft = reactive<NoRolePermissions>({ ...defaultNoRolePermissions });
watch(noRole, (value) => {
  if (value) Object.assign(noRoleDraft, value);
}, { immediate: true });
const draft = ref<Role | null>(null);
const editingNoRole = ref(false);
const field = ref<HTMLInputElement>();
const noRoleTrigger = ref<HTMLButtonElement>();
const editorHeading = ref<HTMLElement>();
const automatic = ref(false);
const busy = ref(false);
function edit(role?: Role) {
  editingNoRole.value = false;
  automatic.value = !!role?.minUploads;
  draft.value = role ? {...role, minUploads: role.minUploads || 1} : {
    id:'', name:'', color:palette[0]!, members:0, minUploads:1, minGib:0, priority:0,
    canUpload:true, canUploadWithoutModeration:false, canCreateTopics:true, canReply:true, canComment:true, canCreateBounties:true, canInvite:true, canWatch:true, canMergeTorrents:false,
  };
  nextTick(() => { field.value?.focus(); field.value?.scrollIntoView({block:'center'}); });
}
function editNoRole() {
  if (!noRole.value || busy.value) return;
  Object.assign(noRoleDraft, noRole.value);
  draft.value = null;
  editingNoRole.value = true;
  nextTick(() => { editorHeading.value?.focus(); editorHeading.value?.scrollIntoView({block:'center'}); });
}
function closeEditor() {
  const restoreFocus = editingNoRole.value;
  draft.value = null;
  editingNoRole.value = false;
  if (noRole.value) Object.assign(noRoleDraft, noRole.value);
  if (restoreFocus) nextTick(() => noRoleTrigger.value?.focus());
}
const noRoleEnabled = computed(() => noRolePermissionKeys.filter(key => noRole.value?.[key]).length);
watch(() => draft.value?.canUpload, allowed => {
  if (!allowed && draft.value) draft.value.canUploadWithoutModeration = false;
});
async function save() {
  if (!draft.value || busy.value) return;
  const {id, members, ...body} = draft.value;
  if (!automatic.value) Object.assign(body, {minUploads:0, minGib:0, priority:0});
  busy.value = true;
  try {
    await $fetch('/api/admin/roles' + (id ? '/' + id : ''), {method:id?'PUT':'POST', body});
    draft.value = null;
    await refresh();
    notices.success(t('common.saved'));
  } catch { notices.error(t(id?'admin.roles.updateFailed':'admin.roles.createFailed')); }
  finally { busy.value = false; }
}
async function saveNoRole() {
  if (!noRole.value || busy.value) return;
  busy.value = true;
  try {
    noRole.value = await $fetch<NoRolePermissions>('/api/admin/roles/no-role-permissions', { method: 'PUT', body: { ...noRoleDraft } });
    closeEditor();
    notices.success(t('common.saved'));
  } catch { notices.error(t('admin.roles.noRoleFailed')); }
  finally { busy.value = false; }
}
async function saveDefault(select: HTMLSelectElement) {
  if (busy.value) return;
  busy.value = true;
  try {
    defaultRole.value = await $fetch<{ roleId: string | null }>('/api/admin/roles/default', { method: 'PUT', body: { roleId: select.value || null } });
    notices.success(t('common.saved'));
  } catch {
    select.value = defaultRole.value?.roleId ?? '';
    notices.error(t('admin.roles.updateFailed'));
  }
  finally { busy.value = false; }
}
async function remove(role: Role) {
  if (!await requestConfirmation(t('admin.roles.confirmDelete', {name:role.name}))) return;
  busy.value = true;
  try {
    await $fetch('/api/admin/roles/'+role.id, {method:'DELETE'});
    if (draft.value?.id === role.id) draft.value = null;
    await Promise.all([refresh(), refreshDefault()]);
  } catch { notices.error(t('admin.roles.deleteFailed')); }
  finally { busy.value = false; }
}
</script>

<style scoped>
.policy { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 14px; border:1px solid rgb(var(--line)); border-radius:10px; font-size:14px }
i { display:inline-block; width:12px; height:12px; border-radius:50%; flex:none }
</style>
