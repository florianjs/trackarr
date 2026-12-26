import { useEventListener, useResizeObserver } from '@vueuse/core';
import type { Ref } from 'vue';

/** Leave room below a panel even when the sticky bar wraps onto more rows. */
export function useViewportPanelHeight(panel: Ref<HTMLElement | null>) {
  const maxHeight = shallowRef<string>();

  function fit() {
    if (!panel.value) return;
    const viewport = window.visualViewport;
    const bottom = viewport
      ? Math.min(window.innerHeight, viewport.offsetTop + viewport.height)
      : window.innerHeight;
    const top = panel.value.getBoundingClientRect().top;
    maxHeight.value = Math.max(0, bottom - top - 12) + 'px';
  }

  watch(panel, fit, { flush: 'post' });
  useResizeObserver(() => panel.value?.closest('.app-bar'), fit, { box: 'border-box' });
  useEventListener(['resize', 'scroll'], fit, { passive: true });
  if (import.meta.client && window.visualViewport) {
    useEventListener(window.visualViewport, ['resize', 'scroll'], fit, { passive: true });
  }

  return maxHeight;
}
