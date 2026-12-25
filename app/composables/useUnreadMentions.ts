/** New mentions, counted by the member bar refresh (shell/Notices.vue) */
export const useUnreadMentions = () => useState<number>('unread-mentions', () => 0);
