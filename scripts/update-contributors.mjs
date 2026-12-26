#!/usr/bin/env node
// Rewrites the Contributors section of README.md from the GitHub API.
//
// Run by .github/workflows/contributors.yml on every push to main, or by hand:
//   node scripts/update-contributors.mjs
// It lists the accounts with at least one commit on the default branch, most
// commits first, without the repository owner and without bots. Only the text
// between the two CONTRIBUTORS markers of the README changes.
//
// Environment: GITHUB_REPOSITORY (owner/name, default florianjs/trackarr),
// GITHUB_TOKEN (optional: the list of a public repository needs none).

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const START_MARKER = '<!-- CONTRIBUTORS:START -->';
export const END_MARKER = '<!-- CONTRIBUTORS:END -->';
export const README_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'README.md'
);

const DEFAULT_REPOSITORY = 'florianjs/trackarr';
const AVATAR_HOST = 'avatars.githubusercontent.com';
// What GitHub accepts as a login: nothing in it can break out of a table cell
const LOGIN = /^[A-Za-z\d](?:[A-Za-z\d-]{0,38})$/;
const PAGE_SIZE = 100;
// 20,000 commits: far away, and never an endless loop
const MAX_PAGES = 200;

function avatarUrl(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' || url.hostname !== AVATAR_HOST) return null;
    // Rebuilt from its parts: no quote or bracket of the answer reaches the page
    return `https://${AVATAR_HOST}${encodeURI(decodeURI(url.pathname))}?s=80`;
  } catch {
    return null;
  }
}

/**
 * One entry per account, from the commits of GET /repos/{repo}/commits. GitHub
 * also has a ready-made list of contributors, but it is cached for hours: the
 * table then missed the commits that had just been merged.
 */
export function countCommits(commits) {
  const accounts = new Map();
  for (const { author } of commits) {
    // An email address linked to no account
    if (!author?.id) continue;
    const known = accounts.get(author.id);
    if (known) known.contributions++;
    else {
      const { id, login, type, avatar_url } = author;
      accounts.set(id, { id, login, type, avatar_url, contributions: 1 });
    }
  }
  return [...accounts.values()];
}

/**
 * The accounts to show, from the answer of countCommits():
 * people only, without the owner, most commits first.
 */
export function selectContributors(entries, owner) {
  const ownerLogin = String(owner ?? '').toLowerCase();
  const kept = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || entry.type !== 'User') continue;
    const login = String(entry.login ?? '');
    if (!LOGIN.test(login) || login.toLowerCase() === ownerLogin) continue;
    const commits = Number(entry.contributions);
    if (!Number.isInteger(commits) || commits < 1) continue;
    const avatar = avatarUrl(entry.avatar_url);
    if (!avatar) continue;
    kept.push({ login, commits, avatar });
  }
  return kept.sort(
    (a, b) =>
      b.commits - a.commits ||
      a.login.toLowerCase().localeCompare(b.login.toLowerCase(), 'en')
  );
}

/** The section, markers included */
export function renderSection(contributors) {
  const lines = [START_MARKER, '', '## 👥 Contributors', ''];
  if (contributors.length === 0) {
    lines.push('Be the first: pull requests are welcome.');
  } else {
    lines.push(
      'Thanks to all our contributors! Sorted by number of commits.',
      '',
      '| Avatar | Contributor | Commits |',
      '| :----: | ----------- | :-----: |'
    );
    for (const { login, commits, avatar } of contributors) {
      lines.push(
        `| <img src="${avatar}" width="40" height="40" alt=""> | **[${login}](https://github.com/${login})** | ${commits} |`
      );
    }
  }
  lines.push('', END_MARKER);
  return lines.join('\n');
}

/** The README with its section replaced. Throws when the markers are not there exactly once, in order */
export function replaceSection(readme, section) {
  const start = readme.indexOf(START_MARKER);
  const end = readme.indexOf(END_MARKER);
  if (
    start === -1 ||
    end === -1 ||
    end < start ||
    readme.indexOf(START_MARKER, start + 1) !== -1 ||
    readme.indexOf(END_MARKER, end + 1) !== -1
  ) {
    throw new Error(
      `README.md must hold ${START_MARKER} then ${END_MARKER}, once each`
    );
  }
  return (
    readme.slice(0, start) + section + readme.slice(end + END_MARKER.length)
  );
}

// An account can disappear from the list, when its email address is no longer
// linked to it. Keep those rows and still update everyone else. Match by ID as well as
// login so a renamed account never appears twice.
export function includeCredits(readme, entries, owner) {
  const section = readme.slice(readme.indexOf(START_MARKER), readme.indexOf(END_MARKER));
  const rows = /src="https:\/\/avatars\.githubusercontent\.com\/u\/(\d+)\?s=80".*?\*\*\[([\w-]+)\].*?\*\* \| (\d+) \|/g;
  const combined = [...entries];
  for (const [, id, login, contributions] of section.matchAll(rows)) {
    if (combined.some(row => String(row.id) === id || row.login?.toLowerCase() === login.toLowerCase())) continue;
    combined.push({ type: 'User', login, contributions, avatar_url: 'https://' + AVATAR_HOST + '/u/' + id });
  }
  return selectContributors(combined, owner);
}

async function fetchCommits(repository, token) {
  const commits = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/commits?per_page=${PAGE_SIZE}&page=${page}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'trackarr-contributors-script',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      }
    );
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} for the commits of ${repository}`);
    }
    const batch = await response.json();
    if (!Array.isArray(batch)) {
      throw new Error('GitHub did not answer with a list of commits');
    }
    commits.push(...batch);
    if (batch.length < PAGE_SIZE) return commits;
  }
  // A partial count would lower the numbers of everyone
  throw new Error(`More than ${MAX_PAGES * PAGE_SIZE} commits: raise MAX_PAGES`);
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error(`GITHUB_REPOSITORY is not owner/name: ${repository}`);
  }
  const entries = countCommits(await fetchCommits(repository, process.env.GITHUB_TOKEN));
  // An empty answer is a failed request, never a real list:
  // the owner is always in it. Leave the README alone.
  if (entries.length === 0) {
    throw new Error('GitHub answered with no contributor at all: nothing changed');
  }
  const readme = await readFile(README_PATH, 'utf8');
  const contributors = includeCredits(readme, entries, repository.split('/')[0]);
  const updated = replaceSection(readme, renderSection(contributors));
  if (updated === readme) {
    console.log(`Contributors: up to date (${contributors.length})`);
    return;
  }
  await writeFile(README_PATH, updated);
  console.log(
    `Contributors: README.md updated (${contributors.map((c) => `${c.login} ${c.commits}`).join(', ') || 'none'})`
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
