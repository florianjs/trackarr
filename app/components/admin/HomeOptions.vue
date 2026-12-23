<template>
  <div class="editor member-page space-y-4">
    <AdminHomeSections v-if="!banner" v-model="home" />
    <section class="card">
      <div class="card-body space-y-4">
        <div class="flex flex-wrap gap-3 justify-between items-center">
          <h2 class="flex gap-2 items-center text-lg font-semibold">
            <Icon name="ph:sparkle-fill" />{{ t('appearance.home.featured') }}
          </h2>
          <div class="modes" role="group" :aria-label="t('appearance.home.hero')">
            <button v-for="mode in modes" :key="mode" type="button" :aria-pressed="home.source === mode"
              @click="home.source = mode">
              <Icon :name="mode === 'auto' ? 'ph:magic-wand' : 'ph:hand-pointing'" />{{ t('appearance.home.' + mode) }}
            </button>
          </div>
        </div>
        <template v-if="home.source === 'auto' && home.rule">
          <div class="rules">
            <label>{{ t('appearance.home.order') }}
              <select v-model="home.rule.sort" class="input">
                <option v-for="sort in ['latest','downloads','discussed']" :key="sort" :value="sort">{{ t('appearance.home.' + sort) }}</option>
              </select>
            </label>
            <label>{{ t('common.category') }}
              <select v-model="home.rule.category" class="input">
                <option value="">{{ t('appearance.home.allCategories') }}</option>
                <option v-for="cat in flattenCategories(categories ?? [])" :key="cat.id" :value="cat.id">{{ cat.path }}</option>
              </select>
            </label>
            <label>{{ t('appearance.home.count') }}
              <select v-model="home.rule.limit" class="input">
                <option v-for="n in 8" :key="n" :value="n">{{ n }}</option>
              </select>
            </label>
          </div>
          <p v-if="home.rule.sort !== 'latest'" class="text-xs text-text-secondary">{{ t('appearance.home.scope') }}</p>
        </template>
        <template v-else>
          <div class="flex gap-3 items-center">
            <button type="button" class="btn btn-secondary" :disabled="picks.length >= 8" :aria-expanded="searchOpen"
              @click="searchOpen = !searchOpen">
              <Icon :name="searchOpen ? 'ph:x' : 'ph:plus'" />{{ t(searchOpen ? 'common.close' : 'appearance.home.add') }}
            </button>
            <span class="text-xs text-text-secondary">{{ picks.length }} / 8</span>
          </div>
          <AdminHomeSearch v-if="searchOpen" :picks="picks" @choose="add" />
          <p v-if="standalone" class="text-sm text-text-secondary">{{ t('appearance.home.standalone') }}</p>
        </template>
        <div class="flex flex-wrap gap-x-6 gap-y-3">
          <label v-if="home.source === 'auto' && home.rule" class="check">
            <input v-model="home.rule.bannerOnly" type="checkbox" />{{ t('appearance.home.bannerOnly') }}
          </label>
          <label class="check"><input v-model="home.rotate" type="checkbox" />{{ t('appearance.home.rotate') }}</label>
        </div>
      </div>
      <div v-if="error" class="card-body" role="alert">
        {{ t('common.error') }} <button type="button" class="btn btn-secondary" @click="refresh()">{{ t('common.refresh') }}</button>
      </div>
      <div v-else :aria-busy="loading" :class="{ 'opacity-60': loading }">
        <div class="panorama">
          <img v-if="slide" :src="slide.backdrop || slide.image" alt="" />
          <div>
            <span class="flex gap-2 items-center text-xs font-medium">
              <Icon name="ph:sparkle-fill" />{{ t(standalone ? 'shell.nav.home' : 'appearance.home.featured') }}
            </span>
            <strong dir="auto">{{ slide?.name || t(loading ? 'common.loading' : 'appearance.home.empty') }}</strong>
            <small v-if="slide?.details.length">{{ slide.details.join('　·　') }}</small>
            <p v-if="slide?.description" dir="auto">{{ slide.description }}</p>
          </div>
        </div>
        <div class="card-body space-y-4">
          <div v-if="keys.length" class="strip">
            <button v-for="(key,i) in keys" :key="key" type="button" :aria-pressed="key === active"
              :title="byHash.get(key)?.name || t('common.unknown')" @click="focusHash = key">
              <img v-if="byHash.has(key)" :src="byHash.get(key)?.backdrop || byHash.get(key)?.image" alt="" />
              <b>{{ i + 1 }}</b><span>{{ byHash.get(key)?.name || t('common.unknown') }}</span>
            </button>
          </div>
          <div v-if="home.source === 'manual' && active" class="flex flex-wrap gap-2 items-center">
            <button v-for="step in [-1,1]" :key="step" class="btn btn-secondary" type="button"
              :disabled="index + step < 0 || index + step >= picks.length" @click="move(step)">
              <Icon class="rtl:-scale-x-100" :name="step < 0 ? 'ph:arrow-left' : 'ph:arrow-right'" />
              {{ t(step < 0 ? 'appearance.home.earlier' : 'appearance.home.later') }}
            </button>
            <button class="btn ms-auto" type="button" @click="remove"><Icon name="ph:minus-circle" />{{ t('common.remove') }}</button>
          </div>
          <fieldset v-if="film || standalone" :disabled="loading" class="space-y-3 min-w-0">
            <label v-if="standalone">{{ t('appearance.home.banner') }}
              <select v-model="home.bannerHash" class="input">
                <option :value="undefined">{{ t('appearance.images.homeBanner') }}</option>
                <option v-for="row in banners" :key="row.infoHash" :value="row.infoHash">{{ row.name }}</option>
              </select>
            </label>
            <div class="copy-fields">
              <label>{{ t('appearance.texts.locale') }}
                <select v-model="language" class="input">
                  <option value="">{{ t('appearance.home.defaultCopy') }}</option>
                  <option v-for="lang in locales" :key="lang.code" :value="lang.code">
                    {{ lang.name }}{{ savedCopy(lang.code) ? ' ✓' : '' }}
                  </option>
                </select>
              </label>
              <label>{{ t('appearance.home.title') }}
                <input v-model="title" maxlength="80" :disabled="full" :placeholder="baseTitle" class="input" />
              </label>
            </div>
            <p v-if="full" role="alert" class="text-sm">{{ t('appearance.home.copyLimit') }}</p>
            <label>
              <span class="flex justify-between gap-2">{{ t('appearance.home.customText') }}
                <span aria-hidden="true" class="font-mono text-xs">{{ text.length }} / 280</span>
              </span>
              <textarea v-model="text" maxlength="280" rows="3" class="input" :disabled="full" :placeholder="baseDescription" />
            </label>
            <div v-if="film || language" class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-xs text-text-secondary">{{ t(language ? 'appearance.home.localHint' : 'appearance.home.copyHint') }}</p>
              <button type="button" class="text-xs underline" :disabled="!title && !text" @click="title = ''; text = ''">{{ t('common.reset') }}</button>
            </div>
          </fieldset>
        </div>
      </div>
    </section>
    <details v-if="!banner" class="card">
      <summary class="cursor-pointer card-body font-medium">{{ t('appearance.home.header') }}</summary>
      <div class="card-body border-t border-border space-y-4">
        <label>{{ t('appearance.home.header') }}
          <select v-model="home.header" class="input">
            <option v-for="id in HOME_HEADERS" :key="id" :value="id">{{ t('appearance.home.' + id) }}</option>
          </select>
        </label>
        <label class="check"><input v-model="home.showPoster" type="checkbox" />{{ t('appearance.home.showPoster') }}</label>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { flattenCategories } from '~~/shared/utils/categoryTree';
