<template>
  <div id="member-search">
    <div v-if="admin" class="filters">
      <button v-for="item in filters" :key="item.id" :aria-pressed="filter === item.id" @click="changeFilter(item.id)">
        <Icon :name="item.icon" />{{ t(item.label) }}
      </button>
      <NuxtLink to="/admin/roles" class="btn btn-secondary"><Icon name="ph:identification-badge" />{{ t('admin.roles.title') }}</NuxtLink>
    </div>
    <div class="card">
      <form class="card-header" @submit.prevent="find(1)">
        <div class="search">
          <Icon name="ph:magnifying-glass" />
          <input v-model="query" type="search" maxlength="50" :placeholder="t('common.username')" :aria-label="t('common.username')"
            @search="!query && find(1)" />
        </div>
        <select v-if="admin && roles.length" v-model="role" class="input" :aria-label="t('common.role')" @change="find(1)">
          <option value="">{{ t('common.role') }} · {{ t('common.all') }}</option>
          <option v-for="r in roles" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
        <button type="submit" class="btn btn-primary" :disabled="loading || (!admin && !query.trim())">
          <Icon v-if="loading" name="ph:circle-notch" class="animate-spin" />{{ t('common.search') }}
        </button>
      </form>
      <p v-if="error" class="p-5 text-error" role="alert">{{ t('users.moderation.failed') }}</p>
      <p v-else-if="loading && !rows.length" class="p-5 text-text-secondary" role="status">{{ t('common.loading') }}</p>
      <div v-else-if="!rows.length && searched" class="py-12 text-center text-text-secondary">
        <Icon name="ph:user-list-duotone" class="text-4xl mb-2" />
        <p>{{ t('admin.users.empty') }}</p>
        <button v-if="query || filter || role" class="btn btn-secondary mt-4" @click="reset">{{ t('common.reset') }}</button>
      </div>
      <div v-else :aria-busy="loading" :class="{ 'opacity-60': loading }">
        <section v-for="member in rows" :key="member.id" class="record">
          <div class="member">
            <NuxtLink :to="'/users/' + member.id" class="identity">
              <UserAvatar :name="member.username" :url="member.avatarUrl" />
              <span class="min-w-0">
                <bdi class="block font-semibold truncate">{{ member.username }}</bdi>
                <time class="text-xs text-text-secondary" :datetime="member.createdAt">{{ formatDate(member.createdAt) }}</time>
              </span>
            </NuxtLink>
            <div class="badges">
              <span v-if="member.isBanned" class="text-error"><Icon name="ph:prohibit" />{{ t('users.moderation.status.banned') }}</span>
              <span v-if="member.isAdmin" class="text-free"><Icon name="ph:crown" />{{ t('common.admin') }}</span>
              <span v-if="member.isModerator" class="text-seed"><Icon name="ph:shield-check" />{{ t('common.moderator') }}</span>
              <span v-if="member.roleId && byId.get(member.roleId)">
                <i class="h-2 w-2 rounded-full" :style="{ background: byId.get(member.roleId)?.color }" />{{ byId.get(member.roleId)?.name }}
              </span>
            </div>
            <div class="controls">
              <button :title="t('common.copy') + ' ID'" :aria-label="t('common.copy') + ' ID ' + member.username" class="btn btn-ghost"
                @click="copyId(member.id)"><Icon name="ph:copy" />ID</button>
              <button v-if="admin" class="btn btn-secondary" :aria-expanded="expanded(member, 'access')" @click="toggle(member, 'access')">
                <Icon name="ph:user-gear" />{{ t('admin.nav.roles.label') }}
              </button>
              <button v-if="member.id !== user?.id || admin" class="btn btn-secondary" :aria-expanded="expanded(member, 'tools')" @click="toggle(member, 'tools')">
                {{ t(member.id === user?.id ? 'common.ratio' : 'common.actions') }}
                <Icon :name="expanded(member, 'tools') ? 'ph:caret-up' : 'ph:caret-down'" />
              </button>
            </div>
          </div>
          <form v-if="admin && expanded(member, 'access')" class="access" @submit.prevent="save(member)">
            <fieldset :disabled="saving">
              <label><ToggleSwitch v-model="draft.isModerator" :aria-label="t('common.moderator')" />{{ t('common.moderator') }}</label>
              <label><ToggleSwitch v-model="draft.isAdmin" :aria-label="t('common.admin')" />{{ t('common.admin') }}</label>
              <label>{{ t('common.role') }}
                <select v-model="draft.roleId" class="input">
                  <option value="auto">{{ t('admin.layout.auto') }}</option>
                  <option value="">{{ t('admin.users.noRole') }}</option>
                  <option v-for="r in roles" :key="r.id" :value="r.id">{{ r.name }}</option>
                </select>
              </label>
              <NuxtLink v-if="!roles.length" to="/admin/roles" class="text-free hover:underline">{{ t('admin.roles.createTitle') }}</NuxtLink>
              <div class="flex gap-2 ms-auto">
                <button type="button" class="btn btn-ghost" @click="open = null">{{ t('common.cancel') }}</button>
                <button type="submit" class="btn btn-primary" :disabled="!changed(member)">{{ t('common.save') }}</button>
              </div>
            </fieldset>
          </form>
          <template v-if="expanded(member, 'tools')">
            <AdminUserStats v-if="member.id === user?.id && admin" :user-id="member.id" :username="member.username" />
            <UserModerationPanel v-else directory :user-id="member.id" :username="member.username" @changed="reload" />
          </template>
        </section>
        <ListPagination class="px-5" :page="pagination.page" :pages="pagination.pages" anchor="member-search" @update:page="find($event, lastSearch)" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';

