import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { artwork, donations, shareLinks } from '../doc/support/project';
import { TRACKARR_REPOSITORY } from '../shared/utils/integrationDocs';

it('matches every network and project donation address in the README', () => {
  const readme = readFileSync('README.md', 'utf8');
  const addresses = [...readme.matchAll(/crypto\/(\w+)\.svg.*?\*\*(.*?)\*\*\n\n```text\n(.*?)\n/g)];
  expect(donations.length).toBeGreaterThan(0);
  expect(donations).toEqual(addresses.map(([, icon, network, address]) => ({ icon, network, address })));
});

it('offers a GIF and a still for each project visual', () => {
  for (const { id } of artwork) {
    expect(readFileSync('doc/public/' + id + '.gif').toString('ascii', 0, 3)).toBe('GIF');
    expect(readFileSync('doc/public/' + id + '.webp').toString('ascii', 8, 12)).toBe('WEBP');
  }
});

it('exports 16:9 GIF and PNG versions for Reddit', () => {
  for (const { id } of artwork) {
    const gif = readFileSync('doc/public/' + id + '-reddit.gif');
    const png = readFileSync('doc/public/' + id + '-reddit.png');
    expect([gif.readUInt16LE(6), gif.readUInt16LE(8)]).toEqual([1280, 720]);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 720]);
  }
});

it('only shares the public project and keeps punctuation inside the draft', () => {
  const message = 'Trackarr & RSS #1?';
  for (const { href } of shareLinks(message)) {
    const { protocol, searchParams } = new URL(href);
    expect(protocol).toBe('https:');
    const draft = [...searchParams.values()].join(' ');
    expect(draft).toContain(message);
    expect(draft).toContain(TRACKARR_REPOSITORY);
  }
});
