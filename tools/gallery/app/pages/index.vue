<template>
  <main class="gallery">
    <aside>
      <h1>Plugin gallery</h1>
      <p>Real components, made-up data. Nothing leaves this tab.</p>
      <nav v-for="(states, plugin) in EXAMPLES" :key="plugin" :aria-label="plugin">
        <h2>{{ plugin }}</h2>
        <button v-for="name in Object.keys(states)" :key="name" type="button"
          :aria-pressed="chosen.plugin === plugin && chosen.state === name"
          @click="show({ plugin, state: name })">{{ name }}</button>
      </nav>
      <p>Telegram and artwork show nothing to members: they have no example.</p>
    </aside>
    <section>
      <div class="bar">
        <label>Language
          <select :value="chosen.lang" @change="show({ lang: ($event.target as HTMLSelectElement).value })">
            <option v-for="lang in locales" :key="lang.code" :value="lang.code">{{ lang.name }}</option>
          </select>
        </label>
        <label>Theme
          <select :value="chosen.theme" @change="show({ theme: ($event.target as HTMLSelectElement).value })">
            <option>light</option><option>dark</option>
          </select>
        </label>
        <button type="button" :aria-pressed="phone" @click="phone = !phone">Phone</button>
        <button type="button" @click="round++">Start again</button>
        <a :href="stage" target="_blank">Open alone</a>
      </div>
      <iframe :key="stage + round" :src="stage" :class="{ phone }" title="Example" />
    </section>
  </main>
</template>

<script setup lang="ts">
import { EXAMPLES, stageOptions, stagePath } from '../utils/examples';

const { locales } = useI18n();
const chosen = ref(stageOptions(window.location.search));
const phone = ref(false);
const round = ref(0);
const query = computed(() => '?' + new URLSearchParams({ ...chosen.value }));
const stage = computed(() => stagePath(chosen.value.plugin, chosen.value.state) + query.value);
function show(change: Partial<typeof chosen.value>) {
  chosen.value = { ...chosen.value, ...change };
  window.history.replaceState(window.history.state, '', query.value);
}
</script>

<style scoped>
.gallery { display:grid; grid-template-columns:230px minmax(0,1fr); height:100vh; font-size:14px }
aside { overflow:auto; padding:18px; border-inline-end:1px solid rgb(var(--line)) }
h1 { font-size:18px; font-weight:600 }
h2 { margin:16px 0 4px; font-weight:600 }
aside p { margin-top:8px; font-size:12px; color:rgb(var(--ink-2)) }
nav button { display:block; width:100%; padding:4px 8px; border-radius:6px; text-align:start }
button[aria-pressed='true'] { background:rgb(var(--ink)/.1); font-weight:600 }
section { display:flex; flex-direction:column; min-width:0 }
.bar { display:flex; flex-wrap:wrap; align-items:center; gap:14px; padding:12px 18px; border-bottom:1px solid rgb(var(--line)) }
select { margin-inline-start:6px; padding:3px 6px; background:transparent; border:1px solid rgb(var(--line)); border-radius:6px }
.bar button,.bar a { padding:4px 10px; border:1px solid rgb(var(--line)); border-radius:6px }
iframe { flex:1; width:100%; border:0 }
.phone { width:390px; margin-inline:auto; border-inline:1px solid rgb(var(--line)) }
</style>
