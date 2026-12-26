// The page's connection code, with a stand-in for the browser's WebSocket and a clock that the
// tests move by hand. backend/test/liveFeed.test.js runs the same code against the real server.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../src/live/connection.js';

let sockets;
let messages;
let statuses;
let page;

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    sockets.push(this);
  }
  send(text) { this.sent.push(text); }
  close() { this.closed = true; }
  says(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
  drops() { this.onclose?.(); }
}
globalThis.WebSocket = FakeSocket;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  mock.method(Math, 'random', () => 1); // the longest of the possible waits
  sockets = [];
  messages = [];
  statuses = [];
  page = connect({ url: 'ws://site/ws?matchId=demo', onMessage: (m) => messages.push(m), onStatus: (s) => statuses.push(s) });
});

afterEach(() => {
  page.close();
  mock.timers.reset();
  mock.restoreAll();
});

const snapshot = (seq) => ({ type: 'snapshot', seq, balls: [] });
const ball = (seq) => ({ type: 'ball', seq });
const replay = (seq, missed) => ({ type: 'replay', seq, missed });

test('asks for the whole match first, and only for what it missed after a break', () => {
  assert.equal(sockets[0].url, 'ws://site/ws?matchId=demo');
  sockets[0].says(snapshot(5));
  sockets[0].says(ball(6));
  sockets[0].drops();
  assert.deepEqual(statuses, ['live', 'reconnecting']);

  mock.timers.tick(500);
  assert.equal(sockets[1].url, 'ws://site/ws?matchId=demo&since=6');
  sockets[1].says(replay(6, 0));
  assert.deepEqual(statuses, ['live', 'reconnecting', 'live']);
  assert.deepEqual(messages.at(-1), { ...replay(6, 0), balls: [] });
});

test('hands over the balls it missed all at once, when the last one is there', () => {
  sockets[0].says(snapshot(5));
  sockets[0].drops();
  mock.timers.tick(500);
  for (const message of [replay(8, 3), ball(6), ball(7)]) sockets[1].says(message);
  assert.equal(messages.length, 1, 'nothing new yet');
  assert.equal(statuses.at(-1), 'reconnecting');

  sockets[1].drops(); // halfway through, so it has to ask for the same balls again
  mock.timers.tick(1000);
  assert.equal(sockets[2].url, 'ws://site/ws?matchId=demo&since=5');
  for (const message of [replay(9, 4), ball(6), ball(7), ball(8), ball(9), ball(10)]) sockets[2].says(message);
  assert.deepEqual(messages.slice(1), [{ ...replay(9, 4), balls: [ball(6), ball(7), ball(8), ball(9)] }, ball(10)]);
  assert.equal(statuses.at(-1), 'live');
});

test('after five minutes away it asks for the whole match instead of every ball', () => {
  sockets[0].says(snapshot(5));
  while (Date.now() < 5 * 60_000) {
    assert.ok(sockets.length === 1 || sockets.at(-1).url.endsWith('&since=5'));
    sockets.at(-1).drops();
    mock.timers.tick(5000);
  }
  assert.equal(sockets.at(-1).url, 'ws://site/ws?matchId=demo');
});

test('passes each ball on once', () => {
  sockets[0].says(snapshot(5));
  sockets[0].says(ball(6));
  sockets[0].says(ball(6));
  sockets[0].says(ball(7));
  assert.deepEqual(messages.map((m) => m.seq), [5, 6, 7]);
});

test('a missing ball makes it reconnect and ask for that one', () => {
  sockets[0].says(snapshot(5));
  sockets[0].says(ball(7));
  assert.deepEqual(messages.map((m) => m.seq), [5], 'ball 7 waits until ball 6 is there');
  assert.equal(statuses.at(-1), 'reconnecting');
  mock.timers.tick(500);
  assert.equal(sockets[1].url, 'ws://site/ws?matchId=demo&since=5');
});

test('waits longer after each failure, up to 5 s, and starts again from the shortest wait', () => {
  for (const wait of [500, 1000, 2000, 4000, 5000, 5000]) {
    const tries = sockets.length;
    sockets.at(-1).drops();
    mock.timers.tick(wait - 1);
    assert.equal(sockets.length, tries, `not before ${wait} ms`);
    mock.timers.tick(1);
    assert.equal(sockets.length, tries + 1, `at ${wait} ms`);
  }
  sockets.at(-1).says(snapshot(5));
  const tries = sockets.length;
  sockets.at(-1).drops();
  mock.timers.tick(500);
  assert.equal(sockets.length, tries + 1);
});

test('gives up on a connection that has gone quiet', () => {
  sockets[0].says(snapshot(5));
  mock.timers.tick(24999);
  sockets[0].says({ type: 'heartbeat' });
  mock.timers.tick(24999);
  assert.equal(statuses.at(-1), 'live', 'the heartbeat was enough');
  mock.timers.tick(1);
  assert.equal(statuses.at(-1), 'reconnecting');
  assert.ok(sockets[0].closed);
  mock.timers.tick(500);
  assert.equal(sockets[1].url, 'ws://site/ws?matchId=demo&since=5');

  sockets[0].says(ball(6)); // too late, this one was given up on
  assert.deepEqual(messages.map((m) => m.type), ['snapshot', 'heartbeat']);
});

test('retryNow skips the wait, but leaves a working connection alone', () => {
  sockets[0].drops();
  page.retryNow();
  assert.equal(sockets.length, 2);
  sockets[1].says(snapshot(5));
  page.retryNow();
  mock.timers.tick(20000);
  assert.equal(sockets.length, 2, 'the wait it skipped is cancelled too');
});

test('the server hears whether the tab is in front, and hears it again after a break', () => {
  page.setVisibility('hidden'); // before the connection is there, for a tab opened in the background
  assert.deepEqual(sockets[0].sent, []);
  sockets[0].says(snapshot(5));
  page.setVisibility('visible');
  page.setVisibility('hidden');
  assert.deepEqual(sockets[0].sent, ['hidden', 'visible', 'hidden']);
  sockets[0].drops();
  mock.timers.tick(500);
  sockets[1].says(snapshot(5));
  assert.deepEqual(sockets[1].sent, ['hidden']);
});

test('close stops it for good', () => {
  sockets[0].says(snapshot(5));
  page.close();
  mock.timers.tick(60000);
  assert.ok(sockets[0].closed);
  assert.equal(sockets.length, 1);
});
