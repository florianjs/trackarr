import { describe, expect, it } from 'vitest';
import { authDocumentTitle } from '../app/utils/authBranding';

describe('auth document title', () => {
  it('uses the configured authentication title as plain text', () => {
    expect(authDocumentTitle({
      siteName: 'Le Moulin',
      authTitle: '<p>Entrer dans <strong>Le Moulin</strong></p><p>Tracker</p>',
    })).toBe('Entrer dans Le Moulin Tracker');
  });

  it('uses the site name when the authentication title is empty', () => {
    expect(authDocumentTitle({
      siteName: 'Le Moulin &amp; amis',
      authTitle: '<p><br></p>',
    })).toBe('Le Moulin & amis');
  });

  it('keeps the Trackarr fallback when there is no branding', () => {
    expect(authDocumentTitle()).toBe('Trackarr');
  });
});
