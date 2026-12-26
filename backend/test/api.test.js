// The HTTP API end to end, against a real Postgres. It needs TEST_DATABASE_URL pointing at
// a throwaway database (README.md shows the one-time setup). Without it these tests skip.

require('../src/env');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { createApp } = require('../src/app');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext, readSeed } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');
const { oversText } = require('../src/cricket/scorecard.mjs');
const { JWT_SECRET, serve } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;
const { users } = readSeed('users.json');
const fan = users.find((u) => u.role === 'fan');
const admin = users.find((u) => u.role === 'admin');

describe('HTTP API', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let api;

  const call = (...args) => api.call(...args);
  const login = async (u) => (await call('POST', '/api/auth/login', { body: { email: u.email, password: u.password } })).json.token;

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    await pool.query("DELETE FROM users WHERE email LIKE '%@api-test.local'");
    // Bowl some real balls into the test database, the same way the live server does.
    runner = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(7), keepLoops: 2 });
    await runner.restartFromDatabase('Abandoned: test run');
    for (let i = 0; i < 15; i += 1) await runner.bowlOne();
    api = await serve(createApp({ pool, runner, jwtSecret: JWT_SECRET, rateLimits: { login: { max: 100 }, signup: { max: 100 } } }));
  });

  after(async () => {
    api?.stop();
    await runner?.stop();
    await pool?.end();
  });

  test('health says ok, and reports the database and the last ball', async () => {
    const r = await call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'ok');
    assert.equal(r.json.database, 'up');
    assert.ok(r.json.lastBallAt);
  });

  test('matches shows the live score worked out from the saved balls', async () => {
    const r = await call('GET', '/api/matches');
    assert.equal(r.status, 200);
    const m = r.json.matches.find((x) => x.id === 'demo');
    const s = runner.snapshot();
    assert.equal(m.status, 'live');
    assert.equal(m.loop, s.loop);
    assert.equal(m.lastSeq, s.lastSeq);
    assert.deepEqual(m.score, {
      innings: s.innings, battingTeam: s.batting, runs: s.runs, wickets: s.wickets, overs: oversText(s.legalBalls), target: s.target,
    });
    assert.deepEqual([m.home.id, m.away.id], ['ccy', 'hhk']);
    assert.equal(m.nextOver.innings, 1);
  });

  test('the scorecard has player names and matches the live score', async () => {
    const r = await call('GET', '/api/matches/demo/scorecard');
    assert.equal(r.status, 200);
    const inn = r.json.innings.at(-1);
    assert.equal(inn.runs, r.json.score.runs);
    assert.ok(inn.batters.length >= 2 && inn.batters.every((b) => typeof b.name === 'string'));
    assert.ok(inn.bowlers.every((b) => typeof b.name === 'string'));
  });

  test('a ball that lands while the scorecard is being read is left out of it', async () => {
    const s = runner.snapshot();
    // This pool bowls one more ball just before the API reads the balls.
    const busyPool = {
      query: async (sql, params) => {
        if (sql.includes('FROM balls')) await runner.bowlOne();
        return pool.query(sql, params);
      },
    };
    const busy = await serve(createApp({ pool: busyPool, runner, jwtSecret: JWT_SECRET }));
    try {
      const { json } = await busy.call('GET', '/api/matches/demo/scorecard');
      assert.equal(runner.snapshot().lastSeq, s.lastSeq + 1, 'a ball did land');
      assert.equal(json.lastSeq, s.lastSeq);
      assert.deepEqual([json.score.runs, json.score.wickets, json.score.overs], [s.runs, s.wickets, oversText(s.legalBalls)]);
    } finally {
      busy.stop();
    }
  });

  test('an unknown match is a 404', async () => {
    for (const path of ['scorecard', 'leaderboard', 'chat']) {
      assert.equal((await call('GET', `/api/matches/no-such-match/${path}`)).status, 404, path);
    }
  });

  test('signing up makes a fan account, whatever role the request asks for', async () => {
    const r = await call('POST', '/api/auth/signup', {
      body: { email: ' New.Fan@API-Test.local ', password: 'long enough', name: 'New Fan', role: 'admin' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.user.role, 'fan');
    assert.equal(r.json.user.email, 'new.fan@api-test.local');
    assert.equal(r.json.user.password_hash, undefined);
    assert.ok(r.json.token);
  });

  test('an email can only sign up once', async () => {
    const body = { email: 'twice@api-test.local', password: 'long enough', name: 'Twice' };
    assert.equal((await call('POST', '/api/auth/signup', { body })).status, 201);
    assert.equal((await call('POST', '/api/auth/signup', { body: { ...body, email: 'TWICE@api-test.local' } })).status, 409);
  });

  test('signing up refuses an abusive name, because every fan sees it', async () => {
    const signUp = async (name) => (await call('POST', '/api/auth/signup', { body: { name, email: 'name@api-test.local', password: 'long enough' } })).status;
    assert.equal(await signUp('Bhosdike'), 422);
    assert.equal(await signUp('Bhuvan'), 201);
  });

  test('signing up refuses a bad email, a short password and a missing name', async () => {
    const good = { email: 'checks@api-test.local', password: 'long enough', name: 'Checks' };
    for (const bad of [{ email: 'not-an-email' }, { password: 'short' }, { name: '' }]) {
      assert.equal((await call('POST', '/api/auth/signup', { body: { ...good, ...bad } })).status, 400, JSON.stringify(bad));
    }
  });

  test('login gives a token for the right password and 401 otherwise', async () => {
    const good = await call('POST', '/api/auth/login', { body: { email: fan.email, password: fan.password } });
    assert.equal(good.status, 200);
    assert.equal(good.json.user.role, 'fan');
    assert.ok(good.json.token);
    const wrong = await call('POST', '/api/auth/login', { body: { email: fan.email, password: 'wrong password' } });
    const unknown = await call('POST', '/api/auth/login', { body: { email: 'nobody@api-test.local', password: 'wrong password' } });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.error, wrong.json.error, 'a wrong email and a wrong password look the same');
  });

  test('me needs a valid token', async () => {
    assert.equal((await call('GET', '/api/auth/me')).status, 401);
    assert.equal((await call('GET', '/api/auth/me', { token: 'not-a-real-token' })).status, 401);
    const forged = jwt.sign({ sub: '1' }, 'some-other-secret-that-is-also-32-characters-long');
    assert.equal((await call('GET', '/api/auth/me', { token: forged })).status, 401, 'a token signed with another secret');
    const r = await call('GET', '/api/auth/me', { token: await login(fan) });
    assert.equal(r.status, 200);
    assert.equal(r.json.user.email, fan.email);
  });

  test('the role comes from the database on every request, not from the token', async () => {
    const { json } = await call('POST', '/api/auth/signup', { body: { email: 'promoted@api-test.local', password: 'long enough', name: 'Promoted' } });
    assert.equal((await call('POST', '/api/matches/demo/simulate', { token: json.token })).status, 403);
    await pool.query("UPDATE users SET role = 'admin' WHERE email = 'promoted@api-test.local'");
    assert.equal((await call('GET', '/api/auth/me', { token: json.token })).json.user.role, 'admin', 'same token, new role');
  });

  test('the login limit counts wrong passwords only, even when logins arrive all at once', async () => {
    const strict = await serve(createApp({ pool, runner, jwtSecret: JWT_SECRET, rateLimits: { login: { max: 2 } } }));
    try {
      const sixAtOnce = (password) => Promise.all(Array.from({ length: 6 }, () => (
        strict.call('POST', '/api/auth/login', { body: { email: fan.email, password } })
      )));
      const good = await sixAtOnce(fan.password);
      assert.deepEqual(good.map((r) => r.status), [200, 200, 200, 200, 200, 200]);
      const wrong = await sixAtOnce('wrong password');
      assert.deepEqual(wrong.map((r) => r.status).sort(), [401, 401, 429, 429, 429, 429]);
      assert.ok(Number(wrong.find((r) => r.status === 429).headers.get('retry-after')) > 0);
    } finally {
      strict.stop();
    }
  });

  test("behind the host's proxies, each visitor still has their own limit", async () => {
    const strict = await serve(createApp({ pool, runner, jwtSecret: JWT_SECRET, trustProxy: true, rateLimits: { login: { max: 2 } } }));
    try {
      // The host puts the visitor's address first. Behind it comes the address of its own machine
      // that passed the request on, which can be another one each time.
      const wrongPassword = async (visitor, machine) => (await strict.call('POST', '/api/auth/login', {
        body: { email: fan.email, password: 'wrong password' }, headers: { 'x-forwarded-for': `${visitor}, ${machine}` },
      })).status;
      assert.equal(await wrongPassword('203.0.113.1', '198.51.100.1'), 401);
      assert.equal(await wrongPassword('203.0.113.1', '198.51.100.2'), 401);
      assert.equal(await wrongPassword('203.0.113.1', '198.51.100.3'), 429, 'the same visitor, through a third machine');
      assert.equal(await wrongPassword('203.0.113.2', '198.51.100.1'), 401, 'someone else, through the first machine');
    } finally {
      strict.stop();
    }
  });

  test('the sign-up limit counts accounts, not mistakes in the form', async () => {
    const strict = await serve(createApp({ pool, runner, jwtSecret: JWT_SECRET, rateLimits: { signup: { max: 1 } } }));
    try {
      const signUp = async (email) => (await strict.call('POST', '/api/auth/signup', {
        body: { email, password: 'long enough', name: 'Limits' },
      })).status;
      assert.equal(await signUp('typo'), 400);
      assert.equal(await signUp('typo'), 400);
      assert.equal(await signUp('limits1@api-test.local'), 201);
      assert.equal(await signUp('limits2@api-test.local'), 429);
    } finally {
      strict.stop();
    }
  });

  test('a request the server cannot read is a 400, not a 500', async () => {
    assert.equal((await call('POST', '/api/auth/login', { rawBody: '{"email":' })).status, 400, 'broken JSON');
    assert.equal((await call('GET', '/api/matches/%E0%A4%A/scorecard')).status, 400, 'a badly encoded URL');
    assert.equal((await call('GET', '/api/matches/%00/scorecard')).status, 400, 'a null byte');
  });

  test('an unknown API path is a 404', async () => {
    const r = await call('GET', '/api/no-such-path');
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'Not found' });
  });

  // The last three move the demo on to a new loop.
  test('only an admin can restart the demo, and the next tick starts a new loop', async () => {
    const path = '/api/matches/demo/simulate';
    assert.equal((await call('POST', path)).status, 401);
    assert.equal((await call('POST', path, { token: await login(fan) })).status, 403);
    const loop = runner.snapshot().loop;
    assert.equal((await call('POST', path, { token: await login(admin) })).status, 202);
    await runner.tick();
    assert.equal(runner.snapshot().loop, loop + 1);
    const { rows: [old] } = await pool.query('SELECT result_text FROM match_loops WHERE match_id = $1 AND loop = $2', ['demo', loop]);
    assert.equal(old.result_text, 'Abandoned: restarted by an admin');
  });

  test('losing the connection that holds the match lock starts a new loop instead of crashing', async () => {
    await runner.tick(); // makes sure the runner holds the lock
    const { loop } = runner.snapshot();
    const lost = once(runner.lockClient, 'error');
    await pool.query('SELECT pg_terminate_backend($1)', [runner.lockClient.processID]);
    await lost;
    assert.equal((await call('GET', '/api/health')).status, 200);
    await runner.tick();
    assert.ok(runner.lockClient, 'the runner has the lock again');
    assert.equal(runner.snapshot().loop, loop + 1);
  });

  test('a server that starts before its database waits for it', async () => {
    await runner.stop(); // frees the match for the new server
    const { loop } = runner.snapshot();
    let up = false;
    const slowPool = {
      connect: async () => {
        if (!up) throw new Error('the database is still starting');
        return pool.connect();
      },
      query: (sql, params) => pool.query(sql, params),
    };
    const late = new MatchRunner({ pool: slowPool, ctx: loadContext(), intervalMs: 20 });
    try {
      await late.start();
      assert.equal(late.snapshot(), null);
      const started = once(late, 'loop_start', { signal: AbortSignal.timeout(5000) });
      up = true;
      await started;
      assert.equal(late.snapshot().loop, loop + 1);
    } finally {
      await late.stop();
    }
  });
});
