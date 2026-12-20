<template>
  <header class="member-heading">
    <div class="member-intro">
      <div class="member-emblem" aria-hidden="true"><Icon :name="icon" /></div>
      <div class="min-w-0">
        <slot name="before" />
        <h1>{{ title }}<slot name="title" /></h1>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
    </div>
    <div v-if="$slots.default" class="flex flex-wrap gap-2 items-center"><slot /></div>
  </header>
</template>

<script setup lang="ts">
defineProps<{ icon: string; title: string; subtitle?: string | null }>();
</script>

<style scoped>
.member-heading,.member-intro { display:flex; align-items:center; gap:clamp(14px,2vw,22px); min-width:0 }
.member-heading { position:relative; isolation:isolate; justify-content:space-between; flex-wrap:wrap; padding:clamp(18px,2vw,30px); border:1px solid rgb(var(--line)); border-radius:var(--room-radius,12px); background:linear-gradient(112deg,color-mix(in srgb,var(--tone) 10%,transparent),transparent 74%),rgb(var(--surface)/.65) }
.member-heading::before { content:""; position:absolute; inset:0; z-index:-1; pointer-events:none; background:radial-gradient(var(--tone) .9px,transparent 1px) center/14px 14px; opacity:.17; mask-image:linear-gradient(115deg,transparent 32%,black 64%,transparent 93%) }
.member-intro { flex:1 1 320px }
.member-emblem { width:clamp(46px,5vw,62px); aspect-ratio:1; display:grid; place-items:center; flex:none; transform:rotate(-6deg); background:linear-gradient(145deg,color-mix(in srgb,var(--tone) 22%,transparent),transparent); border:1px solid color-mix(in srgb,var(--tone) 34%,transparent); border-radius:var(--room-radius,12px); color:var(--tone); font-size:clamp(25px,2.4vw,34px) }
@media(prefers-reduced-motion:no-preference) {
 .member-emblem { transition:transform .28s ease }
 .member-heading:hover .member-emblem { transform:rotate(0) }
}
h1 { font:600 clamp(24px,2.25vw,35px)/1.16 var(--display,var(--font-heading)); letter-spacing:-.037em; overflow-wrap:anywhere }
p { font-size:14px; color:rgb(var(--ink-2)); margin-top:5px; overflow-wrap:anywhere }
</style>