interface Member {
  id: string;
  username: string;
  avatarUrl: string | null;
  isAdmin: boolean;
  isModerator: boolean;
  isBanned: boolean;
  roleId: string | null; roleManual: boolean;
  createdAt: string;
}
interface Role { id: string; name: string; color: string }
const { t } = useI18n();
const notifications = useNotificationStore();
const { user } = useUserSession();
const admin = computed(() => user.value?.isAdmin);
const route = useRoute();
const filters = [
  { id: '', label: 'common.all', icon: 'ph:users' },
  { id: 'moderators', label: 'admin.layout.moderators', icon: 'ph:shield-check' },
  { id: 'admins', label: 'admin.layout.admins', icon: 'ph:crown' },
  { id: 'banned', label: 'admin.layout.banned', icon: 'ph:prohibit' },
];
const filter = ref('');
const role = ref('');
const roles = ref<Role[]>([]);
const byId = computed(() => new Map(roles.value.map(r => [r.id, r])));
const rows = ref<Member[]>([]);
const pagination = ref({ page: 1, pages: 0 });
const loading = ref(false);
const saving = ref(false);
const error = ref(false);
const searched = ref(false);
const query = ref('');
const lastSearch = ref('');
const open = ref<{ id: string; panel: 'access' | 'tools' } | null>(null);
const draft = reactive({ isModerator: false, isAdmin: false, roleId: '' });

