// The addresses, names and messages that other programs rely on. Each test goes through one part of
// the API the way a stranger's program would: over the network, knowing only what the README says.
// Like the API tests, it needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { createApp } = require('../src/app');
const { createAnswerer } = require('../src/ask/answerer');
const { createLiveFeed } = require('../src/realtime/liveFeed');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext, readSeed } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');
const { JWT_SECRET, serve, waitFor, watchFeed } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;
const demoAdmin = readSeed('users.json').users.find((u) => u.role === 'admin');

describe('The contract', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  const chat = new EventEmitter();
  let pool;
  let runner;
  let api;
  let feed;
  let fan; // { token, user }, from signing up

  const newestSeq = () => runner.snapshot().lastSeq;
  const theMatch = async () => (await api.call('GET', '/api/matches')).json.matches[0];
  const watch = (query) => watchFeed(`ws://127.0.0.1:${api.server.address().port}/ws?${query}`);
  const ballsIn = (messages) => messages.filter((m) => m.type === 'ball');
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  async function bowl(balls) {
    for (let i = 0; i < balls; i += 1) await runner.bowlOne();
  }

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    await pool.query("DELETE FROM users WHERE email LIKE '%@contract-test.local'");
    runner = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(11), keepLoops: 2 });
    await runner.restartFromDatabase('Abandoned: test run');
    await bowl(20);
    // Stand-ins for the AI. One sees the score in every question, and the other makes a number up.
    const answerQuestion = createAnswerer({
      pool,
      decide: async () => ({
        topic: { choice: 'score', probabilities: { score: 1 } },
        player: { choice: 'nobody', probabilities: { nobody: 1 } },
        over: { choice: 'none', probabilities: { none: 1 } },
      }),
      write: async () => ({ inFacts: true, answer: 'They are 999 without loss.' }),
    });
    api = await serve(createApp({ pool, runner, chat, answerQuestion, jwtSecret: JWT_SECRET }));
    feed = createLiveFeed({ server: api.server, pool, runner, chat, commentary: new EventEmitter() });
  });

  after(async () => {
    feed?.close();
    api?.stop();
    await pool?.end();
  });

  test('GET /api/health says ok', async () => {
    const { status, json } = await api.call('GET', '/api/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
  });

  test('signing up and logging in both give a token and the user', async () => {
    const email = 'reader@contract-test.local';
    const password = 'a long enough password';
    const signup = await api.call('POST', '/api/auth/signup', { body: { email, password, name: 'Reader' } });
    assert.equal(signup.status, 201);
    const login = await api.call('POST', '/api/auth/login', { body: { email, password } });
    assert.equal(login.status, 200);
    for (const { json } of [signup, login]) {
      assert.equal(typeof json.token, 'string');
      assert.deepEqual([json.user.email, json.user.name, json.user.role], [email, 'Reader', 'fan']);
    }
    fan = login.json;
  });

  test('GET /api/matches lists the match', async () => {
    const { status, json } = await api.call('GET', '/api/matches');
    assert.equal(status, 200);
    assert.deepEqual(json.matches.map((m) => m.id), ['demo']);
  });

  test('GET /api/matches/:id/balls gives every ball after a number', async () => {
    const since = newestSeq() - 5;
    const { status, json } = await api.call('GET', `/api/matches/demo/balls?since=${since}`);
    assert.equal(status, 200);
    assert.deepEqual(json.balls.map((b) => b.seq), range(since + 1, newestSeq()));
  });

  test('the live feed sends every missed ball in order, and then the new ones', async () => {
    const since = newestSeq() - 5;
    const { socket, messages } = await watch(`matchId=demo&since=${since}`);
    await bowl(3);
    await waitFor(() => ballsIn(messages).length >= 8, 'five missed balls and three new ones');
    assert.deepEqual(ballsIn(messages).map((b) => b.seq), range(since + 1, newestSeq()));
    socket.close();
  });

  test('50 people get every ball within a second', async () => {
    const crowd = await Promise.all(Array.from({ length: 50 }, () => watch(`matchId=demo&since=${newestSeq()}`)));
    const from = newestSeq() + 1;
    for (let i = 0; i < 5; i += 1) {
      const bowledAt = Date.now();
      await bowl(1);
      await waitFor(() => crowd.every(({ messages }) => ballsIn(messages).length > i), 'the ball to reach everyone');
      assert.ok(Date.now() - bowledAt < 1000);
    }
    for (const { socket, messages } of crowd) {
      assert.deepEqual(ballsIn(messages).map((b) => b.seq), range(from, newestSeq()));
      socket.close();
    }
  });

  test('a prediction takes innings, over and bucket, once for each over', async () => {
    const predict = (body, token = fan.token) => api.call('POST', '/api/matches/demo/predictions', { token, body });
    const { innings, over } = (await theMatch()).nextOver;
    assert.equal((await predict({ innings, over, bucket: '6-10' }, null)).status, 401);
    assert.equal((await predict({ innings, over, bucket: '7-9' })).status, 400);
    assert.equal((await predict({ innings, over: over - 1, bucket: '6-10' })).status, 409, 'that over has started');
    assert.equal((await predict({ innings, over, bucket: '6-10' })).status, 201);
    assert.equal((await predict({ innings, over, bucket: '11+' })).status, 409, 'one for each over');
  });

  test('GET /api/matches/:id/leaderboard shows points as soon as an over ends', async () => {
    const { over } = (await theMatch()).nextOver; // the one from the test above
    const ended = [];
    runner.on('over_end', (e) => ended.push(e));
    while (ended.at(-1)?.over !== over) await bowl(1);
    const { runs } = ended.at(-1);
    const points = runs >= 6 && runs <= 10 ? 10 : 3; // 6-10 is next to both of the others
    const { status, json } = await api.call('GET', '/api/matches/demo/leaderboard', { token: fan.token });
    assert.equal(status, 200);
    assert.equal(json.me.points, points);
    assert.ok(json.leaderboard.some((row) => row.name === 'Reader' && row.points === points));
  });

  test('chat refuses abuse with 422, and the sixth message in ten seconds with 429', async () => {
    const say = async (text) => (await api.call('POST', '/api/matches/demo/chat', { token: fan.token, body: { text } })).status;
    assert.equal(await say('What a match!'), 201);
    assert.equal(await say('you are an idiot'), 422);
    for (let i = 0; i < 3; i += 1) assert.equal(await say(`Message ${i}`), 201);
    assert.equal(await say('One too many'), 429);
  });

  test('an answer is text, and never has a number the AI made up', async () => {
    const { status, json } = await api.call('POST', '/api/matches/demo/ask', { body: { question: "What's the score?" } });
    assert.equal(status, 200);
    assert.equal(typeof json.answer, 'string');
    assert.doesNotMatch(json.answer, /999/);
    assert.match(json.answer, new RegExp(`\\b${(await theMatch()).score.runs}\\b`), 'the real score instead');
  });

  test('POST /api/matches/:id/simulate is for admins only', async () => {
    const simulate = (token) => api.call('POST', '/api/matches/demo/simulate', { token });
    assert.equal((await simulate()).status, 401);
    assert.equal((await simulate(fan.token)).status, 403);
    const { email, password } = demoAdmin;
    const admin = (await api.call('POST', '/api/auth/login', { body: { email, password } })).json;
    assert.equal((await simulate(admin.token)).status, 202);
  });
});
