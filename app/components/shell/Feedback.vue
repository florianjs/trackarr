<template>
  <dialog ref="dialog" class="decision" aria-labelledby="decision-title" @cancel.prevent="answer(null)" @close="onClose" @click.self="answer(null)">
    <form v-if="question" @submit.prevent="answer(reason.trim())">
      <img v-if="question.purchase?.art" class="rounded-full" width="82" height="82" :src="question.purchase.art" alt="" />
      <span v-else class="symbol"><Icon :name="question.purchase ? 'ph:coins-duotone' : 'ph:question-duotone'" /></span>
      <h2 id="decision-title">{{ question.message }}</h2>
      <div v-if="question.purchase" class="summary">
        <span>{{ t('bonus.shop.balance') }}</span>
        <span class="num">{{ bonusAmount(question.purchase.balance) }}
          <Icon name="ph:arrow-right" class="rtl:rotate-180" />
          <strong>{{ bonusAmount(question.purchase.balance - question.purchase.price) }}</strong>
        </span>
      </div>
      <textarea v-if="question.reason" ref="entry" v-model="reason" class="input w-full" :aria-label="t('common.reason')" rows="3" maxlength="500" />
      <div class="flex flex-wrap justify-end gap-3">
        <button ref="cancel" type="button" class="btn btn-secondary" @click="answer(null)">{{ t('common.cancel') }}</button>
        <button type="submit" class="btn btn-primary">{{ t(question.purchase ? 'bonus.shop.buy' : question.reason ? 'common.reject' : 'common.confirm') }}</button>
      </div>
    </form>
  </dialog>
  <div class="toasts">
    <div v-for="note in notices.notifications.slice(-3)" :key="note.id" :class="['toast', note.type]" :role="note.type === 'error' ? 'alert' : 'status'">
      <Icon :name="note.type === 'success' ? 'ph:check-circle-fill' : 'ph:info-fill'" />
      <div class="flex-1 min-w-0"><strong>{{ note.title }}</strong><p v-if="note.message">{{ note.message }}</p></div>
      <button :aria-label="t('common.close')" @click="notices.remove(note.id)"><Icon name="ph:x" /></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useNotificationStore } from '~/stores/notifications';
const { bonusAmount } = useBonusUnit();
const { t } = useI18n();
const notices = useNotificationStore();
const actions = useActionDialog();
const question = computed(() => actions.question);
const reason = ref('');
const dialog = ref<HTMLDialogElement>();
const entry = ref<HTMLTextAreaElement>();
const cancel = ref<HTMLButtonElement>();
const route = useRoute();
function answer(value: string | null) {
  dialog.value?.close();
  actions.finish(value);
}
function onClose() {
  if (!dialog.value?.open) actions.finish(null);
}
watch(question, value => {
  if (!value) return;
  reason.value = '';
  dialog.value?.showModal();
  (entry.value ?? cancel.value)?.focus();
}, { flush: 'post' });
watch(() => route.fullPath, () => answer(null));
onBeforeUnmount(() => answer(null));
</script>

<style scoped>
.decision { margin:auto; padding:0; color:rgb(var(--ink)); background:rgb(var(--surface)); width:min(430px,calc(100vw - 32px)); max-height:90dvh; border:1px solid rgb(var(--line)); border-radius:18px; box-shadow:0 25px 100px #0006 }
.decision::backdrop { background:#090810a6; backdrop-filter:blur(6px) }
.decision form { display:grid; gap:20px; padding:26px; background:radial-gradient(ellipse at 50% 0%,color-mix(in srgb,var(--site-tone,#aea0ff) 16%,transparent),transparent 72%) }
.decision h2 { font:600 19px/1.35 var(--display,var(--font-heading)); text-align:center; white-space:pre-line; overflow-wrap:anywhere; min-width:0 }
.decision img,.symbol { margin:auto }
.symbol { display:flex; font-size:42px; color:var(--site-tone,currentColor) }
.summary,.summary .num,.toast { display:flex; align-items:center; gap:10px }
.summary { justify-content:space-between; flex-wrap:wrap; padding:12px; border-radius:10px; background:rgb(var(--ink)/.06); font-size:14px }
.toasts { position:fixed; z-index:200; inset-block-start:68px; inset-inline-end:16px; width:min(360px,calc(100vw - 32px)); display:grid; gap:8px; pointer-events:none }
.toast { pointer-events:auto; background:rgb(var(--surface)); box-shadow:0 10px 38px #0003; padding:14px; border:1px solid rgb(var(--line)); border-radius:14px; font-size:14px; overflow-wrap:anywhere }
.toast > .iconify { font-size:22px; color:var(--site-tone,currentColor) }
.toast.error > .iconify { color:#ef6464 }
.toast.success > .iconify { color:#62b989 }
.toast button { display:grid; place-items:center; width:30px; height:30px }
</style>
