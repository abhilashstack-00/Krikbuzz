// The copy of the match on the phone, with a stand-in for the browser's storage.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readSavedMatch, saveMatch } from '../src/live/savedMatch.js';

const match = { id: 'demo', loop: 4, balls: [{ seq: 10 }] };
let stored;

beforeEach(() => {
  stored = new Map();
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  };
});

test('gives back the last match it saved, and when that was', () => {
  const before = Date.now();
  saveMatch({ ...match, balls: [] });
  saveMatch(match);
  const saved = readSavedMatch();
  assert.deepEqual(saved.match, match);
  assert.ok(saved.savedAt >= before && saved.savedAt <= Date.now());
});

test('has nothing to give on a first visit, or when the copy is broken', () => {
  assert.equal(readSavedMatch(), null);
  saveMatch(match);
  const [[key, text]] = stored;
  stored.set(key, text.slice(0, -5));
  assert.equal(readSavedMatch(), null);
});

test("doesn't use what another release saved", () => {
  saveMatch(match);
  const [[key, text]] = stored;
  stored.set(key, JSON.stringify({ ...JSON.parse(text), release: 'https://site/assets/index-older.js' }));
  assert.equal(readSavedMatch(), null);
});

test('a phone with full or blocked storage only goes without the copy', () => {
  const refuse = () => { throw new Error('QuotaExceededError'); };
  globalThis.localStorage = { getItem: refuse, setItem: refuse };
  saveMatch(match);
  assert.equal(readSavedMatch(), null);
});
