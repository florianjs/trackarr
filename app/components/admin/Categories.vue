<template>
  <div class="card manager">
    <div class="card-header flex flex-wrap items-center justify-between gap-3">
      <h3 class="flex items-center gap-2 text-sm font-medium">
        <Icon name="ph:folders" />{{ t('admin.categories.title') }}
      </h3>
      <button class="btn btn-secondary text-xs" :disabled="isSeeding" @click="seedCategories">
        <Icon :name="isSeeding ? 'ph:circle-notch' : 'ph:plant'" :class="{ 'animate-spin': isSeeding }" />
        {{ categories?.length ? t('admin.categories.complete') : t('admin.categories.seed') }}
      </button>
    </div>
    <div class="card-body">
      <form class="create" @submit.prevent="addCategory">
        <select v-model="parentCategoryId" class="input" :aria-label="t('admin.categories.rootCategory')">
          <option :value="null">{{ t('admin.categories.rootCategory') }}</option>
          <option v-for="category in flattenCategories(categories ?? [])" :key="category.id" :value="category.id">{{ category.path }}</option>
        </select>
        <input ref="nameField" v-model="newCategoryName" maxlength="100" required
          :placeholder="parentCategoryId ? t('admin.categories.newSubcategoryPlaceholder') : t('admin.categories.newCategoryPlaceholder')"
          class="input grow" />
        <input v-model.number="newCategoryNewznabId" type="number" min="1000" max="9999"
          :placeholder="t('admin.categories.newznabId')" class="input code" :title="t('admin.categories.newznabIdHint')" />
        <button type="submit" class="btn btn-primary" :disabled="!newCategoryName.trim() || isAdding">
          <Icon name="ph:plus-bold" />{{ t('common.add') }}
        </button>
      </form>
      <p v-if="!categories?.length" class="py-8 text-center text-sm text-text-muted">{{ t('admin.categories.empty') }}</p>
      <section v-for="root in categories" :key="root.id" class="tree">
        <div v-for="row in flattenCategories([root], expandedCategories)"
          :key="row.id" class="branch" :style="{ '--depth': row.depth }" :title="row.path" :class="{ child: row.parentId }">
          <template v-if="editingId === row.id">
            <form class="flex flex-wrap gap-2 w-full" @submit.prevent="saveEdit(row.id)" @keydown.esc="cancelEdit">
              <input v-model="editingName" class="input grow" maxlength="100" required :aria-label="t('common.name')" />
              <input v-model.number="editingNewznabId" class="input code" type="number" min="1000" max="9999"
                :placeholder="t('admin.categories.nzId')" :title="t('admin.categories.newznabIdTitle')" />
              <button type="submit" class="tool text-seed" :disabled="isSaving" :aria-label="t('common.save')"><Icon name="ph:check-bold" /></button>
              <button type="button" class="tool" :aria-label="t('common.cancel')" @click="cancelEdit"><Icon name="ph:x-bold" /></button>
            </form>
          </template>
          <template v-else>
            <button class="root" :aria-expanded="expandedCategories.has(row.id)"
              :disabled="!row.subcategories?.length" @click="toggleCategory(row.id)">
              <Icon :name="expandedCategories.has(row.id) ? 'ph:caret-down' : 'ph:caret-right'" class="rtl:-scale-x-100" :class="{ invisible: !row.subcategories?.length }" />
              <Icon :name="categoryIcon(row.name)" class="symbol" />
              <span>
                <strong>{{ row.name }}</strong>
                <small v-if="row.subcategories?.length">{{ t('admin.categories.subcategoriesCount', row.subcategories.length) }}</small>
                <small v-else>{{ row.slug }}</small>
              </span>
            </button>
            <span v-if="row.newznabId" class="num text-xs text-text-muted" :title="t('admin.categories.newznabIdTitle')">{{ row.newznabId }}</span>
            <button class="tool add" :title="t('admin.categories.addSub')"
              :aria-label="t('admin.categories.addSub') + ' · ' + row.name" @click="chooseParent(row.id)">
              <Icon name="ph:plus" /><span>{{ t('admin.categories.addSub') }}</span>
            </button>
            <button class="tool" :aria-label="t('common.edit') + ' · ' + row.name" :title="t('common.edit')" @click="startEdit(row)">
              <Icon name="ph:pencil-simple" />
            </button>
            <button class="tool remove" :aria-label="t('common.delete') + ' · ' + row.name" :title="t('common.delete')" @click="deleteCategory(row.id)">
              <Icon name="ph:trash" />
            </button>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { categoryIcon } from '~/utils/catalog';

const { t } = useI18n();
const notifications = useNotificationStore();
const nameField = ref<HTMLInputElement>();
function chooseParent(id: string) {
  parentCategoryId.value = id;
  expandedCategories.value.add(id);
  nameField.value?.focus({ preventScroll: true });
  nameField.value?.scrollIntoView({ block: 'center' });
}

interface Category {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  newznabId: number | null;
  subcategories?: Category[];
}

const { data: categories, refresh } =
  await useSharedFetch<Category[]>('/api/categories');

const newCategoryName = ref('');
const newCategoryNewznabId = ref<number | null>(null);
const parentCategoryId = ref<string | null>(null);
const isAdding = ref(false);
const expandedCategories = ref(new Set<string>());
const editingId = ref<string | null>(null);
const editingName = ref('');
const editingNewznabId = ref<number | null>(null);
const isSaving = ref(false);

