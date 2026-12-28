<script setup lang="ts">
const { t } = useI18n();
const config = useRuntimeConfig();

const address = ref('');
const revealed = ref(false);
const copied = ref(false);
const loadFailed = ref(false);
const copyFailed = ref(false);
let copyTimer: ReturnType<typeof setTimeout>;
let active = true;

async function loadAddress() {
  loadFailed.value = false;
  try {
    const { passkey } = await $fetch<{ passkey: string }>('/api/auth/passkey');
    const url = new URL(config.public.trackerHttpUrl);
    url.searchParams.set('passkey', passkey);
    address.value = url.toString();
  } catch {
    loadFailed.value = true;
  }
}

async function copyAddress() {
  copyFailed.value = false;
  try {
    await navigator.clipboard.writeText(address.value);
    if (!active) return;
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied.value = false), 2000);
  } catch {
    revealed.value = true;
    copyFailed.value = true;
  }
}

// Fetch only after hydration so the passkey is kept out of the page payload.
onMounted(loadAddress);
onUnmounted(() => {
  active = false;
  clearTimeout(copyTimer);
});
</script>

<template>
  <div class="grid min-w-0 justify-items-start gap-2">
    <button v-if="loadFailed" type="button" class="btn btn-secondary" @click="loadAddress">
      {{ t('torrents.list.retry') }}
    </button>
    <div v-else class="address w-full">
      <input :value="address" readonly dir="ltr" :type="revealed ? 'text' : 'password'" autocomplete="off"
        :aria-label="t('upload.announceUrl')" @focus="($event.target as HTMLInputElement).select()" />
      <button type="button" :aria-label="t('upload.reveal')" :aria-pressed="revealed" :disabled="!address" @click="revealed = !revealed">
        <Icon :name="revealed ? 'ph:eye-slash' : 'ph:eye'" />
      </button>
      <button type="button" :disabled="!address" :title="t('upload.copyAnnounce')" @click="copyAddress">
        <Icon :name="copied ? 'ph:check-bold' : 'ph:copy'" />
        <span aria-live="polite">{{ t(copied ? 'common.copied' : 'common.copy') }}</span>
      </button>
    </div>
    <p class="text-xs text-text-secondary">{{ t('upload.announceHint') }}</p>
    <p v-if="copyFailed" role="alert" class="text-xs text-danger">{{ t('upload.copyFailed') }}</p>
  </div>
</template>

<style scoped>
.address,.address button { display:flex; align-items:center }
.address { border:1px solid rgb(var(--line)); padding:3px; border-radius:9px; background:rgb(var(--bg)/.6); gap:2px }
.address input { width:0; flex:1; font-size:13px; padding-inline:9px; background:transparent; color:rgb(var(--ink-2)) }
.address button { padding:8px; border-radius:6px; gap:6px; font-size:13px }
.address button:last-child { color:var(--site-tone,rgb(var(--ink))) }
.address button:not(:disabled):hover { background:rgb(var(--ink)/.08) }
.address button:disabled { opacity:.5 }
.address .iconify { font-size:17px }
</style>
