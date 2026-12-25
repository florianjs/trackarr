<template>
  <div class="space-y-9">
    <div v-if="!only" class="flex flex-wrap items-center gap-3">
      <p class="text-sm text-text-secondary flex-1 min-w-[240px]">{{ t('appearance.layout.hint') }}</p>
      <NuxtLink to="/admin/branding?section=home" class="btn btn-secondary"><Icon name="ph:house" />{{ t('appearance.tabs.home') }}</NuxtLink>
      <button type="button" class="btn btn-secondary" @click="opened = true; dialog?.showModal()">
        <Icon name="ph:arrows-out" />{{ t('appearance.home.preview') }}
      </button>
    </div>

    <!-- Main menu -->
    <section v-if="!only || only === 'menu'" class="space-y-4">
      <header>
        <h3>{{ t('appearance.layout.menu') }}</h3>
        <button type="button" class="btn btn-ghost" @click="layout.nav = copy(DEFAULT_LAYOUT.nav)">{{ t('common.reset') }}</button>
      </header>
      <div class="positions" role="group" :aria-label="t('appearance.layout.position')">
        <button v-for="id in NAV_POSITIONS" :key="id" type="button" :aria-pressed="layout.nav.position === id" @click="layout.nav.position = id">
          <Icon :name="positionIcons[id]" :class="{ 'rtl:-scale-x-100': id !== 'top' }" />{{ t('appearance.layout.positions.' + id) }}
        </button>
      </div>
      <div class="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <label v-if="layout.nav.position !== 'top'" class="flex items-center gap-3">
          <ToggleSwitch v-model="layout.nav.collapsed" :aria-label="t('appearance.layout.collapsed')" />{{ t('appearance.layout.collapsed') }}
        </label>
        <label class="flex items-center gap-3">
          <ToggleSwitch v-model="layout.nav.showVersion" :aria-label="t('appearance.layout.showVersion')" />{{ t('appearance.layout.showVersion') }}
        </label>
      </div>

      <div v-for="(group, i) in groups" :key="group.id" class="space-y-2" :data-group="group.id">
        <div class="flex items-center gap-1">
          <input class="input flex-1 max-w-xs text-sm" :value="group.label ?? ''" :maxlength="MAX_LABEL_LENGTH" :placeholder="groupName(group)"
            :aria-label="t('appearance.layout.groupName')" @input="renameGroup(i, ($event.target as HTMLInputElement).value)" />
          <button v-for="step in [-1, 1]" :key="step" type="button" class="btn btn-ghost p-2" :disabled="!groups[i + step]"
            :aria-label="t(step === 1 ? 'appearance.home.later' : 'appearance.home.earlier') + ' · ' + groupName(group)" @click="moveGroup(i, step)">
            <Icon :name="step === 1 ? 'ph:arrow-down' : 'ph:arrow-up'" />
          </button>
          <button v-if="!(group.id in NAV_GROUPS)" type="button" class="btn btn-ghost p-2" :aria-label="t('common.remove') + ' · ' + groupName(group)" @click="removeGroup(i)">
            <Icon name="ph:trash" />
          </button>
        </div>
        <AdminLayoutEntries v-model:editing="editing" :title="groupName(group)" :rows="group.items" :names="navNames" renamable
          :groups="groupOptions" :group-id="group.id"
          @place="(id, index) => placeNav(id, group.id, index)" @transfer="(id, to) => placeNav(id, to)"
          @change="changeNav" @remove="removeNav" />
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-secondary" :disabled="linkCount(navRows) >= MAX_MENU_LINKS" @click="addNavLink">
          <Icon name="ph:plus" />{{ t('appearance.layout.addLink') }}
        </button>
        <button type="button" class="btn btn-secondary" :disabled="groups.length >= MAX_NAV_GROUPS" @click="addGroup">
          <Icon name="ph:folder-plus" />{{ t('appearance.layout.addGroup') }}
        </button>
      </div>
      <p class="text-xs text-text-muted">{{ t('appearance.layout.permissions') }}</p>
    </section>

    <!-- Top bar and account menu: one flat list each -->
    <section v-for="list in lists.filter((row) => !only || row.key === only)" :key="list.key" class="space-y-4" :data-list="list.key">
      <header>
        <div>
          <h3>{{ t('appearance.layout.' + list.key) }}</h3>
          <p class="text-sm text-text-secondary">{{ t('appearance.layout.' + list.key + 'Hint') }}</p>
        </div>
        <button type="button" class="btn btn-ghost" @click="resetList(list.key)">{{ t('common.reset') }}</button>
      </header>
      <AdminLayoutEntries v-model:editing="editing" :title="t('appearance.layout.' + list.key)" :rows="list.rows" :names="list.names"
        @place="(id, index) => setList(list.key, placed(list.rows, id, index))"
        @change="(id, change) => setList(list.key, changed(list.rows, id, change))"
        @remove="id => setList(list.key, list.rows.filter(row => row.id !== id))" />
      <label v-if="list.key === 'bar'" class="block text-sm">
        {{ t('quests.currencyName') }}
        <input class="input w-full mt-1" :maxlength="MAX_POINT_NAME" :value="layout.pointName"
          :placeholder="t('appearance.options.values.points')" @input="layout.pointName = ($event.target as HTMLInputElement).value || undefined" />
        <span class="block text-xs text-text-secondary mt-1">{{ t('quests.currencyHelp') }}</span>
      </label>
      <label v-else class="flex items-center justify-between gap-3 text-sm">
        {{ t('dashboard.points') }}
        <ToggleSwitch :aria-label="t('dashboard.points')" :model-value="!layout.hideAccountBalance"
          @update:model-value="layout.hideAccountBalance = !$event || undefined" />
      </label>
      <button type="button" class="btn btn-secondary" :disabled="linkCount(list.rows) >= MAX_BAR_LINKS" @click="setList(list.key, [...list.rows, newLink()])">
        <Icon name="ph:plus" />{{ t('appearance.layout.addLink') }}
      </button>
    </section>

    <Teleport to="body">
      <dialog ref="dialog" :aria-label="t('appearance.home.preview')" class="m-0 max-w-none max-h-none h-dvh w-screen bg-bg-primary text-text-primary" @close="opened = false">
        <HomeStudio v-if="opened" :model-value="appearance.home" locked @close="dialog?.close()" />
      </dialog>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type { Appearance } from '~~/shared/utils/appearance';
