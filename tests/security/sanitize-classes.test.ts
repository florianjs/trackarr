import { describe, it, expect } from 'vitest';
import { sanitizeRichText } from '../../server/utils/sanitize';

// Branding and welcome texts are rendered with v-html on every page, the
// sign-in page included: the site's own utility classes must not be usable
describe('sanitizeRichText classes', () => {
  it('drops utility classes that would turn a link into a page overlay', () => {
    const out = sanitizeRichText(
      '<a href="https://evil.example/login" class="fixed inset-0 z-50 bg-bg-primary">Session expired</a>'
    );
    expect(out).not.toContain('class=');
    expect(out).toContain('href="https://evil.example/login"');
  });

  it('drops classes on every tag', () => {
    expect(sanitizeRichText('<p class="fixed inset-0"><span class="hidden">x</span></p>')).toBe(
      '<p><span>x</span></p>'
    );
  });

  it('keeps the language of a code block, the only class the editor emits', () => {
    const html = '<pre><code class="language-js">let a = 1;</code></pre>';
    expect(sanitizeRichText(html)).toBe(html);
    expect(sanitizeRichText('<pre><code class="language-js fixed inset-0">x</code></pre>')).toBe(
      '<pre><code class="language-js">x</code></pre>'
    );
  });

  it('still keeps what the editor writes: colours and links', () => {
    const html =
      '<p><span style="color:#ff0000">red</span> <a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a></p>';
    expect(sanitizeRichText(html)).toBe(html);
  });
});
