import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  END_MARKER,
  README_PATH,
  START_MARKER,
  countCommits,
  includeCredits,
  renderSection,
  replaceSection,
  selectContributors,
} from '../scripts/update-contributors.mjs';

const avatar = (id: number) =>
  `https://avatars.githubusercontent.com/u/${id}?v=4`;
const user = (login: string, contributions: number, id = 1) => ({
  login,
  type: 'User',
  contributions,
  avatar_url: avatar(id),
});

describe('countCommits', () => {
  const by = (id: number, login: string) => ({ author: { id, login, type: 'User', avatar_url: avatar(id) } });

  it('counts per account, a renamed one once', () => {
    const list = countCommits([by(2, 'new-name'), by(1, 'Dim145'), by(2, 'old-name'), { author: null }]);
    expect(list).toEqual([
      { ...by(2, 'new-name').author, contributions: 2 },
      { ...by(1, 'Dim145').author, contributions: 1 },
    ]);
  });

  it('never reads the cached list of contributors again', () => {
    const script = readFileSync(join(README_PATH, '..', 'scripts', 'update-contributors.mjs'), 'utf8');
    expect(script).not.toContain('/contributors?');
  });
});

describe('selectContributors', () => {
  it('drops the owner and the bots, most commits first', () => {
    const list = selectContributors(
      [
        user('florianjs', 311),
        { ...user('dependabot[bot]', 17), type: 'Bot' },
        user('IkiaeM', 3, 2),
        user('Dim145', 4, 3),
      ],
      'FlorianJS'
    );
    expect(list.map((c) => `${c.login} ${c.commits}`)).toEqual([
      'Dim145 4',
      'IkiaeM 3',
    ]);
  });

  it('orders equal counts by login, whatever the case', () => {
    const list = selectContributors(
      [user('zed', 3), user('Leadernelson', 3), user('IkiaeM', 3)],
      'florianjs'
    );
    expect(list.map((c) => c.login)).toEqual(['IkiaeM', 'Leadernelson', 'zed']);
  });

  it('keeps nothing that could write markup in the README', () => {
    const list = selectContributors(
      [
        user('ok-login', 2),
        user('evil](https://example.com) | x', 9),
        user('<script>', 9),
        { ...user('elsewhere', 9), avatar_url: 'https://example.com/a.png' },
        { ...user('plain-http', 9), avatar_url: 'http://avatars.githubusercontent.com/u/1' },
        { ...user('quoted', 5), avatar_url: avatar(7) + '"><img src=x onerror=alert(1)>' },
        { ...user('no-avatar', 9), avatar_url: undefined },
        { ...user('no-commit', 0) },
        { ...user('not-a-number', 1), contributions: '12; drop' },
        null,
      ],
      'florianjs'
    );
    expect(list.map((c) => c.login)).toEqual(['quoted', 'ok-login']);
    for (const { avatar: url } of list) {
      expect(url).toMatch(
        /^https:\/\/avatars\.githubusercontent\.com\/u\/\d+\?s=80$/
      );
    }
  });

  it('answers an empty list for anything that is not a list', () => {
    expect(selectContributors(undefined, 'florianjs')).toEqual([]);
    expect(selectContributors({ message: 'Not Found' }, 'florianjs')).toEqual([]);
  });
});

describe('renderSection', () => {
  it('writes one table row per contributor between the markers', () => {
    const section = renderSection(
      selectContributors([user('Dim145', 4, 50747004)], 'florianjs')
    );
    expect(section.startsWith(START_MARKER)).toBe(true);
    expect(section.endsWith(END_MARKER)).toBe(true);
    expect(section).toContain(
      '| <img src="https://avatars.githubusercontent.com/u/50747004?s=80" width="40" height="40" alt=""> | **[Dim145](https://github.com/Dim145)** | 4 |'
    );
    expect(section.match(/^\| <img /gm)).toHaveLength(1);
  });

  it('writes no empty table when nobody is listed', () => {
    const section = renderSection([]);
    expect(section).not.toContain('| Avatar |');
    expect(section).toContain('## 👥 Contributors');
  });
});

describe('replaceSection', () => {
  const section = renderSection(
    selectContributors([user('Dim145', 4)], 'florianjs')
  );

  it('changes only what is between the markers', () => {
    const readme = `# Title\n\nbefore\n\n${START_MARKER}\nold table\n${END_MARKER}\n\n## License\n`;
    const updated = replaceSection(readme, section);
    expect(updated).toBe(`# Title\n\nbefore\n\n${section}\n\n## License\n`);
  });

  it('is stable: a second run changes nothing', () => {
    const readme = `a\n${START_MARKER}\nold\n${END_MARKER}\nb\n`;
    const once = replaceSection(readme, section);
    expect(replaceSection(once, section)).toBe(once);
  });

  it('refuses a README whose markers are missing, doubled or reversed', () => {
    expect(() => replaceSection('no markers', section)).toThrow();
    expect(() => replaceSection(`${START_MARKER} only`, section)).toThrow();
    expect(() =>
      replaceSection(`${END_MARKER}\n${START_MARKER}`, section)
    ).toThrow();
    expect(() =>
      replaceSection(
        `${START_MARKER}\n${END_MARKER}\n${START_MARKER}\n${END_MARKER}`,
        section
      )
    ).toThrow();
  });
});

it('keeps the credits of an account that left the list', () => {
  const original = selectContributors([user('old', 2, 1), user('new', 1, 2)], 'owner');
  const readme = renderSection(original);
  const current = [{ ...user('renamed', 3, 1), id: 1 }, { ...user('third', 2, 3), id: 3 }];
  expect(includeCredits(readme, current, 'owner').map(c => [c.login, c.commits]))
    .toEqual([['renamed', 3], ['third', 2], ['new', 1]]);
});

describe('the repository', () => {
  it('has a README the script can update', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(() => replaceSection(readme, renderSection([]))).not.toThrow();
  });

  it('runs the script from a workflow that only main can trigger', () => {
    const workflow = readFileSync(
      join(README_PATH, '..', '.github', 'workflows', 'contributors.yml'),
      'utf8'
    );
    expect(workflow).toContain('node scripts/update-contributors.mjs');
    // The job pushes to main: it must never run on code from a pull request
    expect(workflow).not.toMatch(/^\s*-?\s*pull_request(_target)?\s*:?\s*$/m);
    expect(workflow).not.toMatch(/\bon:\s*\[?[^\n]*pull_request/);
  });
});
