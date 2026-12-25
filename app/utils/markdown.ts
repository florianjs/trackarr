import { Marked, marked } from 'marked';
import DOMPurify from 'dompurify';
import { bbcodeToHtml, capSpaces, escapeHtml, forumUsesBbcode, looksLikeBbcode, orPlainText } from '~~/shared/utils/bbcode';
import {
  DEFAULT_DESCRIPTION_POLICY,
  DESCRIPTION_ATTRS,
  DESCRIPTION_TAGS,
  type DescriptionPolicy,
  filterStyle,
  imageVerdict,
  linkHostLabel,
  linkVerdict,
  externalWarningHref,
} from '~~/shared/utils/descriptionPolicy';

// Formatting only: no <style>, <form> or inputs, no class or id, and the
// hook below narrows styles, images and links (shared/utils/descriptionPolicy.ts)
const SANITIZE_OPTIONS = {
  ALLOWED_TAGS: DESCRIPTION_TAGS,
  ALLOWED_ATTR: DESCRIPTION_ATTRS,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

// DOMPurify hooks take no argument: the policy of the render in progress
let activePolicy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY;
let hooksInstalled = false;

function installHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const origin = window.location.origin;

  // Nodes are only changed in place or replaced by text: moving children
  // around here would let them skip the sanitizer, which walks forward
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof Element)) return;

    const style = node.getAttribute('style');
    if (style !== null) {
      const kept = filterStyle(style);
      if (kept) node.setAttribute('style', kept);
      else node.removeAttribute('style');
    }

    if (node.tagName === 'IMG') {
      const verdict = imageVerdict(node.getAttribute('src') ?? '', origin, activePolicy);
      if (verdict.kind === 'invalid') {
        node.remove();
        return;
      }
      if (verdict.kind === 'external') {
        // Not loaded: its host would learn the address of every viewer
        node.replaceWith(node.ownerDocument.createTextNode(`[img: ${verdict.host}]`));
        return;
      }
      node.setAttribute('src', verdict.href);
      node.setAttribute('loading', 'lazy');
      // The image host learns the viewer's address, not which page showed it
      node.setAttribute('referrerpolicy', 'no-referrer');
    }

    if (node.tagName === 'A') {
      const verdict = linkVerdict(node.getAttribute('href') ?? '', origin, activePolicy);
      node.removeAttribute('href');
      if (verdict.kind === 'invalid') return;
      if (verdict.kind === 'external') {
        // Shown, not clickable: the address stays readable for who wants it
        if (!node.textContent?.includes(verdict.href)) {
          node.append(node.ownerDocument.createTextNode(` (${verdict.href})`));
        }
        return;
      }
      if (verdict.kind === 'warn') {
        node.setAttribute('href', externalWarningHref(verdict.href));
        node.removeAttribute('target');
        node.removeAttribute('rel');
        return;
      }
      node.setAttribute('href', verdict.href);
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'nofollow noopener noreferrer');
      const host = linkHostLabel(node.textContent ?? '', verdict.href, origin, activePolicy);
      if (host) {
        const label = node.ownerDocument.createElement('small');
        label.textContent = ` (${host})`;
        node.append(label);
      }
    }
  });
}

function sanitize(html: string, policy: DescriptionPolicy): string {
  installHooks();
  activePolicy = policy;
  return DOMPurify.sanitize(html, SANITIZE_OPTIONS);
}

/**
 * Render user-supplied markdown to sanitized HTML.
 * marked passes raw HTML through, so the output must go through DOMPurify
 * before reaching v-html. DOMPurify needs a DOM: on the server this returns
 * an empty string, render the result inside <ClientOnly>.
 *
 * `policy`: links and images to other sites (useDescriptionPolicy()). Left
 * out, the default applies: everything outside the trusted hosts is blocked.
 */
export function renderMarkdown(
  source: string | null | undefined,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): string {
  if (!source || import.meta.server) return '';
  return sanitize(orPlainText(source, (text) => marked.parse(text, { async: false })), policy);
}

/**
 * Render a torrent description: BBCode (upload assistant, forum habits) when
 * it uses BBCode tags, Markdown otherwise. Same sanitizing either way.
 */
export function renderDescription(
  source: string | null | undefined,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): string {
  if (!source || import.meta.server) return '';
  if (looksLikeBbcode(source)) return sanitize(bbcodeToHtml(source), policy);
  return renderMarkdown(source, policy);
}

/**
 * Forum posts accept Markdown and BBCode, while raw HTML remains visible text.
 * Keep the upload renderer unchanged because historical descriptions may use
 * sanitized HTML from an earlier workflow. The renderer hook runs only for
 * Marked HTML tokens, so inline and fenced code retain their normal semantics.
 */
const forumMarkdown = new Marked({
  breaks: true, // Posts written before Markdown keep their lines
  renderer: {
    html: ({ text }) => escapeHtml(text),
  },
});

export function renderForumDescription(
  source: string | null | undefined,
  policy: DescriptionPolicy = DEFAULT_DESCRIPTION_POLICY
): string {
  if (!source || import.meta.server) return '';
  if (forumUsesBbcode(source)) return sanitize(bbcodeToHtml(source), policy);
  return sanitize(orPlainText(source, (text) => forumMarkdown.parse(capSpaces(text), { async: false })), policy);
}
