<template>
  <!-- Large screens go to the visual editor. The list (slot) stays the way in on
       small ones, and one click away for whoever prefers it. -->
  <div>
    <div class="card p-4 mb-4 flex flex-wrap items-center gap-3">
      <p class="flex-1 min-w-[240px] text-sm text-text-secondary">{{ t('appearance.editor.intro') }}</p>
      <button v-if="!listed" type="button" class="btn btn-secondary hidden lg:inline-flex" @click="listed = true">
        <Icon name="ph:list-dashes" />{{ t('appearance.editor.list') }}
      </button>
      <NuxtLink to="/admin/editor" class="btn btn-primary"><Icon name="ph:cursor-click" />{{ t('appearance.editor.open') }}</NuxtLink>
    </div>
    <div :class="{ 'lg:hidden': !listed }"><slot /></div>
  </div>
</template>

<script setup lang="ts">
const { t } = useI18n();
const listed = ref(false);
</script>