import {
  DEFAULT_LAYOUT, MAX_POINT_NAME, MAX_BAR_LINKS, MAX_LABEL_LENGTH, MAX_MENU_LINKS, MAX_NAV_GROUPS, NAV_GROUPS, NAV_ITEMS, NAV_POSITIONS,
  accountEntries, barEntries, isMenuLink, menuGroups, placeNavEntry,
  type AccountEntry, type BarEntry, type MenuLink, type NavEntry, type NavGroup, type NavGroupId, type SiteLayout,
} from '~~/shared/utils/siteLayout';
import type { EntryChange } from './LayoutEntries.vue';

const draft = defineModel<Appearance>({ required: true });
/** Only one of the three lists, for the visual editor */
defineProps<{ only?: 'menu' | 'bar' | 'account' }>();
const { t } = useI18n();
const appearance = useAppearance();
const dialog = ref<HTMLDialogElement>();
const opened = ref(false);
/** Entry whose fields are open */
const editing = defineModel<string>('editing', { default: '' });
const layout = computed(() => draft.value.layout);
const positionIcons = { start: 'ph:sidebar-simple', end: 'ph:square-half', top: 'ph:browser' };
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const navNames = computed(() => Object.fromEntries(
  Object.entries(NAV_ITEMS).map(([id, item]) => [id, { text: t(item.label), icon: item.icon as string }])
));
const groups = computed(() => menuGroups(layout.value));
const navRows = computed(() => groups.value.flatMap((group) => group.items));
const groupName = (group: NavGroup) =>
  group.label || (group.id in NAV_GROUPS ? t(NAV_GROUPS[group.id as NavGroupId]) : t('appearance.layout.newGroup'));
const groupOptions = computed(() => groups.value.map((group) => ({ id: group.id, text: groupName(group) })));

