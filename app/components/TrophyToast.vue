<template>
  <div class="celebration" role="status" aria-live="polite" aria-atomic="true">
    <Transition name="award" mode="out-in">
      <div v-if="item" :key="item.id" class="prize" :style="{ '--gem': frameColor(item.icon) }">
        <div class="medal">
          <img width="66" height="66" :src="trophyArt(item.icon, item.image)" alt="" />
          <Icon v-for="i in 3" :key="i" name="ph:sparkle-fill" aria-hidden="true" />
        </div>
        <div>
          <small>{{ t('rewards.unlocked') }}</small>
          <strong>{{ trophyName(item) }}</strong>
          <p v-if="item.secret">{{ condition(item) }}</p>
        </div>
        <button :aria-label="t('common.close')" @click="dismiss"><Icon name="ph:x-bold" /></button>
      </div>
    </Transition>
  </div>
</template>
<script setup lang="ts">
import { frameColor, trophyArt } from '~~/shared/utils/trophies';
const { t } = useI18n();
const trophyName = useTrophyName();
const { awards, celebrate, condition } = useTrophyToast();
const { user } = useUserSession();
const memberId = user.value?.id;
const item = computed(() => awards.value[0]);
function dismiss() { awards.value.shift(); }
watch(item, (value, _, cleanup) => {
  if (!value) return;
  const timer = setTimeout(dismiss, 7000);
  cleanup(() => clearTimeout(timer));
}, { immediate: true });
// Only check after actions that can change a secret's progress. The trophies
// page also checks for server-side changes (e.g. a moderator approving an upload).
let pending: ReturnType<typeof setTimeout>;
function checkSecrets() {
  clearTimeout(pending);
  pending = setTimeout(async () => {
    const found = await $fetch('/api/trophies/discover', { method:'POST' }).catch(() => []);
    if (!found.length || user.value?.id !== memberId) return;
    celebrate(...found);
    await refreshNuxtData('member-profile:'+memberId+':'+memberId);
  }, 300);
}
onMounted(() => window.addEventListener('trophy-progress', checkSecrets));
onUnmounted(() => {
  window.removeEventListener('trophy-progress', checkSecrets);
  clearTimeout(pending);
  awards.value = [];
});
</script>
<style scoped>
.celebration { position:fixed; right:16px; bottom:calc(18px + env(safe-area-inset-bottom)); width:min(390px,100vw - 32px); z-index:100 }
.prize { position:relative; isolation:isolate; display:grid; grid-template-columns:66px 1fr auto; align-items:center; gap:16px; padding:18px 10px 18px 18px; border-radius:18px; border:1px solid transparent; overflow:hidden; overflow-wrap:anywhere; color:#fffaf0;
  background:radial-gradient(circle at 13% 60%,color-mix(in srgb,var(--gem) 24%,#181523),#181523 55%) padding-box,linear-gradient(115deg,#ab712b,#fff8c6 23%,#ae75395e 62%,var(--gem)) border-box;
  box-shadow:0 12px 40px #0007,0 0 24px #ffc56524 }
.medal { position:relative; filter:drop-shadow(0 0 9px color-mix(in srgb,var(--gem) 45%,transparent)) }
.medal img { border-radius:50% }
.medal .iconify { position:absolute; color:#ffefb9; top:-5px; right:0 }
.medal .iconify:nth-child(3) { top:70%; left:-4px; font-size:12px; animation-delay:.4s }
.medal .iconify:nth-child(4) { top:90%; right:14%; font-size:9px; animation-delay:.8s }
small { color:#ffda8b; font-size:11px; font-weight:700; letter-spacing:.12em; text-transform:uppercase }
strong { display:block; font-size:19px; line-height:1.25 }
p { font-size:13px; margin-top:5px; color:#e4dfea }
button { align-self:start; width:30px; height:30px; color:#fff9 }
button:hover { color:white }
@media(prefers-reduced-motion:no-preference) {
  .award-enter-active { transition:transform .46s cubic-bezier(.19,1.4,.4,1), opacity .3s }
  .award-leave-active { transition:all .22s ease-in }
  .award-enter-from,.award-leave-to { opacity:0; transform:translateY(25px) scale(.93) }
  .medal .iconify { animation:twinkle 1.65s ease-in-out infinite alternate }
  .medal img { animation:rise .75s cubic-bezier(.19,1.4,.4,1) }
  .prize::after { content:''; pointer-events:none; position:absolute; inset:0; background:linear-gradient(110deg,transparent 34%,#ffeda72e,transparent 62%); animation:glint 1.3s .25s both }
}
@keyframes rise { from { transform:rotate(-35deg) scale(.25) } }
@keyframes twinkle { to { opacity:.25; transform:scale(.6) rotate(65deg) } }
@keyframes glint { from { transform:translateX(-100%) } to { transform:translateX(100%) } }
</style>
