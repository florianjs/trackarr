<template>
  <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
    <span v-if="own || thanks.mine" role="status" class="inline-flex items-center gap-1.5 py-1 text-text-secondary">
      <Icon name="ph:heart-fill" class="text-danger" aria-hidden="true" />
      {{ t(own ? 'torrents.support.received' : 'torrents.support.thanked') }}
      <span class="num">{{ n(thanks.count) }}</span>
    </span>
    <button v-else type="button" class="btn btn-ghost !px-1" :disabled="thanking" @click="thank">
      <Icon name="ph:heart" aria-hidden="true" />{{ t('torrents.support.thank') }}
      <span class="num text-text-muted">{{ n(thanks.count) }}</span>
    </button>
    <button v-if="!own && balance != null" ref="toggle" type="button" class="btn btn-ghost !px-1"
      :aria-expanded="open" :disabled="sending" @click="toggleForm">
      <Icon name="ph:coins-duotone" class="text-leech" aria-hidden="true" />
      {{ t('torrents.support.donate', { unit: unitName || t('bonus.unit') }) }}
    </button>
    <form v-if="open && balance != null" class="basis-full space-y-2 py-1" @submit.prevent="donate" @keydown.esc="close">
      <label for="torrent-gift" class="block break-words">
        {{ t('torrents.support.amount', { user: uploader.username }) }}
      </label>
      <div class="flex flex-wrap items-center gap-2">
        <input id="torrent-gift" ref="field" v-model.number="points" type="number" inputmode="numeric"
          min="1" :max="Math.min(balance, MAX_DONATION)" step="1" required :disabled="sending || balance < 1"
          class="input num w-28" aria-describedby="gift-balance" />
        <button type="submit" class="btn btn-primary" :disabled="sending || !valid">
          {{ t('torrents.support.send') }}
        </button>
        <button type="button" class="btn btn-ghost" :disabled="sending" @click="close">{{ t('common.cancel') }}</button>
      </div>
      <p id="gift-balance" class="text-xs text-text-secondary">
        {{ t('bonus.shop.balance') }} · {{ bonusAmount(n(balance)) }}
      </p>
      <p v-if="balance < 1 || Number(points) > balance" class="text-xs text-danger" role="alert">{{ t('bonus.shop.notEnough') }}</p>
    </form>
  </div>
</template>

<script setup lang="ts">
import { MAX_DONATION } from '~~/shared/utils/torrentSupport';

const props = defineProps<{
  hash: string;
  uploader: { id: string; username: string };
  thanks: { count: number; mine: boolean };
}>();
const emit = defineEmits<{ thanked: [thanks: typeof props.thanks]; reload: [] }>();
const { t, n } = useI18n();
const { user } = useUserSession();
const { unitName, bonusAmount } = useBonusUnit();
const notices = useNotificationStore();
const own = computed(() => user.value?.id === props.uploader.id);
const { data: account } = useNuxtData<{ id: string; summary?: { points: number | null } }>('bar-balance');
const balance = computed(() => {
  const value = account.value?.summary?.points;
  return value != null && account.value?.id === user.value?.id ? Math.floor(value) : null;
});
const thanking = ref(false);
const sending = ref(false);
const open = ref(false);
const toggle = ref<HTMLButtonElement | null>(null);
const field = ref<HTMLInputElement | null>(null);
const points = ref<number | ''>('');
const valid = computed(() => typeof points.value === 'number' && Number.isInteger(points.value)
  && points.value > 0 && points.value <= Math.min(balance.value ?? 0, MAX_DONATION));

async function thank() {
  if (thanking.value || props.thanks.mine) return;
  thanking.value = true;
  try {
    const thanks = await $fetch<typeof props.thanks>(`/api/torrents/${props.hash}/thanks`, {
      method: 'POST', body: { uploaderId: props.uploader.id },
    });
    emit('thanked', thanks);
  } catch {
    notices.error(t('torrents.support.thanksFailed'));
    emit('reload');
  } finally {
    thanking.value = false;
  }
}

async function toggleForm() {
  if (open.value) return close();
  open.value = true;
  await nextTick();
  field.value?.focus();
}

async function close() {
  if (sending.value) return;
  open.value = false;
  points.value = '';
  // The toggle is disabled while sending: a disabled button cannot take focus
  await nextTick();
  toggle.value?.focus();
}

async function donate() {
  if (sending.value || !valid.value) return;
  sending.value = true;
  const amount = Number(points.value);
  try {
    await $fetch(`/api/torrents/${props.hash}/donate`, {
      method: 'POST', body: { points: amount, uploaderId: props.uploader.id },
    });
    notices.success(t('torrents.support.sent', { amount: bonusAmount(n(amount)), user: props.uploader.username }));
  } catch {
    notices.error(t('torrents.support.failed'));
    emit('reload');
  } finally {
    sending.value = false;
    void close();
    void refreshBarBalance();
  }
}
</script>
