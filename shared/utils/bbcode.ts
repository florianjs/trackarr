/**
 * BBCode to HTML for torrent descriptions. Every text node is escaped and only
 * whitelisted tags produce markup; links and images must be http(s). The
 * result still goes through DOMPurify before reaching v-html (app/utils/markdown.ts).
 *
 * Supported: b i u s, center left right justify, size=1-7, color, url, url=, img,
 * quote, quote=, code, spoiler, spoiler=, list, list=1, [*], hr.
 * Unknown or unbalanced tags stay as plain text.
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

const PAIRED = new Set([
  'b', 'i', 'u', 's', 'center', 'left', 'right', 'justify', 'size', 'color',
  'url', 'img', 'quote', 'code', 'spoiler', 'list',
]);
/** Tags whose surrounding line breaks are layout, not content */
const BLOCK = new Set(['center', 'left', 'right', 'justify', 'quote', 'code', 'spoiler', 'list']);

/** Font size of [size=1] to [size=7] */
export const BBCODE_SIZES = ['0.75em', '0.875em', '1em', '1.125em', '1.375em', '1.75em', '2.25em'];

const OPEN_TAG = /\[(b|i|u|s|center|left|right|justify|size|color|url|img|quote|code|spoiler|list)(?:=[^\]\n]{0,500})?\]/gi;

/**
 * True when the text uses BBCode (a known tag opened, then closed). Linear:
 * one lastIndexOf per tag name, never a scan per opening tag (a description
 * full of unclosed tags must not freeze the page)
 */
export function looksLikeBbcode(text: string): boolean {
  const lower = text.toLowerCase();
  const lastClose = new Map<string, number>();
  for (const match of text.matchAll(OPEN_TAG)) {
    const tag = match[1]!.toLowerCase();
    let close = lastClose.get(tag);
    if (close === undefined) {
      close = lower.lastIndexOf(`[/${tag}]`);
      lastClose.set(tag, close);
    }
    if (close >= match.index! + match[0].length) return true;
  }
  return false;
}

/**
 * Same question for a forum post, where Markdown is the usual syntax: a tag
 * quoted in Markdown code does not count, and a lone [hr] line does. Read line
 * by line, so an unclosed fence cannot make it slow.
 */
