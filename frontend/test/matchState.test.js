import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMessage } from '../src/live/matchState.js';

const facts = (loop, more) => ({ id: 'demo', loop, battingFirst: 'ccy', result: null, inningsSummaries: [], ...more });
const ball = (seq, loop = 4) => ({ type: 'ball', seq, loop });
const play = (...messages) => messages.reduce(applyMessage, null);
const seqs = (match) => match.balls.map((b) => b.seq);

const top = [{ rank: 1, userId: 7, name: 'Priya', points: 30 }];
const said = (id) => ({ type: 'chat', id, text: `message ${id}` });
const start = { type: 'snapshot', seq: 11, match: facts(4), balls: [ball(10), ball(11)], leaderboard: top, chat: [said(1), said(2)] };
const nextToss = { type: 'loop_start', seq: 11, loop: 5, tossWinner: 'hhk', tossDecision: 'bowl', battingFirst: 'ccy' };

test('live balls are added to the snapshot, and their commentary comes later', () => {
  const commentary = { type: 'commentary', seq: 12, text: 'Four!' };
  const match = play(start, ball(12), ball(13), commentary);
  assert.deepEqual(seqs(match), [10, 11, 12, 13]);
  assert.deepEqual(match.balls.map((b) => b.commentary), [undefined, undefined, 'Four!', undefined]);
  // After the over it comes again, with what the AI has added.
  const later = applyMessage(match, { ...commentary, ai: 'Cut away past point.' });
  assert.deepEqual(later.balls.map((b) => b.ai), [undefined, undefined, 'Cut away past point.', undefined]);
});

test("the phone's own copy is only for when there's nothing else, and a snapshot replaces it", () => {
  const saved = { type: 'saved', match: { ...facts(3), leaderboard: [], chat: [], balls: [ball(5, 3)] } };
  assert.deepEqual(play(saved), saved.match);
  assert.deepEqual(play(start, saved), play(start));
  assert.deepEqual(play(saved, start), play(start));
});

test('a replay fills the gap', () => {
  const match = play(start, { type: 'replay', seq: 13, match: facts(4), balls: [ball(12), ball(13)], chat: [] });
  assert.deepEqual(seqs(match), [10, 11, 12, 13]);
});

test('a replay that runs into the next match keeps only the new balls', () => {
  const match = play(start, { type: 'replay', seq: 13, match: facts(5), balls: [ball(12), ball(13, 5)], chat: [] });
  assert.equal(match.loop, 5);
  assert.deepEqual(seqs(match), [13]);
});

const summary = (innings, text, loop = 4) => ({ type: 'innings_summary', loop, innings, text, highlights: ['One.', 'Two.', 'Three.'] });

test('a new match clears the last one, but not the leaderboard or the chat', () => {
  const match = play(start, summary(1, 'It went well.'), { type: 'match_end', loop: 4, result: { text: 'Match tied' } }, nextToss);
  assert.deepEqual(match, {
    id: 'demo', loop: 5, battingFirst: 'ccy', result: null, toss: { winner: 'hhk', decision: 'bowl' }, inningsSummaries: [],
    leaderboard: top, chat: [said(2), said(1)], balls: [],
  });
});

test('there is one summary for each innings, and a late one stays out of the next match', () => {
  const texts = (match) => match.inningsSummaries.map((s) => [s.innings, s.text]);
  const both = play(start, summary(1, 'It went well.'), summary(1, 'It went well.'), summary(2, 'And then it was over.'));
  assert.deepEqual(texts(both), [[1, 'It went well.'], [2, 'And then it was over.']]);
  assert.deepEqual(texts(applyMessage(applyMessage(both, nextToss), summary(2, 'And then it was over.'))), []);
});

test('the leaderboard changes when an over is scored, and after a break', () => {
  const newer = [{ rank: 1, userId: 7, name: 'Priya', points: 40 }];
  assert.equal(play(start).leaderboard, top);
  assert.equal(play(start, { type: 'leaderboard', seq: 11, leaderboard: newer }).leaderboard, newer);
  assert.equal(play(start, { type: 'replay', seq: 12, match: facts(4), balls: [ball(12)], leaderboard: newer, chat: [] }).leaderboard, newer);
});

test('the chat shows the newest message first, and each one only once', () => {
  const ids = (match) => match.chat.map((m) => m.id);
  assert.deepEqual(ids(play(start, said(3))), [3, 2, 1]);
  // Your own message comes from the API too, and that can be before or after someone else's.
  assert.deepEqual(ids(play(start, said(4), said(3), said(4))), [4, 3, 2, 1]);
  assert.deepEqual(ids(play(start, said(4), { type: 'replay', seq: 11, match: facts(4), balls: [], chat: [said(2), said(3)] })), [4, 3, 2, 1]);
});

test('the chat only keeps the last 50 messages', () => {
  const { chat } = play(start, ...Array.from({ length: 58 }, (_, i) => said(i + 3)));
  assert.equal(chat.length, 50);
  assert.deepEqual([chat[0].id, chat[49].id], [60, 11]);
});

test('late news about something a replay already covered changes nothing', () => {
  const match = play(start, { type: 'replay', seq: 12, match: facts(5), balls: [ball(12, 5)], chat: [] });
  assert.equal(applyMessage(match, { type: 'match_end', loop: 4, result: { text: 'Match tied' } }), match);
  assert.equal(applyMessage(match, nextToss), match);
});

test('the result shows when the match ends', () => {
  assert.equal(play(start, { type: 'match_end', loop: 4, result: { text: 'Match tied' } }).result, 'Match tied');
});