onMounted(async () => {
  if (!admin.value) return;
  if (typeof route.query.role === 'string') role.value = route.query.role;
  void find(1);
  try {
    roles.value = await $fetch<Role[]>('/api/admin/roles');
  } catch {
    notifications.error(t('users.moderation.failed'));
  }
});
function changeFilter(next: string) {
  filter.value = next;
  void find(1);
}
function reset() {
  query.value = role.value = '';
  changeFilter('');
}
let generation = 0;
async function find(page: number, search = query.value.trim(), preserve = false): Promise<void> {
  const request = ++generation;
  if (!preserve) open.value = null;
  error.value = false;
  if (!admin.value && !search) {
    rows.value = [];
    loading.value = searched.value = false;
    return;
  }
  loading.value = true;
  try {
    const result = await $fetch<{ data: Member[]; pagination: { page: number; pages: number } }>('/api/admin/users', {
      params: { search, page, ...(admin.value && { directory: 1, filter: filter.value, role: role.value }) },
    });
    if (request !== generation) return;
    if (page > 1 && page > result.pagination.pages) return await find(Math.max(1, result.pagination.pages), search);
    rows.value = result.data;
    pagination.value = result.pagination;
    lastSearch.value = search;
    searched.value = true;
  } catch {
    if (request === generation) error.value = true;
  } finally {
    if (request === generation) loading.value = false;
  }
}
function reload() { return find(pagination.value.page, lastSearch.value, true); }
function expanded(member: Member, panel: string) {
  return open.value?.id === member.id && open.value.panel === panel;
}
function toggle(member: Member, panel: 'access' | 'tools') {
  if (saving.value || loading.value) return;
  open.value = expanded(member, panel) ? null : { id: member.id, panel };
  Object.assign(draft, { isAdmin: member.isAdmin, isModerator: member.isModerator, roleId: member.roleManual ? member.roleId ?? '' : 'auto' });
}
function changed(member: Member) {
  return draft.isAdmin !== member.isAdmin || draft.isModerator !== member.isModerator || draft.roleId !== (member.roleManual ? member.roleId ?? '' : 'auto');
}
async function save(member: Member) {
  if (saving.value || !changed(member)) return;
  const { isAdmin, isModerator, roleId } = draft;
  const staff = isAdmin !== member.isAdmin || isModerator !== member.isModerator;
  if (staff && !await requestConfirmation(t('admin.layout.confirmAccess', { name: member.username }) +
    '\n' + t('common.moderator') + ' · ' + t(isModerator ? 'common.enabled' : 'common.disabled') +
    '\n' + t('common.admin') + ' · ' + t(isAdmin ? 'common.enabled' : 'common.disabled'))) return;
  saving.value = true;
  try {
    if (roleId !== (member.roleManual ? member.roleId ?? '' : 'auto')) {
      await $fetch('/api/admin/users/' + member.id + '/assign-role', { method: 'PUT', body: { automatic: roleId === 'auto', roleId: roleId === 'auto' ? null : roleId || null } });
    }
    if (staff) {
      await $fetch('/api/admin/users/' + member.id + '/role', { method: 'PUT', body: { isAdmin, isModerator } });
    }
    notifications.success(t('users.moderation.roles.done', { name: member.username }));
    if (member.id === user.value?.id && !isAdmin) return reloadNuxtApp({ path: '/', force: true });
  } catch {
    notifications.error(t('admin.users.updateRoleFailed'));
  } finally {
    open.value = null;
    saving.value = false;
    await reload();
  }
}
async function copyId(id: string) {
  try {
    await navigator.clipboard.writeText(id);
    notifications.success(t('common.copied'));
  } catch {
    notifications.error(t('common.error'));
  }
}
</script>

<style scoped>
.filters,.filters button,.identity,.member,.controls,.badges,.badges span,.search,.access fieldset,.access label { display:flex; align-items:center; gap:9px }
.filters,.member,.controls,.badges,.access fieldset { flex-wrap:wrap }
.filters { margin-bottom:18px; gap:5px }
.filters button { padding:8px 14px; border-radius:9px; color:rgb(var(--ink-2)); font-weight:500 }
.filters button:hover { background:rgb(var(--hover)) }
.filters a { margin-inline-start:auto }
.filters button[aria-pressed=true],.controls button[aria-expanded=true] { color:var(--purple,rgb(var(--free))); background:rgb(var(--free)/.14) }
.search { background:rgb(var(--bg)); border:1px solid rgb(var(--line)); color:rgb(var(--ink-2)); padding:8px 14px; border-radius:9px; flex:1 1 200px }
.search:focus-within { border-color:rgb(var(--free)) }
.search input { flex:1; min-width:0; background:none; outline:0; box-shadow:none; color:rgb(var(--ink)) }
.record { padding-inline:var(--inset,16px); border-bottom:1px solid rgb(var(--line)) }
.record:last-of-type { border:0 }
.member { padding-block:15px; gap:14px }
.identity { min-width:0; flex:1 1 210px; line-height:1.35; gap:12px }
.identity:hover { color:var(--purple,rgb(var(--free))) }
.badges span { padding:3px 10px; font-size:12px; font-weight:500; line-height:1.6; gap:5px; background:color-mix(in srgb,currentColor 10%,transparent); border-radius:7px; overflow-wrap:anywhere }
.controls { margin-inline-start:auto }
.access { background:rgb(var(--raised)); padding:16px; border-radius:12px; margin-bottom:16px }
.access fieldset { min-width:0; gap:20px }
.access label { min-width:0; font-weight:500 }
.access select { background:rgb(var(--surface)); min-width:0; max-width:210px }
@media(max-width:700px) {
  .filters button { font-size:13px; padding:6px 9px }
  .filters a { margin-inline-start:0 }
  .member,.controls { gap:8px }
  .controls { width:100%; justify-content:flex-end }
  .controls .btn { padding-inline:9px }
  .access fieldset { align-items:stretch; flex-direction:column; gap:14px }
  .access label { justify-content:space-between }
  .card-header { flex-wrap:wrap }
  .search { flex-basis:140px }
  .search:has(~ select) { flex-basis:100% }
  .card-header select { flex:1 }
}
</style>
