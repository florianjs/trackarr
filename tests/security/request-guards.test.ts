import { describe, it, expect } from 'vitest';
import {
  MAX_JSON_BODY_BYTES,
  MAX_MULTIPART_BODY_BYTES,
  MAX_QUERY_VALUE_LENGTH,
  bodyProblem,
  hasOversizedQueryValue,
  isForeignBrowserRequest,
  isPageInitiated,
  isUploadRoute,
} from '../../server/utils/requestGuards';

const HOSTS = ['tracker.example.com', undefined];

describe('requests sent from another origin', () => {
  it('lets the site call its own API', () => {
    expect(isForeignBrowserRequest({ method: 'POST', site: 'same-origin', mode: 'cors', dest: 'empty', hosts: HOSTS })).toBe(false);
    expect(isForeignBrowserRequest({ method: 'GET', site: 'none', mode: 'navigate', dest: 'document', hosts: HOSTS })).toBe(false);
  });

  it('refuses a form posted from a sibling subdomain or another site', () => {
    for (const site of ['same-site', 'cross-site']) {
      expect(isForeignBrowserRequest({ method: 'POST', site, mode: 'navigate', dest: 'document', hosts: HOSTS })).toBe(true);
      expect(isForeignBrowserRequest({ method: 'DELETE', site, mode: 'cors', dest: 'empty', hosts: HOSTS })).toBe(true);
    }
  });

  it('refuses images, scripts and frames requested by another site', () => {
    expect(isForeignBrowserRequest({ method: 'GET', site: 'cross-site', mode: 'no-cors', dest: 'image', hosts: HOSTS })).toBe(true);
    expect(isForeignBrowserRequest({ method: 'GET', site: 'cross-site', mode: 'no-cors', dest: 'script', hosts: HOSTS })).toBe(true);
    expect(isForeignBrowserRequest({ method: 'GET', site: 'cross-site', mode: 'navigate', dest: 'iframe', hosts: HOSTS })).toBe(true);
  });

  it('lets a visitor follow a link from elsewhere', () => {
    expect(isForeignBrowserRequest({ method: 'GET', site: 'cross-site', mode: 'navigate', dest: 'document', hosts: HOSTS })).toBe(false);
    expect(isForeignBrowserRequest({ method: 'GET', site: 'same-site', mode: 'navigate', dest: 'document', hosts: HOSTS })).toBe(false);
  });

  it('leaves clients that are not browsers alone', () => {
    // Upload CLI, feed readers, Prowlarr: no Fetch Metadata, no Origin
    expect(isForeignBrowserRequest({ method: 'POST', hosts: HOSTS })).toBe(false);
    expect(isForeignBrowserRequest({ method: 'GET', hosts: HOSTS })).toBe(false);
  });

  it('falls back to Origin for browsers without Fetch Metadata', () => {
    expect(isForeignBrowserRequest({ method: 'POST', origin: 'https://tracker.example.com', hosts: HOSTS })).toBe(false);
    expect(isForeignBrowserRequest({ method: 'POST', origin: 'https://TRACKER.example.com', hosts: HOSTS })).toBe(false);
    expect(isForeignBrowserRequest({ method: 'POST', origin: 'https://monitoring.example.com', hosts: HOSTS })).toBe(true);
    expect(isForeignBrowserRequest({ method: 'POST', origin: 'null', hosts: HOSTS })).toBe(true);
    // Reads are not refused on Origin alone
    expect(isForeignBrowserRequest({ method: 'GET', origin: 'https://evil.example', hosts: HOSTS })).toBe(false);
  });

  it('accepts the forwarded host behind a proxy that rewrites Host', () => {
    expect(
      isForeignBrowserRequest({
        method: 'POST',
        origin: 'https://tracker.example.com',
        hosts: ['app:3000', 'tracker.example.com'],
      })
    ).toBe(false);
  });
});

describe('trap paths requested by a page, not by the visitor', () => {
  it('sees an embedded image or a redirect as page initiated', () => {
    expect(isPageInitiated({ site: 'same-origin' })).toBe(true);
    expect(isPageInitiated({ site: 'cross-site' })).toBe(true);
    // Older browser: no Fetch Metadata, but a Referer
    expect(isPageInitiated({ referer: 'https://tracker.example.com/torrents/abc' })).toBe(true);
  });

  it('sees a scanner or a typed URL as deliberate', () => {
    expect(isPageInitiated({})).toBe(false);
    expect(isPageInitiated({ site: 'none' })).toBe(false);
  });
});

