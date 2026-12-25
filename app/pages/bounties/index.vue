<template>
  <div class="space-y-6">
    <MemberHeading class="mb-6" icon="ph:target-duotone" :title="t('bonus.bounties.title')" :subtitle="t('bonus.bounties.subtitle')">
      <button class="btn btn-primary" @click="showForm = !showForm">
        <Icon name="ph:plus-bold" class="me-2" />
        {{ t('bonus.bounties.new') }}
      </button>
    </MemberHeading>

    <!-- Create -->
    <div v-if="showForm" class="card">
      <div class="card-body space-y-3">
        <div class="space-y-1">
          <label class="text-xs font-bold text-text-muted ms-1">
            {{ t('bonus.bounties.form.title') }}
          </label>
          <input
            v-model="form.title"
            type="text"
            maxlength="200"
            class="input w-full !py-2 text-xs"
            :placeholder="t('bonus.bounties.form.titlePlaceholder')"
          />
        </div>
        <div class="space-y-1">
          <label class="text-xs font-bold text-text-muted ms-1">
            {{ t('bonus.bounties.form.description') }}
          </label>
          <textarea
            v-model="form.description"
            rows="3"
            maxlength="5000"
            class="input w-full !py-2 text-xs resize-none"
            :placeholder="t('bonus.bounties.form.descriptionPlaceholder')"
          ></textarea>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="space-y-1">
            <label class="text-xs font-bold text-text-muted ms-1">
              {{ t('bonus.bounties.form.imdb') }}
            </label>
            <input v-model="form.imdbId" type="text" class="input w-full !py-2 text-xs font-mono" :placeholder="t('mediaIds.example')" />
          </div>
          <div class="space-y-1">
            <label class="text-xs font-bold text-text-muted ms-1">
              {{ t('bonus.bounties.form.category') }}
            </label>
            <select v-model="form.categoryId" class="input w-full !py-2 text-xs">
              <option value="">—</option>
              <option v-for="cat in flatCategories" :key="cat.id" :value="cat.id">{{ cat.name }}</option>
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-xs font-bold text-text-muted ms-1">
              {{ t('bonus.bounties.form.points') }}
            </label>
            <input v-model.number="form.points" type="number" :min="minPoints" class="input w-full !py-2 text-xs font-mono" />
          </div>
        </div>
        <p class="text-xs text-text-muted">
          {{ t('bonus.bounties.form.pointsHint', { min: minPoints, unit: unitName || t('bonus.unit') }) }}
        </p>
        <p v-if="formError" class="text-xs text-error">{{ formError }}</p>
        <div class="flex gap-2">
          <button class="btn btn-primary !py-2 text-xs" :disabled="submitting || form.title.trim().length < 3" @click="create">
            {{ t('bonus.bounties.form.submit') }}
          </button>
          <button class="btn btn-secondary !py-2 text-xs" @click="showForm = false">
            {{ t('bonus.bounties.form.cancel') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Filters -->
    <div class="flex flex-wrap items-center gap-2">
      <button
        v-for="s in statuses"
        :key="s"
        class="btn text-sm" :aria-pressed="status === s"
        :class="status === s ? 'btn-primary' : 'btn-secondary'"
        @click="status = s"
      >
        {{ t(`bonus.bounties.status.${s}`) }}
      </button>
      <input
        v-model="search" maxlength="100"
        type="search"
        class="input text-sm ms-auto w-full sm:w-64" :aria-label="t('bonus.bounties.search')"
        :placeholder="t('bonus.bounties.search')"
      />
    </div>

    <!-- Staff: bulk actions on the selection -->
    <div v-if="isStaff && data?.bounties.length" class="flex flex-wrap items-center gap-2 text-xs">
      <label class="flex items-center gap-2 text-text-secondary">
        <input
          type="checkbox"
          :checked="allSelected"
          :indeterminate="selected.length > 0 && !allSelected"
          @change="selected = toggleAll(selected, visibleIds)"
        />{{ t('bonus.bounties.bulk.selectAll') }}
      </label>
      <template v-if="selected.length">
        <span class="ms-auto text-text-muted num">{{ t('bonus.bounties.bulk.selected', { count: selected.length }) }}</span>
        <button type="button" class="btn btn-secondary text-xs" :disabled="bulkBusy" @click="runBulk('cancel')">
          <Icon name="ph:x-circle" aria-hidden="true" />{{ t('bonus.bounties.bulk.cancel') }}
        </button>
        <button type="button" class="btn btn-secondary text-xs hover:!text-danger" :disabled="bulkBusy" @click="runBulk('delete')">
          <Icon name="ph:trash" aria-hidden="true" />{{ t('bonus.bounties.bulk.delete') }}
        </button>
        <button type="button" class="btn btn-ghost text-xs" @click="selected = []">{{ t('bonus.bounties.bulk.clear') }}</button>
      </template>
    </div>

    <!-- List -->
    <div class="card">
      <div class="card-body">
        <div v-if="data?.bounties.length" class="divide-y divide-border">
          <div v-for="b in data.bounties" :key="b.id" class="flex items-center gap-3">
            <input
              v-if="isStaff"
              type="checkbox"
              class="shrink-0"
              :checked="selected.includes(b.id)"
              :aria-label="t('bonus.bounties.bulk.select', { title: b.title })"
              @change="selected = toggleSelection(selected, b.id)"
            />
            <NuxtLink
              :to="`/bounties/${b.id}`"
              class="flex-1 min-w-0 flex items-center justify-between gap-4 py-4 hover:bg-bg-tertiary/50 px-3 -mx-3 rounded-xl transition-colors"
            >
              <div class="min-w-0">
                <p class="text-base font-semibold text-text-primary break-words">{{ b.title }}</p>
                <p class="text-sm text-text-muted mt-0.5">
                  {{ t('bonus.bounties.requestedBy', { user: b.requester?.username ?? '?' }) }}
                  <span v-if="b.category"> · {{ b.category.name }}</span>
                  · {{ new Date(b.createdAt).toLocaleDateString(locale) }}
                </p>
              </div>
              <div class="text-end shrink-0">
                <p class="member-chip num">
                  {{ bonusAmount(Math.floor(b.totalPoints).toLocaleString(locale)) }}
                </p>
                <p class="text-xs text-text-muted">
                  {{ t(`bonus.bounties.status.${b.status}`) }}
                </p>
              </div>
            </NuxtLink>
          </div>
        </div>
        <p v-else class="text-xs text-text-muted">{{ t('bonus.bounties.empty') }}</p>
      </div>
    </div>
    <ListPagination v-model:page="page" :pages="pages" anchor="main" />
  </div>
</template>

<script setup lang="ts">
import { toggleAll, toggleSelection } from '~~/shared/utils/bulk';

import { refDebounced } from '@vueuse/core';

interface BountyRow {
  id: string;
  title: string;
  status: string;
  totalPoints: number;
  createdAt: string;
  requester: { id: string; username: string } | null;
  category: { id: string; name: string } | null;
}

interface CategoryNode {
  id: string;
  name: string;
  subcategories?: CategoryNode[];
}

const { bonusAmount, unitName } = useBonusUnit();
const { t, locale } = useI18n();
useHead({ title: () => t('bonus.bounties.title') });

const statuses = ['open', 'claimed', 'filled', 'cancelled', 'all'] as const;
const route = useRoute();
const router = useRouter();
const { page, clampPage } = useListPage();
function filter(change: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, ...change, page: undefined } });
}
const status = computed({
  get: () => statuses.find(s => s === route.query.status) ?? 'open',
  set: (s: string) => { filter({ status: s === 'open' ? undefined : s }); },
});
const term = computed(() => typeof route.query.q === 'string' ? route.query.q.slice(0, 100) : '');
const search = ref(term.value);
const debouncedSearch = refDebounced(search, 300);