function toggleCategory(id: string) {
  if (expandedCategories.value.has(id)) {
    expandedCategories.value.delete(id);
  } else {
    expandedCategories.value.add(id);
  }
}

function startEdit(category: Category) {
  editingId.value = category.id;
  editingName.value = category.name;
  editingNewznabId.value = category.newznabId;
}

function cancelEdit() {
  editingId.value = null;
  editingName.value = '';
  editingNewznabId.value = null;
}

async function saveEdit(id: string) {
  if (!editingName.value.trim() || isSaving.value) return;

  isSaving.value = true;
  try {
    await $fetch(`/api/admin/categories/${id}`, {
      method: 'PUT',
      body: {
        name: editingName.value.trim(),
        newznabId: editingNewznabId.value || null,
      },
    });
    editingId.value = null;
    editingName.value = '';
    editingNewznabId.value = null;
    await refresh();
  } catch (error: any) {
    notifyFailure(error.statusCode === 409 ? t('common.categoryExists') : t('admin.categories.updateFailed'));
  } finally {
    isSaving.value = false;
  }
}

async function addCategory() {
  if (!newCategoryName.value.trim() || isAdding.value) return;

  isAdding.value = true;
  try {
    await $fetch('/api/admin/categories', {
      method: 'POST',
      body: {
        name: newCategoryName.value.trim(),
        parentId: parentCategoryId.value,
        newznabId: newCategoryNewznabId.value || null,
      },
    });
    newCategoryName.value = '';
    newCategoryNewznabId.value = null;

    // Expand parent if adding subcategory
    if (parentCategoryId.value) {
      const parent = flattenCategories(categories.value ?? []).find(c => c.id === parentCategoryId.value);
      for (const id of [...(parent?.ancestors ?? []), parentCategoryId.value]) expandedCategories.value.add(id);
    }

    await refresh();
  } catch (error: any) {
    notifyFailure(error.statusCode === 409 ? t('common.categoryExists') : t('admin.categories.addFailed'));
  } finally {
    isAdding.value = false;
  }
}

async function deleteCategory(id: string) {
  if (!await requestConfirmation(t('admin.categories.confirmDelete'))) return;

  try {
    await $fetch(`/api/admin/categories/${id}`, {
      method: 'DELETE',
    });
    if (parentCategoryId.value === id) parentCategoryId.value = null;
    await refresh();
  } catch {
    notifyFailure(t('admin.categories.deleteFailed'));
  }
}

const isSeeding = ref(false);

async function seedCategories() {
  if (!await requestConfirmation(categories.value?.length ? t('admin.categories.confirmComplete') : t('admin.categories.confirmSeed'))) return;

  isSeeding.value = true;
  try {
    const result = await $fetch(
      '/api/admin/categories/seed',
      {
        method: 'POST',
      }
    );
    await refresh();
    notifications.success(t('admin.categories.seeded', result.created));
  } catch {
    notifyFailure(t('admin.categories.seedFailed'));
  } finally {
    isSeeding.value = false;
  }
}
</script>

<style scoped>
.manager { container:manager / inline-size }
.create,.branch,.root,.tool { display:flex; gap:8px; align-items:center }
.create select { max-width:min(100%,360px) }
.create { flex-wrap:wrap; margin-bottom:22px }
.input { min-width:0; width:auto; font-size:13px }
.code { width:128px }
.tree { margin-top:10px; border:1px solid rgb(var(--line)); border-radius:10px; overflow:hidden }
.branch { min-height:66px; padding:10px 12px; font-size:14px; background:rgb(var(--ink)/.02); overflow-wrap:anywhere }
.root { flex:1; text-align:start; min-width:0; gap:12px }
.root .iconify { flex:none }
.root .symbol { font-size:20px; color:var(--site-tone,rgb(var(--ink-2))) }
.root:disabled { opacity:1; cursor:default }
.child { border-top:1px solid rgb(var(--line)/.65); padding-inline-start:min(38%, calc(12px + 30px * var(--depth))); min-height:52px; background:transparent }
.child:hover { background:rgb(var(--ink)/.035) }
small { display:block; font-size:12px; color:rgb(var(--ink-2)) }
.tool { justify-content:center; min-width:32px; height:32px; font-size:16px; border-radius:8px; color:rgb(var(--ink-2)) }
.tool:hover { background:rgb(var(--ink)/.08); color:rgb(var(--ink)) }
.remove:hover { color:rgb(var(--danger)) }
.add { padding:0 10px; margin-inline-start:10px; background:rgb(var(--ink)/.055); color:var(--site-tone,rgb(var(--ink))) }
.add span:last-child { font-size:12px }
@container manager (max-width:640px) {
  .create select,.create .grow { width:100% }
  .branch { gap:3px; padding:8px }
  .child { padding-inline-start:min(23%, calc(6px + 14px * var(--depth))) }
  .root { gap:6px }
  .add { margin-inline-start:2px; padding:0 }
  .add span:last-child,.root .symbol { display:none }
}
@container manager (max-width:410px) {
  .branch .num { display:none }
  .branch form .grow { width:100% }
  .child { padding-inline-start:min(16%, calc(4px + 10px * var(--depth))) }
}
</style>
