/**
 * Go to the message a reply quotes. It may be on another page of the list:
 * then it is shown once that page is loaded.
 */
export function useReplyJump(loaded: () => unknown) {
  let target = '';

  async function show() {
    if (!target) return;
    await nextTick();
    const element = document.getElementById(target);
    if (!element) return;
    target = '';
    showMessage(element);
  }

  if (import.meta.client) {
    watch(loaded, async () => {
      await show();
      // Moved to another page meanwhile: a later load must not jump by surprise
      target = '';
    }, { flush: 'post' });
  }
  return (id: string) => {
    target = id;
    void show();
  };
}

/** Scroll to a message and mark it for a moment */
export function showMessage(element: Element) {
  element.scrollIntoView({ block: 'center' });
  element.animate(
    [{ backgroundColor: 'rgb(var(--free) / .22)' }, { backgroundColor: 'rgb(var(--free) / 0)' }],
    { duration: 1800 },
  );
}