watch(term, value => { search.value = value; });
watch(debouncedSearch, q => { if (q !== term.value) filter({ q: q || undefined }); });

const { data, refresh } = await useFetch<{ bounties: BountyRow[]; pagination: { total: number; limit: number } }>('/api/bounties', {
  query: { status, q: term, page, limit: 12 },
});
const pages = computed(() => data.value ? Math.ceil(data.value.pagination.total / data.value.pagination.limit) : 0);
clampPage(() => data.value ? pages.value : undefined);
const { data: me } = await useFetch<{ rules: { bountyMinPoints: number } }>('/api/bonus/me');
const { data: categories } = await useFetch<CategoryNode[]>('/api/categories', { default: () => [] });

// Bulk actions (staff)
const { user } = useUserSession();
const notifications = useNotificationStore();
const isStaff = computed(() => Boolean(user.value?.isAdmin || user.value?.isModerator));
const selected = ref<string[]>([]);
const bulkBusy = ref(false);
const visibleIds = computed(() => data.value?.bounties.map((b) => b.id) ?? []);
const allSelected = computed(() => visibleIds.value.length > 0 && visibleIds.value.every((id) => selected.value.includes(id)));
watch([status, term, page], () => (selected.value = []));

async function runBulk(action: 'cancel' | 'delete') {
  if (!selected.value.length || bulkBusy.value) return;
  if (!await requestConfirmation(t(`bonus.bounties.bulk.confirm.${action}`, { count: selected.value.length }))) return;
  bulkBusy.value = true;
  try {
    const res = await $fetch<{ count: number; skipped: number }>('/api/bounties/bulk', {
      method: 'POST',
      body: { action, ids: selected.value },
    });
    notifications.success(
      t(`bonus.bounties.bulk.done.${action}`, { count: res.count }),
      res.skipped ? t('bonus.bounties.bulk.skipped', { count: res.skipped }) : undefined
    );
    selected.value = [];
    await refresh();
    void refreshBarBalance();
  } catch (err) {
    notifications.error(t('bonus.bounties.bulk.failed'), (err as { data?: { message?: string } }).data?.message);
  } finally {
    bulkBusy.value = false;
  }
}

const minPoints = computed(() => me.value?.rules.bountyMinPoints ?? 100);

const flatCategories = computed(() => {
  const out: { id: string; name: string }[] = [];
  const walk = (nodes: CategoryNode[], prefix: string) => {
    for (const n of nodes) {
      out.push({ id: n.id, name: prefix + n.name });
      if (n.subcategories) walk(n.subcategories, `${prefix}${n.name} › `);
    }
  };
  walk(categories.value ?? [], '');
  return out;
});

const showForm = ref(false);
const submitting = ref(false);
const formError = ref<string | null>(null);
const form = reactive({ title: '', description: '', imdbId: '', categoryId: '', points: 100 });

watch(minPoints, (min) => {
  if (form.points < min) form.points = min;
}, { immediate: true });

async function create() {
  submitting.value = true;
  formError.value = null;
  try {
    const res = await $fetch<{ id: string }>('/api/bounties', {
      method: 'POST',
      body: {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        imdbId: form.imdbId.trim() || undefined,
        categoryId: form.categoryId || null,
        points: form.points,
      },
    });
    void refreshBarBalance();
    await navigateTo(`/bounties/${res.id}`);
  } catch (err) {
    formError.value = (err as { data?: { message?: string } }).data?.message ?? 'Error';
    await refresh();
  } finally {
    submitting.value = false;
  }
}
</script>
