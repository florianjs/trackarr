import type { Appearance } from '~~/shared/utils/appearance';

/**
 * Messages between the visual editor (/admin/editor) and the page it shows in
 * a frame (/admin/canvas). The frame only draws and reports gestures: the
 * editor owns the draft and sends it back after each change.
 *
 * A key names what is selected: 'block:forum', 'nav:shoutbox', 'menu', 'bar',
 * 'account' or 'style'.
 */
export type CanvasMessage =
  | { type: 'ready' }
  | { type: 'select'; key: string }
  | { type: 'move'; key: string; target: string; after: boolean }
  | { type: 'step'; key: string; step: -1 | 1 }
  | { type: 'width'; key: string }
  | { type: 'hide'; key: string }
  | { type: 'history'; step: -1 | 1 }
  | { type: 'shown'; blocks: string[] };
export type EditorMessage = { type: 'state'; appearance: Appearance; selected: string; reveal: boolean };

/** Id behind a key of the given kind, or '' */
export const keyId = (key: string, kind: 'block' | 'nav') => key.startsWith(kind + ':') ? key.slice(kind.length + 1) : '';

/** Same page origin and the expected window: nothing else may drive the editor */
export function onFrameMessage<T>(source: () => Window | null | undefined, handle: (message: T) => void) {
  const listen = (event: MessageEvent) => {
    if (event.origin === location.origin && event.source === source()) handle(event.data as T);
  };
  onMounted(() => window.addEventListener('message', listen));
  onBeforeUnmount(() => window.removeEventListener('message', listen));
}