export function forumUsesBbcode(text: string): boolean {
  let fence = '';
  const prose: string[] = [];
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = '';
    } else if (mark && !(mark[1]![0] === '`' && mark[2]!.includes('`'))) {
      fence = mark[1]!;
    } else {
      prose.push(line.replace(/`[^`]+`/g, ' '));
    }
  }
  return prose.some(line => line.trim().toLowerCase() === '[hr]') || looksLikeBbcode(prose.join('\n'));
}

/**
 * Text nested thousands of levels deep (">>>>...") overflows the parser. It
 * is shown as written: an error here would break the page of every reader.
 */
export function orPlainText(source: string, render: (source: string) => string): string {
  try {
    return render(source);
  } catch {
    return `<p>${escapeHtml(source).replaceAll('\n', '<br>')}</p>`;
  }
}

/** With line breaks kept, the Markdown parser takes seconds on a line of 50,000 spaces */
export const capSpaces = (text: string) => text.replace(/ {100,}/g, ' '.repeat(100));

function safeUrl(raw: string): string | null {
  const url = raw.trim();
  if (/^\/uploads\/shot-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.webp$/.test(url)) return url;
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(url)) return null;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

function safeColor(raw: string): string | null {
  const color = raw.trim();
  return /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i.test(color) ? color : null;
}

interface Node {
  tag: string;
  arg: string | null;
  children: (Node | string)[];
  /** Source text of the opening tag, to restore it when never closed */
  raw: string;
}

/** Deeper tags stay text: rendering recurses once per level */
const MAX_DEPTH = 32;

const TOKEN = /\[(\/?)([a-z]+|\*)(?:=([^\]\n]{0,500}))?\]/gi;

function parse(source: string): Node {
  const root: Node = { tag: '', arg: null, children: [], raw: '' };
  const stack: Node[] = [root];
  let last = 0;
  const top = () => stack[stack.length - 1]!;
  const text = (t: string) => t && top().children.push(t);

  for (const match of source.matchAll(TOKEN)) {
    const [raw, closing, rawName, arg] = match;
    const name = rawName!.toLowerCase();
    const index = match.index!;
    const current = top();

    // Inside [code], everything but its closing tag is text
    if (current.tag === 'code' && !(closing && name === 'code')) continue;

    text(source.slice(last, index));
    last = index + raw.length;

    if (name === '*') {
      if (closing) {
        text(raw);
        continue;
      }
      // A list item runs until the next [*] or the end of the list
      if (current.tag === '*') stack.pop();
      if (top().tag !== 'list' || stack.length > MAX_DEPTH) {
        text(raw);
        continue;
      }
      const item: Node = { tag: '*', arg: null, children: [], raw };
      top().children.push(item);
      stack.push(item);
      continue;
    }
    if (name === 'hr' && !closing) {
      top().children.push({ tag: 'hr', arg: null, children: [], raw });
      continue;
    }
    if (!PAIRED.has(name)) {
      text(raw);
      continue;
    }
    if (!closing) {
      if (stack.length > MAX_DEPTH) {
        text(raw);
        continue;
      }
      const node: Node = { tag: name, arg: arg ?? null, children: [], raw };
      current.children.push(node);
      stack.push(node);
      continue;
    }
    // Closing tag: close up to the matching opener (list items close with their list)
    const at = stack.map((n) => n.tag).lastIndexOf(name);
    if (at <= 0) {
      text(raw);
      continue;
    }
    stack.length = at;
  }
  // [code] swallowed the rest as text
  if (top().tag === 'code') {
    top().children.push(source.slice(last));
  } else {
    text(source.slice(last));
  }
  // Never closed: back to text, children kept
  for (let i = stack.length - 1; i > 0; i--) {
    const node = stack[i]!;
    if (node.tag === '*') continue;
    node.tag = `unclosed:${node.raw}`;
  }
  return root;
}

function textOf(node: Node): string {
  return node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
}

/** Escape text; line breaks become <br>, except next to block tags */
function renderText(text: string, trimStart: boolean, trimEnd: boolean): string {
  let t = text;
  if (trimStart) t = t.replace(/^[ \t]*\r?\n/, '');
  if (trimEnd) t = t.replace(/\r?\n[ \t]*$/, '');
  return escapeHtml(t).replace(/\r?\n/g, '<br>');
}

function renderChildren(node: Node): string {
  const kids = node.children;
  return kids
    .map((child, i) => {
      if (typeof child !== 'string') return renderNode(child);
      const prev = kids[i - 1];
      const next = kids[i + 1];
      const isBlock = (n: Node | string | undefined) =>
        typeof n === 'object' && (BLOCK.has(n.tag) || n.tag === 'hr' || n.tag === '*');
      // Inside a list, text between items is layout
      if (node.tag === 'list') return child.trim() ? escapeHtml(child.trim()) : '';
      return renderText(
        child,
        i === 0 ? BLOCK.has(node.tag) || node.tag === '*' : isBlock(prev),
        i === kids.length - 1 ? BLOCK.has(node.tag) || node.tag === '*' : isBlock(next)
      );
    })
    .join('');
}

function renderNode(node: Node): string {
  if (node.tag.startsWith('unclosed:')) {
    return escapeHtml(node.tag.slice('unclosed:'.length)) + renderChildren(node);
  }
  const inner = () => renderChildren(node);
  switch (node.tag) {
    case 'b':
      return `<strong>${inner()}</strong>`;
    case 'i':
      return `<em>${inner()}</em>`;
    case 'u':
      return `<u>${inner()}</u>`;
    case 's':
      return `<s>${inner()}</s>`;
    case 'center':
    case 'left':
    case 'right':
    case 'justify':
      return `<div style="text-align:${node.tag}">${inner()}</div>`;
    case 'size': {
      const size = BBCODE_SIZES[Number(node.arg) - 1];
      return size ? `<span style="font-size:${size}">${inner()}</span>` : inner();
    }
    case 'color': {
      const color = node.arg ? safeColor(node.arg) : null;
      return color ? `<span style="color:${color}">${inner()}</span>` : inner();
    }
    case 'url': {
      const href = safeUrl(node.arg ?? textOf(node));
      if (!href) return inner();
      return `<a href="${escapeHtml(href)}" rel="nofollow noopener noreferrer">${inner()}</a>`;
    }
    case 'img': {
      const src = safeUrl(textOf(node));
      return src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy">` : escapeHtml(textOf(node));
    }
    case 'quote':
      return `<blockquote>${node.arg ? `<cite>${escapeHtml(node.arg)}</cite>` : ''}${inner()}</blockquote>`;
    case 'code':
      return `<pre><code>${escapeHtml(textOf(node).replace(/^\r?\n|\r?\n$/g, ''))}</code></pre>`;
    case 'spoiler':
      return `<details><summary>${escapeHtml(node.arg?.trim() || 'Spoiler')}</summary>${inner()}</details>`;
    case 'list':
      return node.arg === '1' ? `<ol>${inner()}</ol>` : `<ul>${inner()}</ul>`;
    case '*':
      return `<li>${inner()}</li>`;
    case 'hr':
      return '<hr>';
    default:
      return inner();
  }
}

export function bbcodeToHtml(source: string): string {
  return renderChildren(parse(source));
}
