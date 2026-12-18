import { arabicPlural, russianPlural } from './plural';

// Loaded automatically by @nuxtjs/i18n (i18n/i18n.config.ts)
export default defineI18nConfig(() => ({
  pluralRules: { ru: russianPlural, ar: arabicPlural },
}));
