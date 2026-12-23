import { buildOverrideTree, buildThemeCss, type Appearance } from '~~/shared/utils/appearance';

/**
 * Applies the admin appearance on every page: a <style> with the theme
 * variables (rendered on the server, so no flash) and the text overrides
 * merged into vue-i18n, for the current locale and each one switched to.
 */
export default defineNuxtPlugin({
  name: 'trackarr:appearance',
  dependsOn: ['i18n:plugin', 'trackarr:locale-cookie'],
  async setup(nuxtApp) {
    const appearance = useAppearance();
    const { data } = await useAsyncData('appearance', usePageLoader<Appearance>('/api/appearance'));
    if (data.value) appearance.value = data.value;

    // The menus and block options are only served to members: read them once signed in
    if (import.meta.client) {
      const { user } = useUserSession();
      watch(() => user.value?.id, async (id) => {
        if (!id) return;
        const next = await $fetch<Appearance>('/api/appearance').catch(() => null);
        if (next && user.value?.id === id) appearance.value = { ...appearance.value, layout: next.layout, home: next.home };
      });
    }

    useHead({
      style: [{ key: 'appearance', textContent: computed(() => buildThemeCss(appearance.value)) }],
    });

    const i18n = nuxtApp.$i18n;
    const applyTexts = (locale: string) => {
      const texts = appearance.value.texts[locale as keyof Appearance['texts']];
      if (!texts) return;
      // Message functions, not strings: no message compiler involved
      i18n.mergeLocaleMessage(locale, buildOverrideTree(texts) as never);
    };
    applyTexts(i18n.locale.value);
    nuxtApp.hook('i18n:localeSwitched', ({ newLocale }) => applyTexts(newLocale));
  },
});