describe('request bodies', () => {
  const json = (length: number | string) => ({
    method: 'POST',
    contentType: 'application/json; charset=utf-8',
    contentLength: String(length),
  });

  it('accepts ordinary JSON and multipart bodies', () => {
    expect(bodyProblem(json(120))).toBeNull();
    expect(bodyProblem(json(MAX_JSON_BODY_BYTES))).toBeNull();
    expect(
      bodyProblem({ method: 'POST', upload: true, contentType: 'multipart/form-data; boundary=x', contentLength: String(MAX_MULTIPART_BODY_BYTES) })
    ).toBeNull();
  });

  it('accepts multipart only on the routes that take a file', () => {
    const multipart = { method: 'POST', contentType: 'multipart/form-data; boundary=x', contentLength: '5000000' };
    expect(bodyProblem({ ...multipart, upload: true })).toBeNull();
    // Login, comments...: 5 MB of form data is never read
    expect(bodyProblem(multipart)?.statusCode).toBe(415);
    // An upload route still takes JSON only within the JSON limit
    expect(bodyProblem({ method: 'POST', upload: true, contentType: 'application/json', contentLength: '5000000' })?.statusCode).toBe(413);

    expect(isUploadRoute('POST', '/api/torrents')).toBe(true);
    expect(isUploadRoute('PUT', '/api/admin/appearance/home')).toBe(true);
    expect(isUploadRoute('PUT', '/api/admin/appearance/publish')).toBe(true);
    expect(isUploadRoute('POST', '/api/admin/appearance/home')).toBe(false);
    expect(isUploadRoute('PUT', '/api/admin/appearance')).toBe(false);
    expect(isUploadRoute('POST', '/api/admin/trophies')).toBe(true);
    expect(isUploadRoute('PUT', '/api/admin/trophies')).toBe(false);
    expect(isUploadRoute('POST', '/api/upload-assistant/screenshot')).toBe(false);
    expect(isUploadRoute('POST', `/api/torrents/${'ab'.repeat(20)}/poster`)).toBe(true);
    expect(isUploadRoute('POST', `/api/torrents/${'ab'.repeat(20)}/tags`)).toBe(false);
    expect(isUploadRoute('POST', `/api/torrents/${'ab'.repeat(20)}/banner`)).toBe(true);
    expect(isUploadRoute('POST', '/api/torrents/x/banner')).toBe(false);
    expect(isUploadRoute('POST', '/api/torrents/x/poster')).toBe(false);
    expect(isUploadRoute('DELETE', `/api/torrents/${'ab'.repeat(20)}/poster`)).toBe(false);
    expect(isUploadRoute('post', '/api/users/me/avatar/')).toBe(true);
    expect(isUploadRoute('POST', '/api/auth/login')).toBe(false);
    expect(isUploadRoute('POST', '/api/torrents/abc/comments')).toBe(false);
    expect(isUploadRoute('PATCH', '/api/torrents')).toBe(false);
  });

  it('accepts requests without a body', () => {
    expect(bodyProblem({ method: 'POST' })).toBeNull();
    expect(bodyProblem({ method: 'DELETE', contentLength: '0' })).toBeNull();
    expect(bodyProblem({ method: 'GET', contentLength: '999999999', contentType: 'text/plain' })).toBeNull();
  });

  it('refuses oversized bodies before they are read', () => {
    expect(bodyProblem(json(MAX_JSON_BODY_BYTES + 1))?.statusCode).toBe(413);
    expect(bodyProblem(json(250_000_000))?.statusCode).toBe(413);
    expect(
      bodyProblem({ method: 'POST', upload: true, contentType: 'multipart/form-data; boundary=x', contentLength: String(MAX_MULTIPART_BODY_BYTES + 1) })?.statusCode
    ).toBe(413);
  });

  it('refuses a body of unknown size', () => {
    expect(bodyProblem({ method: 'POST', contentType: 'application/json', transferEncoding: 'chunked' })?.statusCode).toBe(411);
    expect(bodyProblem(json('12abc'))?.statusCode).toBe(411);
    expect(bodyProblem(json('-5'))?.statusCode).toBe(411);
  });

  it('refuses the types an HTML form can send', () => {
    for (const contentType of ['application/x-www-form-urlencoded', 'text/plain', undefined]) {
      expect(bodyProblem({ method: 'POST', contentType, contentLength: '20' })?.statusCode).toBe(415);
    }
  });
});

describe('query strings', () => {
  it('accepts searches with quotes, dashes and SQL words', () => {
    expect(hasOversizedQueryValue({ search: "don't" })).toBe(false);
    expect(hasOversizedQueryValue({ search: 'rock--roll; select from where' })).toBe(false);
    expect(hasOversizedQueryValue({ q: ['a', 'b'], limit: '20' })).toBe(false);
  });

  it('refuses oversized values', () => {
    expect(hasOversizedQueryValue({ q: 'a'.repeat(MAX_QUERY_VALUE_LENGTH + 1) })).toBe(true);
    expect(hasOversizedQueryValue({ q: ['ok', 'a'.repeat(MAX_QUERY_VALUE_LENGTH + 1)] })).toBe(true);
    expect(hasOversizedQueryValue({ ['k'.repeat(MAX_QUERY_VALUE_LENGTH + 1)]: '1' })).toBe(true);
  });

  it('answers at once on the input that froze the old pattern filter', () => {
    // 8 KB of "or or or ... ====": 45 s in the regular expressions it replaces
    const value = 'or '.repeat(900) + '='.repeat(5300);
    const started = performance.now();
    expect(hasOversizedQueryValue({ q: value })).toBe(true);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
