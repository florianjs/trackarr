<script setup lang="ts">
import { describeSeed, pickSeedTitle, type SeedDraft } from '~~/shared/utils/release/seedDraft';

const draft = defineModel<SeedDraft>({ required: true });
defineProps<{ categories: { id: string; path: string }[]; tmdb: boolean }>();
defineEmits<{ search: []; close: [] }>();
const { t } = useI18n();
function clearTitle() {
  draft.value.results = undefined;
  pickSeedTitle(draft.value);
}
</script>

<template>
  <div class="editor">
    <div class="options">
      <label>{{ t('assistant.name') }}
        <input v-model="draft.name" class="input" maxlength="255" :aria-invalid="!draft.name.trim()" />
      </label>
      <label>{{ t('common.category') }}
        <select v-model="draft.categoryId" class="input">
          <option value="">{{ t('assistant.noCategory') }}</option>
          <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.path }}</option>
        </select>
      </label>
      <template v-if="tmdb">
        <fieldset>
          <legend>{{ t('poster.search') }}</legend>
          <div class="fields">
            <select v-model="draft.kind" class="input" aria-label="TMDB" @change="clearTitle">
              <option :value="undefined">—</option>
              <option value="movie">{{ t('poster.movie') }}</option>
              <option value="tv">{{ t('poster.tv') }}</option>
            </select>
            <input v-model="draft.query" maxlength="200" class="input" :aria-label="t('poster.searchPlaceholder')"
              @keydown.enter.prevent="draft.kind && draft.query.trim() && $emit('search')" />
            <button type="button" class="btn btn-secondary" :disabled="!draft.query.trim() || !draft.kind"
              :aria-label="t('poster.search')" @click="$emit('search')"><Icon name="ph:magnifying-glass" /></button>
          </div>
          <p v-if="draft.results && !draft.results.length">{{ t('poster.noResults') }}</p>
          <select v-else-if="draft.results" class="input" :value="draft.title?.id ?? ''" :aria-label="t('assistant.releaseTitle')"
            @change="pickSeedTitle(draft, draft.results?.find(r => r.id === Number(($event.target as HTMLSelectElement).value)))">
            <option value="">—</option>
            <option v-for="r in draft.results" :key="r.id" :value="r.id">{{ r.title }} {{ r.year || '' }} · #{{ r.id }}</option>
          </select>
          <label v-if="draft.title?.hasPoster" class="fields"><input type="checkbox" v-model="draft.poster" />{{ t('poster.label') }} TMDB</label>
        </fieldset>
      </template>
    </div>
    <div class="text">
      <label>{{ t('assistant.description') }}
        <textarea v-model="draft.description" class="input" rows="9" maxlength="50000" @input="draft.edited = true" />
      </label>
      <div class="fields">
        <button v-if="draft.edited" type="button" class="btn btn-ghost" @click="draft.description = describeSeed(draft); draft.edited = false">
          {{ t('assistant.regenerate') }}
        </button>
        <button type="button" class="btn btn-secondary ms-auto" @click="$emit('close')">{{ t('common.close') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:18px; padding:16px; border-radius:10px; background:rgb(var(--raised)); margin:0 0 12px; font-size:13px }
.options,.text,fieldset,label { display:grid; min-width:0; gap:8px; align-content:start }
.options { gap:14px }
.fields { display:flex; gap:8px; align-items:center }
.fields select { flex:0 0 30%; width:30% }
.fields .btn { flex:none }
.input { width:100%; min-width:0; text-overflow:ellipsis }
textarea { font:13px/1.5 var(--font-mono); resize:vertical }
legend { margin-bottom:6px }
@container seeds (max-width:760px) { .editor { grid-template-columns:1fr; padding:12px } }
</style>
