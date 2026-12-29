<template>
  <span v-if="tokenRunning(expiresAt, now)" class="btn btn-secondary !cursor-default text-success" role="status">
    <Icon name="ph:ticket-fill" aria-hidden="true" />{{ t('tokens.active', { date: formatDate(expiresAt!) }) }}
  </span>
  <button v-else-if="balance > 0" type="button" class="btn btn-secondary" :disabled="busy" @click="spend">
    <Icon :name="busy ? 'ph:circle-notch' : 'ph:ticket'" :class="{ 'animate-spin': busy }" aria-hidden="true" />{{ t('tokens.use', { n: balance }) }}
  </button>
</template>

<script setup lang="ts">
import { tokenRunning } from '~~/shared/utils/freeleechTokens';
import { useNotificationStore } from '~/stores/notifications';

const props = defineProps<{ hash: string; balance: number; expiresAt: number | null }>();
const emit = defineEmits<{ spent: [] }>();
const { t, locale } = useI18n();
const notices = useNotificationStore();
const busy = ref(false);

// The page can stay open past the end of the token
const now = ref(Date.now());
let clock: ReturnType<typeof setInterval> | undefined;
onMounted(() => { clock = setInterval(() => { now.value = Date.now(); }, 15_000); });
onBeforeUnmount(() => clearInterval(clock));

const formatDate = (value: number) =>
  new Date(value).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short' });

async function spend() {
  if (busy.value || !await requestConfirmation(t('tokens.confirm'))) return;
  busy.value = true;
  try {
    await $fetch<unknown, string>(`/api/torrents/${props.hash}/token`, { method: 'POST' });
    notices.success(t('tokens.used'));
  } catch (err) {
    notices.error(t('common.error'), (err as { data?: { message?: string } }).data?.message);
  } finally {
    // Also after a refusal: another tab may have spent it
    emit('spent');
    busy.value = false;
  }
}
</script>
