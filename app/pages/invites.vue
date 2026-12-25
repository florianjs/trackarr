<template>
  <div>
    <MemberHeading class="mb-6" icon="ph:envelope-open-duotone" :title="t('invites.title')" :subtitle="t('invites.subtitle')">
      <div class="flex flex-wrap items-center gap-4">
        <div class="text-end">
          <p
            class="text-xs font-bold text-text-muted"
          >
            {{ t('invites.remaining') }}
          </p>
          <p class="text-2xl font-semibold num text-text-primary">
            {{ inviteData?.remaining || 0 }}
          </p>
        </div>
        <button
          @click="generateInvite"
          :disabled="!inviteData?.remaining || isGenerating"
          class="btn btn-primary"
        >
          <Icon
            v-if="isGenerating"
            name="ph:circle-notch"
            class="animate-spin me-2"
          />
          <Icon v-else name="ph:plus-bold" class="me-2" />
          {{ t('invites.generate') }}
        </button>
      </div>
    </MemberHeading>

    <div class="card">
      <div class="card-header">
        <div class="flex items-center gap-2">
          <Icon name="ph:envelope-simple-bold" class="text-text-muted" />
          <h3
            class="text-sm font-medium text-text-primary"
          >
            {{ t('invites.yourInvites') }}
          </h3>
        </div>
      </div>
      <div class="card-body">
        <div
          v-if="inviteData?.invites && inviteData.invites.length > 0"
          class="space-y-3"
        >
          <div
            v-for="invite in inviteData.invites"
            :key="invite.id"
            class="flex flex-wrap gap-3 items-center justify-between member-row rounded-xl border border-border bg-bg-tertiary/50"
          >
            <div>
              <div class="flex flex-wrap items-center gap-3 mb-2">
                <button type="button"
                  class="px-3 py-1.5 text-sm font-mono bg-bg-primary rounded border border-border break-all cursor-pointer"
                  @click="copyCode(invite.code)"
                  :title="t('invites.clickToCopy')"
                >
                  {{ invite.code }}
                </button>
                <span
                  class="px-2 py-0.5 text-xs font-bold rounded"
                  :class="getStatusClass(invite)"
                >
                  {{ getStatusLabel(invite) }}
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-4 text-xs text-text-muted">
                <span> {{ t('invites.createdAt', { date: formatDate(invite.createdAt) }) }} </span>
                <span v-if="invite.usedByUser">
                  {{ t('invites.usedBy') }}
                  <span class="font-mono">{{
                    invite.usedByUser.username
                  }}</span>
                </span>
                <span
                  v-else-if="invite.expiresAt"
                  :class="isExpired(invite.expiresAt) ? 'text-error' : ''"
                >
                  {{ t('invites.expiresAt', { date: formatDate(invite.expiresAt) }) }}
                </span>
              </div>
            </div>
            <button
              v-if="!invite.usedBy && !isExpired(invite.expiresAt)"
              @click="copyCode(invite.code)"
              class="btn btn-secondary !px-3 !py-2 text-xs"
            >
              <Icon name="ph:copy-bold" class="me-1" />
              {{ t('common.copy') }}
            </button>
          </div>
        </div>
        <div
          v-else
          class="text-center py-12 border border-dashed border-border rounded bg-bg-primary/30"
        >
          <Icon
            name="ph:envelope-simple-bold"
            class="w-12 h-12 text-text-muted/30 mx-auto mb-4"
          />
          <p
            class="text-xs font-bold text-text-muted mb-2"
          >
            {{ t('invites.empty') }}
          </p>
          <p class="text-xs text-text-muted">
            {{ t('invites.emptyHint') }}
          </p>
        </div>
        <ListPagination v-model:page="page" :pages="inviteData?.pagination.pages ?? 0" anchor="main" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';

interface Invite {
  id: string;
  code: string;
  usedBy?: string;
  createdAt: string;
  usedAt?: string;
  expiresAt?: string;
  usedByUser?: { id: string; username: string };
}

interface InviteResponse {
  pagination: { pages: number };
  invites: Invite[];
  remaining: number;
}

const { t, locale } = useI18n();
useHead({ title: () => t('invites.title') });
const notifications = useNotificationStore();
const isGenerating = ref(false);

const { page, clampPage } = useListPage();
const { data: inviteData, refresh } =
  await useFetch<InviteResponse>('/api/invites', { query: { page } });
clampPage(() => inviteData.value?.pagination.pages);

function getStatusClass(invite: Invite) {
  if (invite.usedBy) return 'bg-success/20 text-success';
  if (invite.expiresAt && isExpired(invite.expiresAt))
    return 'bg-error/20 text-error';
  return 'bg-warning/20 text-warning';
}

function getStatusLabel(invite: Invite) {
  if (invite.usedBy) return t('invites.status.used');
  if (invite.expiresAt && isExpired(invite.expiresAt)) return t('invites.status.expired');
  return t('common.active');
}

function isExpired(date?: string) {
  if (!date) return false;
  return new Date(date) < new Date();
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString(locale.value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function generateInvite() {
  if (isGenerating.value) return;
  isGenerating.value = true;
  try {
    await $fetch('/api/invites', { method: 'POST' });
    if (page.value === 1) await refresh();
    else page.value = 1;
    notifications.success(t('invites.toast.generated'));
  } catch (error: any) {
    notifications.error(error.data?.message || t('invites.toast.generateFailed'));
  } finally {
    isGenerating.value = false;
  }
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    notifications.success(t('invites.toast.copied'));
  } catch {
    notifications.error(t('invites.toast.copyFailed'));
  }
}
</script>
