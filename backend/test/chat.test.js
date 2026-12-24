// The chat end to end: messages go in over the API and come out on everyone's live feed. Like the
// API tests, it needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { createApp } = require('../src/app');
const { createLiveFeed } = require('../src/realtime/liveFeed');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { JWT_SECRET, serve, newFan, waitFor, watchFeed } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

describe('Chat', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  const chat = new EventEmitter();
  let pool;
  let runner;
  let api;
  let feed;

  const say = (fan, text, matchId = 'demo') => (
    api.call('POST', `/api/matches/${matchId}/chat`, { token: fan?.token, body: { text } })
  );
  const saved = async () => (await api.call('GET', '/api/matches/demo/chat')).json.messages;

  // Watches the live feed of a server.
  const watch = (server = api.server) => watchFeed(`ws://127.0.0.1:${server.address().port}/ws`);

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    await pool.query("DELETE FROM users WHERE email LIKE '%@chat-test.local'");
    runner = new MatchRunner({ pool, ctx: loadContext() }); // never started, because the chat doesn't need a ball
    api = await serve(createApp({ pool, runner, chat, jwtSecret: JWT_SECRET, rateLimits: { chat: { windowMs: 1000 } } }));
    feed = createLiveFeed({ server: api.server, pool, runner, chat, commentary: new EventEmitter() });
  });

  beforeEach(() => pool.query('DELETE FROM chat_messages'));

  after(async () => {
    feed?.close();
    api?.stop();
    await pool?.end();
  });

  test('a message is saved, and goes to everyone watching and everyone who comes later', async () => {
    const fan = await newFan(pool, 'chat-test.local');
    const { socket, messages } = await watch();
    assert.deepEqual(messages[0].chat, []);

    const { status, json: { message } } = await say(fan, '  What a shot! ');
    assert.equal(status, 201);
    assert.deepEqual({ ...message, id: 0, at: 0 }, { id: 0, matchId: 'demo', userId: fan.id, name: fan.name, text: 'What a shot!', at: 0 });
    assert.ok(Date.now() - new Date(message.at) < 5000);

    await waitFor(() => messages.length > 1, 'the message');
    assert.deepEqual(messages[1], { type: 'chat', ...message });
    assert.deepEqual(await saved(), [message]);
    const late = await watch();
    assert.deepEqual(late.messages[0].chat, [message]);
    socket.close();
    late.socket.close();
  });

  test('only the last 50 messages are shown, oldest first', async () => {
    const fan = await newFan(pool, 'chat-test.local');
    await pool.query(
      "INSERT INTO chat_messages (match_id, user_id, text) SELECT 'demo', $1, 'message ' || n FROM generate_series(1, 60) n ORDER BY n",
      [fan.id]
    );
    assert.deepEqual((await saved()).map((m) => m.text), Array.from({ length: 50 }, (_, i) => `message ${i + 11}`));
  });

  test('writing needs a login, a match that exists and 1 to 500 characters', async () => {
    const fan = await newFan(pool, 'chat-test.local');
    assert.equal((await say(null, 'hello')).status, 401);
    assert.equal((await say(fan, 'hello', 'nosuch')).status, 404);
    assert.equal((await api.call('GET', '/api/matches/nosuch/chat')).status, 404);
    for (const text of ['', '  \n ', '\u200b', 'x'.repeat(501), 7, null, undefined]) {
      assert.equal((await say(fan, text)).status, 400, JSON.stringify(text));
    }
    assert.deepEqual(await saved(), []);
    for (const text of ['x'.repeat(500), '🏏'.repeat(500)]) assert.equal((await say(fan, text)).status, 201, text);
  });

  test('an abusive message gets a 422, and nobody ever sees it', async () => {
    const fan = await newFan(pool, 'chat-test.local');
    const { socket, messages } = await watch();
    const { status, json } = await say(fan, 'you idiot');
    assert.equal(status, 422);
    assert.match(json.error, /looks abusive/);

    const { json: { message } } = await say(fan, 'well bowled');
    await waitFor(() => messages.length > 1, 'the message');
    assert.equal(messages[1].text, 'well bowled');
    assert.deepEqual(await saved(), [message]);
    socket.close();
  });

  test('a fan who sends too much has to wait, and nobody else does', async () => {
    const [fan, other] = [await newFan(pool, 'chat-test.local'), await newFan(pool, 'chat-test.local')];
    // One of the five is refused, and still counts.
    const replies = await Promise.all(['you idiot', 'a', 'b', 'c', 'd', 'e', 'f', 'g'].map((text) => say(fan, text)));
    assert.deepEqual(replies.map((r) => r.status).sort(), [201, 201, 201, 201, 422, 429, 429, 429]);
    const tooMany = replies.find((r) => r.status === 429);
    assert.match(tooMany.json.error, /too fast\. Try again in 1 s\./);
    assert.equal(tooMany.headers.get('retry-after'), '1');

    assert.equal((await say(other, 'hello')).status, 201);
    await sleep(1000);
    assert.equal((await say(fan, 'back again')).status, 201);
  });

  test('a message that lands while someone is connecting still gets to them', async (t) => {
    const fan = await newFan(pool, 'chat-test.local');
    // This pool sends a message just before and just after the chat is read, the worst moments.
    const busyPool = {
      query: async (sql, params) => {
        if (!sql.includes('FROM chat_messages')) return pool.query(sql, params);
        await say(fan, 'just before');
        const result = await pool.query(sql, params);
        await say(fan, 'just after');
        return result;
      },
    };
    const server = http.createServer().listen(0);
    const busyFeed = createLiveFeed({ server, pool: busyPool, runner, chat, commentary: new EventEmitter() });
    t.after(() => { busyFeed.close(); server.close(); });
    await once(server, 'listening');
    const { messages } = await watch(server);
    await waitFor(() => messages.at(-1).text === 'just after', 'the last message');
    assert.deepEqual(messages[0].chat.map((m) => m.text), ['just before']);
  });
});
