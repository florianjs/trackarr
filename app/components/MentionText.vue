<template>
  <template v-for="(part, i) in parts" :key="i">
    <strong v-if="everyone && part.name?.toLowerCase() === MENTION_ALL" class="font-medium text-free" dir="ltr">{{ part.text }}</strong>
    <!-- A plain link: the server finds the profile behind the name -->
    <a v-else-if="part.name" :href="`/u/${part.name}`" class="font-medium text-free hover:underline underline-offset-2" dir="ltr">{{ part.text }}</a>
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<script setup lang="ts">
import { MENTION_ALL, splitMentions } from '~~/shared/utils/mentions';

const props = defineProps<{ text: string; /** @all calls everyone here: a staff message in the shoutbox */ everyone?: boolean }>();
const parts = computed(() => splitMentions(props.text));
</script>
