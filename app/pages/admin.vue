<template>
  <div class="admin-page">
    <div v-if="current && current.to !== '/admin'" class="admin-heading">
      <h1>{{ t(current.label) }}</h1>
      <p class="text-text-secondary mt-1">{{ t(current.description) }}</p>
    </div>
    <nav v-if="tabs.length && current" class="section-nav" :aria-label="t(current.label)">
      <NuxtLink v-for="tab in tabs" :key="tab.id" :to="{ path: current.to, query: { section: tab.id } }"
        :aria-current="selected === tab.id ? 'page' : undefined" :class="{ selected: selected === tab.id }">
        <Icon :name="tab.icon" />{{ t(tab.label) }}
      </NuxtLink>
    </nav>
    <NuxtPage />
  </div>
</template>

<script setup lang="ts">
definePageMeta({ middleware: 'admin' });
const { t } = useI18n();
const { current, tabs, selected } = useAdminNavigation();
useHead({ title: () => current.value ? t(current.value.label) + ' · ' + t('admin.layout.title') : t('admin.layout.title') });
</script>

<style>
/* Keep the member site and the full-screen studio on their own theme. */
[data-design].admin-shell {
  --bg:240 245 247; --surface:255 255 255; --raised:242 247 249; --hover:228 240 242;
  --line:211 224 229; --line-strong:168 194 204; --ink:18 40 51; --ink-2:67 93 105; --ink-3:85 111 123;
  --free:0 115 109; --site-tone:#00736d; --tint:#56dec7; --room-radius:12px; --control-radius:8px;
  --display:'Space Grotesk',sans-serif; --font-sans:'IBM Plex Sans',sans-serif;
  background-image:none; font-family:var(--font-sans);
}
:root[data-theme=dark] .admin-shell {
  --bg:11 20 29; --surface:19 33 44; --raised:26 43 56; --hover:31 53 66;
  --line:38 58 72; --line-strong:56 82 96; --ink:234 243 249; --ink-2:173 194 207; --ink-3:137 163 179;
  --free:74 215 190; --site-tone:#62e1c9; --seed:84 212 153; --danger:255 129 135;
}
@media(prefers-color-scheme:dark) {
  :root:not([data-theme=light]) .admin-shell {
  --bg:11 20 29; --surface:19 33 44; --raised:26 43 56; --hover:31 53 66;
  --line:38 58 72; --line-strong:56 82 96; --ink:234 243 249; --ink-2:173 194 207; --ink-3:137 163 179;
  --free:74 215 190; --site-tone:#62e1c9; --seed:84 212 153; --danger:255 129 135;
  }
}
.admin-shell #app-sidebar.admin-sidebar {
  background:light-dark(#f7fbfc,#101f29); border-color:rgb(var(--line));
}
.admin-shell .admin-bar .compact-search { background:rgb(var(--bg)) }
.admin-shell .admin-bar { border-bottom-color:rgb(var(--line)) }
.admin-shell .admin-bar .compact-search kbd { color:rgb(var(--ink-2)) }
.admin-page .btn-primary { background:var(--tint); color:#062724; border-color:transparent }
.admin-page input { accent-color:var(--site-tone) }

.admin-page {
  --inset:clamp(16px,1.8vw,26px);
  --control-radius:9px;
  --tone:rgb(var(--free));
  --wash:rgb(var(--free)/.11);
  --teal:light-dark(#00877f,#4dd4be);
  --purple:light-dark(#4266c9,#8daaff);
  --blue:light-dark(#2971c4,#7ab7ff);
  --gold:light-dark(#ae6504,#f6bb6f);
}
.admin-page h1 { font-size:clamp(26px,2.3vw,34px); font-weight:700; line-height:1.2; text-wrap:balance }
.admin-heading { margin-bottom:22px }
.admin-page :is(.card,.card-header,.card-body) { min-width:0 }
.admin-page .card { background-image:none }
.admin-page .card-header { padding:16px var(--inset); flex-wrap:wrap; border-radius:var(--room-radius) var(--room-radius) 0 0 }
.admin-page .card-header > div { min-width:0; flex-wrap:wrap; row-gap:10px }
.admin-page .card-header > .justify-between { flex:1 1 100%; gap:10px }
.admin-page .card-header h3,.admin-page .panel-title {
  color:rgb(var(--ink)); font:600 17px/1.35 var(--display); letter-spacing:-.025em;
}
.admin-page .card-header :where(div,h3) > .iconify { color:var(--purple); font-size:20px; flex:none }
.admin-page .card-body { padding:var(--inset) }
.admin-page .input { min-width:0; padding:10px 12px; font-size:14px; border-radius:9px }
.admin-page .btn { min-height:36px; font-weight:500; line-height:1.35; font-size:13px }
.admin-page .btn:focus-visible,.admin-page button:focus-visible { outline:2px solid rgb(var(--free)); outline-offset:3px }
.admin-page :where(.card-body) p.text-xs.text-text-muted { font-size:13px; line-height:1.55; color:rgb(var(--ink-2)) }
.section-nav { display:flex; flex-wrap:wrap; gap:4px; padding-bottom:12px; margin-bottom:20px; border-bottom:1px solid rgb(var(--line)) }
.section-nav a { display:flex; align-items:center; gap:8px; padding:9px 13px; color:rgb(var(--ink-2)); font-weight:500; border-radius:9px; line-height:1.4 }
.section-nav .iconify { flex:none; font-size:17px }
.section-nav a:hover { background:rgb(var(--hover)); color:rgb(var(--ink)) }
.section-nav a.selected { color:var(--site-tone); background:var(--wash) }
@media(max-width:640px) {
  .section-nav a { padding:9px; font-size:13px; gap:6px }
  .admin-page .card-header { gap:8px }
}
</style>
