/**
 * Content Security Policy
 * Scripts must come from our origin or carry the per-response nonce that
 * server/plugins/csp-nonce.ts puts on the scripts Nuxt inlines in its pages
 * (import map, payload). No 'unsafe-inline' for scripts in production, so an
 * injected <script> or inline event handler does not run.
 */
import { randomBytes } from 'crypto';

export function createCspNonce(): string {
  return randomBytes(16).toString('base64');
}

/** The page the visual editor shows in a frame: the only one our own pages may embed */
export const isFramedPage = (path: string) => path.split('?')[0] === '/admin/canvas';

export function buildCsp(nonce?: string, dev = import.meta.dev, framed = false): string {
  // 'wasm-unsafe-eval': WebAssembly for the upload assistant (MediaInfo,
  // ffmpeg). It allows compiling wasm, not eval() of JavaScript
  const scriptSrc = dev
    ? "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'" // Vite HMR and devtools in development
    : `script-src 'self' 'wasm-unsafe-eval'${nonce ? ` 'nonce-${nonce}'` : ''}`;

  return [
    "default-src 'self'",
    scriptSrc,
    // Style attributes from Vue :style bindings rendered on the server,
    // and styles injected at runtime (icons, editor), need it
    "style-src 'self' 'unsafe-inline'",
    // blob: the upload assistant previews the local video and its screenshots
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    dev ? "connect-src 'self' ws://127.0.0.1:9777/__ws ws://localhost:9777/__ws" : "connect-src 'self'",
    `frame-ancestors ${framed ? "'self'" : "'none'"}`,
    "base-uri 'self'",
    "form-action 'self'",
    // Safari otherwise requests Vite assets over HTTPS from the HTTP dev server.
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/**
 * Put the nonce on every <script> tag of a chunk Nuxt's head renderer
 * produced. Only for those chunks: the page body can hold user content.
 */
export function addScriptNonce(chunk: string, nonce: string): string {
  return chunk.replace(/<script\b/gi, `<script nonce="${nonce}"`);
}