type Names = Record<string, { text: string; icon: string }>;
type FlatList = { key: 'bar' | 'account'; rows: (BarEntry | AccountEntry)[]; names: Names };
const lists = computed((): FlatList[] => [
  { key: 'bar', rows: barEntries(layout.value), names: <Names>{
    search: { text: t('appearance.layout.search'), icon: 'ph:magnifying-glass' },
    stats: { text: t('dashboard.site.title'), icon: 'ph:chart-bar' },
    freeleech: { text: t('shell.freeleech.pill'), icon: 'ph:gift' },
    points: { text: t('dashboard.points'), icon: 'ph:coins' },
    transfer: { text: t('appearance.layout.transfer'), icon: 'ph:arrows-down-up' },
  } },
  { key: 'account', rows: accountEntries(layout.value), names: <Names>{
    shop: { text: t('shell.nav.shop'), icon: 'ph:coins' },
    profile: { text: t('shell.nav.profile'), icon: 'ph:user' },
    integrations: { text: t('integrations.nav'), icon: 'ph:plugs-connected' },
  } },
]);

const linkCount = (rows: { id: string }[]) => rows.filter(isMenuLink).length;
function newLink(): MenuLink {
  const link: MenuLink = { id: 'link-' + randomId(), label: t('appearance.layout.newLink'), icon: 'ph:link', url: 'https://' };
  editing.value = link.id;
  return link;
}
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => (n % 36).toString(36)).join('');

function placed<T extends { id: string }>(rows: T[], id: string, index: number): T[] {
  const from = rows.findIndex((row) => row.id === id);
  if (from < 0) return rows; // Dragged from another list
  const next = [...rows];
  next.splice(index, 0, next.splice(from, 1)[0]!);
  return next;
}
function changed<T extends { id: string }>(rows: T[], id: string, change: EntryChange): T[] {
  return rows.map((row) => (row.id === id ? { ...row, ...change } : row));
}
function resetList(key: FlatList['key']) {
  layout.value[key] = [];
  if (key === 'bar') delete layout.value.pointName;
  else delete layout.value.hideAccountBalance;
}
function setList(key: 'bar' | 'account', rows: { id: string }[]) {
  Object.assign(layout.value, { [key]: rows } as Partial<SiteLayout>);
}

const setGroups = (next: NavGroup[]) => { layout.value.nav.groups = next; };
function placeNav(id: string, to: string, index?: number) {
  setGroups(placeNavEntry(groups.value, id, to, index));
}
function changeNav(id: string, change: EntryChange) {
  setGroups(groups.value.map((group) => ({ ...group, items: changed<NavEntry>(group.items, id, change) })));
}
function removeNav(id: string) {
  setGroups(groups.value.map((group) => ({ ...group, items: group.items.filter((row) => row.id !== id) })));
}
function addNavLink() {
  const next = groups.value;
  next[0]!.items.push(newLink());
  setGroups([...next]);
}
function addGroup() {
  setGroups([...groups.value, { id: 'group-' + randomId(), label: t('appearance.layout.newGroup'), items: [] }]);
}
function renameGroup(index: number, value: string) {
  setGroups(groups.value.map((group, i) => (i === index ? { ...group, label: value.trim() ? value : undefined } : group)));
}
function moveGroup(index: number, step: number) {
  setGroups(placed(groups.value, groups.value[index]!.id, index + step));
}
/** Its entries move to the first group left: removing a group loses nothing */
function removeGroup(index: number) {
  const next = groups.value.filter((_, i) => i !== index);
  next[0]!.items.push(...groups.value[index]!.items);
  setGroups(next);
}
</script>

<style scoped>
section > header { display:flex; align-items:start; justify-content:space-between; gap:12px }
h3 { font-size:16px; font-weight:600 }
.positions { display:flex; flex-wrap:wrap; gap:10px }
.positions button { display:flex; align-items:center; gap:9px; padding:11px 16px; border:1px solid rgb(var(--line)); border-radius:10px; font-size:14px; color:rgb(var(--ink-2)) }
.positions button .iconify { font-size:20px }
.positions button[aria-pressed=true] { color:rgb(var(--ink)); border-color:rgb(var(--free)); background:rgb(var(--free)/.1) }
</style>
