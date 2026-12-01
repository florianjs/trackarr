<template>
  <div class="card">
    <div class="card-header">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-2">
          <Icon name="ph:list-magnifying-glass" class="text-text-muted" />
          <h3 class="text-sm font-medium text-text-primary">
            {{ t('safeguards.admin.audit.title') }}
          </h3>
        </div>
        <form class="flex items-center gap-2" @submit.prevent="applyFilter">
          <input
            v-model="actionInput"
            type="text"
            maxlength="80"
            spellcheck="false"
            autocomplete="off"
            :aria-label="t('safeguards.admin.audit.filter')"
            :placeholder="t('safeguards.admin.audit.filterPlaceholder')"
            class="w-56 max-w-full bg-bg-tertiary border border-border rounded px-2 py-1 text-xs font-mono text-text-primary"
          />
          <button type="submit" class="btn btn-secondary !px-3 !py-1 text-xs" :disabled="pending">
            {{ t('safeguards.admin.audit.filter') }}
          </button>
        </form>
      </div>
      <p class="text-xs text-text-muted mt-1">
        {{ t('safeguards.admin.audit.hint') }}
      </p>
    </div>
    <div class="card-body">
      <div v-if="actor" class="flex items-center gap-3 flex-wrap text-xs text-text-muted mb-3">
        <span>{{ t('safeguards.admin.audit.byActor', { name: actor.name }) }}</span>
        <button
          type="button"
          class="underline underline-offset-2 hover:text-text-primary"
          @click="actor = null"
        >
          {{ t('safeguards.admin.audit.allStaff') }}
        </button>
      </div>

      <div v-if="entries.length > 0" class="space-y-2 max-h-[32rem] overflow-y-auto">
        <div
          v-for="entry in entries"
          :key="entry.id"
          class="p-3 rounded border border-border bg-bg-tertiary/50"
        >
          <div class="flex items-center gap-2 mb-1 flex-wrap">
            <span class="px-2 py-0.5 text-xs font-mono rounded bg-text-muted/20 text-text-muted">
              {{ entry.action }}
            </span>
            <button
              v-if="entry.actorId"
              type="button"
              class="text-sm font-medium text-text-primary hover:underline underline-offset-2"
              @click="actor = { id: entry.actorId, name: actorName(entry) }"
            >
              {{ actorName(entry) }}
            </button>
            <span v-else class="text-sm font-medium text-text-muted">
              {{ actorName(entry) }}
            </span>
            <span v-if="roleLabel(entry)" class="text-xs text-text-muted">
              {{ roleLabel(entry) }}
            </span>
          </div>
          <p class="text-xs text-text-muted mb-1 break-words">
            {{ entry.summary }}
          </p>
          <div class="flex items-center gap-4 text-xs text-text-muted flex-wrap">
            <time :datetime="entry.createdAt">{{ formatDate(entry.createdAt) }}</time>
            <span v-if="entry.targetType" class="font-mono truncate max-w-full" :title="entry.targetId ?? undefined">
              {{ entry.targetType }}<template v-if="entry.targetId">:{{ shortId(entry.targetId) }}</template>
            </span>
          </div>
        </div>
      </div>
      <div v-else-if="error" class="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span class="text-error">{{ t('safeguards.error') }}</span>
        <button type="button" class="btn text-xs" :disabled="pending" @click="() => refresh()">
          {{ t('safeguards.retry') }}
        </button>
      </div>
      <p v-else class="text-xs text-text-muted text-center py-4">
        {{ filtered ? t('safeguards.admin.audit.emptyFiltered') : t('safeguards.admin.audit.empty') }}
      </p>

      <div v-if="hasMore" class="pt-3 text-center">
        <button type="button" class="btn text-xs" :disabled="loadingMore" @click="loadMore">
          {{ t('safeguards.admin.audit.more') }}
        </button>
      </div>
      <p v-if="moreFailed" class="text-xs text-error text-center pt-2">
        {{ t('safeguards.error') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
interface AuditEntry {
  id: string;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
}

interface AuditPage {
  entries: AuditEntry[];
  hasMore: boolean;
}

const PAGE_SIZE = 50;

const { t, te, locale } = useI18n();

// Filters: a prefix of the action code, and one staff member (click a name)
const actionInput = ref('');
const action = ref('');
const actor = ref<{ id: string; name: string } | null>(null);
const filtered = computed(() => Boolean(action.value || actor.value));

const query = computed(() => ({
  limit: PAGE_SIZE,
  ...(action.value && { action: action.value }),
  ...(actor.value && { actor: actor.value.id }),
}));

// First page with the page itself, refetched when a filter changes
const { data: firstPage, error, pending, refresh } = await useFetch<AuditPage>(
  '/api/admin/security/audit',
  { query }
);

// Pages loaded with "load more", dropped when the first page changes
const more = ref<AuditEntry[]>([]);
const moreHasMore = ref<boolean | null>(null);
const loadingMore = ref(false);
const moreFailed = ref(false);
watch(firstPage, () => {
  more.value = [];
  moreHasMore.value = null;
  moreFailed.value = false;
});

const entries = computed(() => {
  // Actions recorded meanwhile shift the offsets: never show a row twice
  const seen = new Set<string>();
  return [...(firstPage.value?.entries ?? []), ...more.value].filter(
    (entry) => !seen.has(entry.id) && seen.add(entry.id)
  );
});
const hasMore = computed(() => moreHasMore.value ?? firstPage.value?.hasMore ?? false);

function applyFilter() {
  action.value = actionInput.value.trim().toLowerCase();
}

async function loadMore() {
  loadingMore.value = true;
  moreFailed.value = false;
  try {
    const page = await $fetch<AuditPage>('/api/admin/security/audit', {
      query: { ...query.value, offset: (firstPage.value?.entries.length ?? 0) + more.value.length },
    });
    more.value = [...more.value, ...page.entries];
    moreHasMore.value = page.hasMore;
  } catch {
    moreFailed.value = true;
  } finally {
    loadingMore.value = false;
  }
}

function actorName(entry: AuditEntry) {
  if (entry.actorName) return entry.actorName;
  // No actor id: nobody was signed in (panic restore), or the account is gone
  return entry.actorRole === 'anonymous'
    ? t('safeguards.admin.audit.noSession')
    : t('safeguards.admin.audit.removedAccount');
}

function roleLabel(entry: AuditEntry) {
  const key = `safeguards.admin.audit.roles.${entry.actorRole}`;
  return te(key) ? t(key) : '';
}

function shortId(id: string) {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString(locale.value, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>
