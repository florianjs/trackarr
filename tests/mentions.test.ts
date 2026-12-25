import { describe, expect, it } from 'vitest';
import { mentionAt, mentionedNames, splitMentions } from '../shared/utils/mentions';
import { isReservedUsername } from '../shared/utils/userModeration';

describe('mentionedNames', () => {
  it('finds each name once, whatever its case or punctuation', () => {
    expect(mentionedNames('@Alice, (@bob_2) hi @alice! @the-dude. @all')).toEqual(['alice', 'bob_2', 'the-dude', 'all']);
  });
  it('ignores addresses, links and names nobody can have', () => {
    expect(mentionedNames('me@example.com https://x.test/@bob @ab @waytoolongusername12345 a@bob @@bob magnet:?x=@bob')).toEqual([]);
  });
});

it('splits a text without losing a character', () => {
  const text = 'Hi @Alice,\n  see @bob';
  const parts = splitMentions(text);
  expect(parts.map((part) => part.text).join('')).toBe(text);
  expect(parts.filter((part) => part.name).map((part) => part.name)).toEqual(['Alice', 'bob']);
  expect(splitMentions('nothing')).toEqual([{ text: 'nothing' }]);
  expect(splitMentions('')).toEqual([]);
});

it('knows the name being typed before the caret', () => {
  expect(mentionAt('hey @al there', 7)).toEqual({ start: 4, query: 'al' });
  expect(mentionAt('hey @a', 6)).toBeNull(); // Too short to search
  expect(mentionAt('me@alice', 8)).toBeNull();
  expect(mentionAt('@alice ', 7)).toBeNull();
});

it('keeps "all" out of reach of new members', () => {
  expect(isReservedUsername('All')).toBe(true);
  expect(isReservedUsername('allan')).toBe(false);
});