import { HOME_HEADERS, type HomeSettings } from '~~/shared/utils/appearance';
import { previewLanguageKey, homeSlides, posterFilms, type HomePoster } from '~/utils/home';

/** Banner: only the options of the featured banner */
defineProps<{ banner?: boolean }>();
const modes = ['auto', 'manual'] as const;
const home = defineModel<HomeSettings>({ required: true });
const appearance = useAppearance();
const { t, locales } = useI18n();
const language = inject(previewLanguageKey, ref(''));
const focusHash = ref('');
const searchOpen = ref(false);
const { data: categories } = useFetch('/api/categories');
const { data: rows, status, error, refresh } = useHomeSelection(() => home.value);
const loading = computed(() => status.value === 'pending');
const picks = computed(() => home.value.picks ?? []);
const standalone = computed(() => home.value.source === 'manual' && !picks.value.length);
const { data: latest } = useFetch<HomePoster[]>('/api/posters/latest');
const banners = computed(() => {
  const list = [...(latest.value ?? []), ...(rows.value ?? [])].filter(row => row.banner);
  return [...new Map(list.map(row => [row.infoHash, row])).values()];
});
const films = computed(() => posterFilms(rows.value ?? []));
const byHash = computed(() => new Map(films.value.map(film => [film.href!.slice('/torrents/'.length), film])));
const keys = computed(() => home.value.source === 'manual' ? picks.value : [...byHash.value.keys()]);
const active = computed(() => keys.value.includes(focusHash.value) ? focusHash.value : keys.value[0]);
const index = computed(() => picks.value.indexOf(active.value ?? ''));
const film = computed(() => byHash.value.get(active.value ?? ''));
const slide = computed(() => {
  const slides = homeSlides(home.value, films.value, appearance.value.images.homeBanner, t('shell.nav.home'), language.value);
  return standalone.value ? slides[0] : slides.find(item => item.href === '/torrents/' + active.value);
});

