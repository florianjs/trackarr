import { describe, it, expect } from 'vitest';
import {
  emergencyCommand,
  emergencyLink,
  isRemoteToken,
  tokenFromHash,
} from '../shared/utils/remotePanic';
import { generateRemoteToken } from '../server/utils/panicEnvelope';

describe('remote panic link', () => {
  const token = generateRemoteToken();

  it('accepts the tokens the server generates', () => {
    expect(isRemoteToken(token)).toBe(true);
  });

  it('puts the token in the fragment, never in the path or the query', () => {
    const link = new URL(emergencyLink('https://tracker.example', token));
    expect(link.pathname).toBe('/emergency');
    expect(link.search).toBe('');
    expect(link.hash).toBe(`#${token}`);
  });

  it('ignores a trailing slash of the origin', () => {
    expect(emergencyLink('https://tracker.example/', token)).toBe(
      `https://tracker.example/emergency#${token}`
    );
  });

  it('reads the token back from the fragment', () => {
    const link = new URL(emergencyLink('https://tracker.example', token));
    expect(tokenFromHash(link.hash)).toBe(token);
  });

  it('refuses a missing or malformed fragment', () => {
    expect(tokenFromHash('')).toBeNull();
    expect(tokenFromHash('#')).toBeNull();
    expect(tokenFromHash(null)).toBeNull();
    expect(tokenFromHash('#short')).toBeNull();
    expect(tokenFromHash(`#${token}"><script>`)).toBeNull();
    expect(tokenFromHash(`#${'a'.repeat(200)}`)).toBeNull();
  });

  it('builds a command that posts the token as JSON', () => {
    const command = emergencyCommand('https://tracker.example', token);
    expect(command).toContain('curl -X POST https://tracker.example/api/panic/trigger');
    expect(command).toContain(`-d '{"token":"${token}"}'`);
    expect(command).toContain("-H 'Content-Type: application/json'");
  });
});