function savedCopy(locale?: string) {
  return home.value.captions?.find(c => c.hash === active.value && c.locale === locale);
}
const baseTitle = computed(() => (language.value && (standalone.value ? home.value.title : savedCopy()?.title)) || film.value?.name);
const baseDescription = computed(() => (language.value && (standalone.value ? home.value.description : savedCopy()?.text)) || film.value?.description);
const announcement = computed(() => standalone.value && !language.value);
const full = computed(() => !announcement.value && (home.value.captions?.length ?? 0) >= 80 && !savedCopy(language.value || undefined));

function copyField(key: 'title' | 'text') {
  const fallback = key === 'title' ? 'title' : 'description';
  return computed({
    get: () => announcement.value ? home.value[fallback] : savedCopy(language.value || undefined)?.[key] ?? '',
    set(value: string) {
      if (announcement.value) {
        home.value[fallback] = value;
        return;
      }
      if (full.value || (!active.value && !standalone.value)) return;
      const locale = locales.value.find(lang => lang.code === language.value)?.code;
      const old = savedCopy(locale);
      const next = { hash: active.value, locale, title: '', text: '', ...old, [key]: value };
      home.value.captions = (home.value.captions ?? []).filter(c => c !== old);
      if (next.title || next.text) home.value.captions.push(next);
    },
  });
}
const title = copyField('title');
const text = copyField('text');
function add(hash: string) {
  if (picks.value.length >= 8 || picks.value.includes(hash)) return;
  home.value.picks = [...picks.value, hash];
  focusHash.value = hash;
  searchOpen.value = false;
}
function move(step: number) {
  const order = [...picks.value];
  focusHash.value = order[index.value]!;
  order.splice(index.value, 1);
  order.splice(index.value + step, 0, focusHash.value);
  home.value.picks = order;
}
function remove() {
  home.value.picks = picks.value.filter(hash => hash !== active.value);
}
</script>

<style scoped>
.editor { container-type:inline-size }
.editor h2 .iconify { color:var(--tone) }
.modes { display:flex; background:rgb(var(--bg)/.75); padding:4px; border-radius:28px; max-width:100% }
.modes button { display:flex; align-items:center; gap:7px; padding:8px 15px; border-radius:26px; font-size:14px; font-weight:500; color:rgb(var(--ink-2)) }
.modes button[aria-pressed=true] { color:var(--tone); background:color-mix(in srgb,var(--tone) 15%,transparent); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 20%,transparent) }
.copy-fields { display:grid; grid-template-columns: minmax(200px,1fr) 2fr; gap:14px }
.rules { display:grid; gap:14px; grid-template-columns:1fr 1fr minmax(100px,.5fr) }
label { font-size:13px; font-weight:500; color:rgb(var(--ink-2)); display:block; min-width:0 }
.check { display:flex; align-items:center; gap:9px; cursor:pointer }
input[type=checkbox] { width:16px; height:16px; accent-color:var(--tone) }
.input { scroll-margin-block:96px 140px; display:block; width:100%; margin-top:7px; font-size:14px; font-weight:400; color:rgb(var(--ink)) }
.panorama { isolation:isolate; position:relative; background:#151327; color:#fff; min-height:clamp(220px,32cqw,350px); display:flex; align-items:center; padding:clamp(22px,4cqw,52px); overflow-wrap:anywhere }
.panorama img,.panorama::before { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-2 }
.panorama::before { content:''; z-index:-1; background:linear-gradient(90deg,#090818ee,#0d091bb3 36%,transparent 90%),linear-gradient(0deg,#0604119c,transparent 65%) }
.panorama:dir(rtl)::before { transform:scaleX(-1) }
.panorama div { width:min(440px,65%) }
.panorama span { color:#dacfff }
.panorama strong { display:block; font:800 clamp(30px,5.3cqw,66px)/1.1 'Inter',sans-serif; letter-spacing:-.045em; margin:14px 0 }
.panorama small { font-size:12px; font-weight:500 }
.panorama p { margin-top:10px; font-size:14px; line-height:1.55; color:#ece9f6; white-space:pre-line }
.strip { display:flex; gap:10px; overflow-x:auto; padding:4px; margin:-4px; scrollbar-width:thin }
.strip button { flex:1 0 112px; max-width:185px; height:77px; position:relative; isolation:isolate; padding:8px; border-radius:10px; color:white; background:#151327; text-align:start; display:grid; align-content:space-between; min-width:0 }
.strip img { width:100%; height:100%; object-fit:cover; position:absolute; z-index:-1; border-radius:inherit; mask-image:linear-gradient(#000c,#0003) }
.strip b { font-size:11px; background:#0b0a15b3; width:20px; text-align:center; border-radius:5px }
.strip span { overflow:hidden; font-weight:500; font-size:13px; white-space:nowrap; text-overflow:ellipsis }
.strip button[aria-pressed=true],.strip button:hover { outline:2px solid var(--tone); outline-offset:2px }
.strip button[aria-pressed=true] b { background:white; color:#151327 }
@container (max-width:570px) {
  .rules,.copy-fields { grid-template-columns:1fr }
  .modes button { padding:8px 10px; font-size:13px }
  .panorama div { width:100% }
}
</style>
