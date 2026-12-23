// The prediction game: its rules, then the whole thing over HTTP against a real Postgres. Like the
// API tests, that part needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { createApp } = require('../src/app');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');
const { BUCKETS, pointsFor } = require('../src/cricket/predictions.mjs');
const { JWT_SECRET, serve } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

test('the right range earns 10 points and the one next to it 3', () => {
  const earned = (runs) => ['low', 'mid', 'high'].map((bucket) => pointsFor(bucket, runs));
  for (const [runs, points] of [
    [0, [10, 3, 0]], [5, [10, 3, 0]],
    [6, [3, 10, 3]], [10, [3, 10, 3]],
    [11, [0, 3, 10]], [36, [0, 3, 10]],
  ]) assert.deepEqual(earned(runs), points, `${runs} runs`);
});

describe('Predictions', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let api;
  let loseNextScore = false; // makes the database "go away" while it saves the next over's points

  // Straight into the database, because hashing a password for each fan would be slow.
  let fansMade = 0;
  async function newFan() {
    fansMade += 1;
    const { rows: [{ id }] } = await pool.query(
      "INSERT INTO users (email, password_hash, name) VALUES ($1, 'none', $2) RETURNING id",
      [`fan${fansMade}@prediction-test.local`, `Fan ${fansMade}`]
    );
    return { id: Number(id), name: `Fan ${fansMade}`, token: jwt.sign({ sub: id }, JWT_SECRET) };
  }

  const nextOver = async () => (await api.call('GET', '/api/matches')).json.matches.find((m) => m.id === 'demo').nextOver;
  const predict = async (fan, bucket, over) => (
    api.call('POST', '/api/predictions', { token: fan.token, body: { matchId: 'demo', bucket, ...(over ?? await nextOver()) } })
  );
  const picksOf = async (fan) => (await api.call('GET', '/api/predictions?matchId=demo', { token: fan.token })).json.predictions;
  const leaderboard = async (fan) => (await api.call('GET', '/api/leaderboard', { token: fan?.token })).json;

  // Bowls until the current over is finished, and returns the engine's summary of it.
  // beforeBall runs before each ball.
  async function finishOver(beforeBall = () => {}) {
    let summary;
    runner.once('over_end', (e) => { summary = e; });
    while (!summary) {
      await beforeBall();
      await runner.bowlOne();
    }
    return summary;
  }

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    await pool.query("DELETE FROM users WHERE email LIKE '%@prediction-test.local'");
    // The runner's way into the database. When a test asks for it, the COMMIT that would save an
    // over's points fails, as if the connection had dropped.
    const shakyPool = {
      query: (...args) => pool.query(...args),
      connect: async () => {
        const client = await pool.connect();
        let failCommit = false;
        return {
          query: async (sql, params) => {
            if (sql === 'COMMIT' && failCommit) throw new Error('the connection dropped');
            if (sql.includes('UPDATE predictions') && loseNextScore) [failCommit, loseNextScore] = [true, false];
            return client.query(sql, params);
          },
          release: (err) => client.release(err),
        };
      },
    };
    runner = new MatchRunner({ pool: shakyPool, ctx: loadContext(), rng: mulberry32(3), keepLoops: 2 });
    api = await serve(createApp({ pool, runner, jwtSecret: JWT_SECRET }));
  });

  // Every test gets a match of its own and an empty leaderboard.
  beforeEach(async () => {
    await pool.query('DELETE FROM predictions');
    await runner.restartFromDatabase('Abandoned: test run');
  });

  after(async () => {
    api?.stop();
    await pool?.end();
  });

  test('the next over is open while this one is bowled, and locks at its first ball', async () => {
    const [early, late] = [await newFan(), await newFan()];
    assert.deepEqual(await nextOver(), { innings: 1, over: 0 }, 'before the first ball');
    const first = await predict(early, 'mid');
    assert.equal(first.status, 201);
    assert.deepEqual(first.json.prediction, { innings: 1, over: 0, bucket: 'mid', points: null, status: 'waiting' });
    const tooEarly = await predict(late, 'mid', { innings: 1, over: 1 });
    assert.deepEqual([tooEarly.status, tooEarly.json.error], [409, 'That over is not open yet']);

    await runner.bowlOne();
    const tooLate = await predict(late, 'mid', { innings: 1, over: 0 });
    assert.deepEqual([tooLate.status, tooLate.json.error], [409, 'Too late for that over']);
    await finishOver();
    assert.deepEqual(await nextOver(), { innings: 1, over: 1 });
    assert.equal((await predict(late, 'mid')).status, 201, 'still open between the two overs');
    await runner.bowlOne();
    assert.equal((await predict(early, 'mid', { innings: 1, over: 1 })).status, 409, 'locked again');
  });

  test('a fan gets one prediction per over, even if two arrive together', async () => {
    const fan = await newFan();
    const over = await nextOver();
    const both = await Promise.all([predict(fan, 'low', over), predict(fan, 'high', over)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await predict(fan, 'mid', over)).status, 409, 'no changing it later either');
    const kept = both.find((r) => r.status === 201).json.prediction;
    assert.deepEqual(await picksOf(fan), [kept]);
  });

  test('requests that make no sense are refused', async () => {
    const fan = await newFan();
    const good = { matchId: 'demo', innings: 1, over: 0, bucket: 'mid' };
    const send = async (body, token = fan.token) => (await api.call('POST', '/api/predictions', { token, body })).status;
    assert.equal(await send(good, null), 401);
    for (const bad of [{ bucket: 'huge' }, { bucket: undefined }, { over: '0' }, { over: 0.5 }, { innings: null }, { matchId: 7 }]) {
      assert.equal(await send({ ...good, ...bad }), 400, JSON.stringify(bad));
    }
    assert.equal(await send({ ...good, matchId: 'no-such-match' }), 404);
    assert.equal((await api.call('GET', '/api/predictions?matchId=demo')).status, 401);
    assert.equal((await api.call('GET', '/api/predictions', { token: fan.token })).status, 400);
    assert.deepEqual(await picksOf(fan), []);
  });

  test('the points are there as soon as the over\'s last ball is', async () => {
    const fans = [await newFan(), await newFan(), await newFan()];
    const picks = async () => Promise.all(fans.map(async (fan) => (await picksOf(fan))[0]));
    for (const [i, { id }] of BUCKETS.entries()) assert.equal((await predict(fans[i], id)).status, 201);

    const { runs } = await finishOver(async () => {
      assert.deepEqual((await picks()).map((p) => [p.points, p.status]), Array(3).fill([null, 'waiting']));
    });
    assert.deepEqual((await picks()).map((p) => [p.points, p.status]), BUCKETS.map((b) => [pointsFor(b.id, runs), 'scored']));
  });

  test('an over whose last ball could not be saved gives its points once, for the ball that counts', async () => {
    const fan = await newFan();
    await predict(fan, 'mid');
    loseNextScore = true;
    await assert.rejects(finishOver(), /the connection dropped/);
    assert.equal(loseNextScore, false, 'the points had been worked out');
    assert.deepEqual((await picksOf(fan)).map((p) => p.points), [null]);

    const { runs } = await finishOver();
    assert.deepEqual((await picksOf(fan)).map((p) => p.points), [pointsFor('mid', runs)]);
    assert.equal((await leaderboard(fan)).me.points, pointsFor('mid', runs));
  });

  test('the same over of the next match is a new prediction, and the old points stay', async () => {
    const fan = await newFan();
    await predict(fan, 'mid', { innings: 1, over: 0 });
    const { runs } = await finishOver();
    await runner.restartFromDatabase('Abandoned: test run');
    assert.deepEqual(await picksOf(fan), [], 'nothing predicted in this match yet');
    assert.equal((await predict(fan, 'low', { innings: 1, over: 0 })).status, 201);
    assert.deepEqual((await leaderboard(fan)).me, { rank: 1, points: pointsFor('mid', runs) });
  });

  test('over a whole match, each full over scores and the ones cut short do not count', async () => {
    const fan = await newFan();
    const scored = new Map(); // every full over, and what 'mid' earns for it
    const onOver = (e) => { if (e.complete) scored.set(`${e.innings}/${e.over}`, pointsFor('mid', e.runs)); };
    runner.on('over_end', onOver);
    let picked = null;
    while (!runner.state.finished) {
      const over = await nextOver();
      const key = over && `${over.innings}/${over.over}`;
      if (over && key !== picked) {
        assert.equal((await predict(fan, 'mid', over)).status, 201, key);
        picked = key;
      }
      await runner.bowlOne();
    }
    runner.off('over_end', onOver);
    assert.equal((await predict(fan, 'mid', { innings: 2, over: 5 })).status, 409, 'nothing is open after the match');

    const picks = await picksOf(fan);
    assert.deepEqual(
      picks.map((p) => [`${p.innings}/${p.over}`, p.points, p.status]),
      picks.map((p) => `${p.innings}/${p.over}`).map((key) => (scored.has(key) ? [key, scored.get(key), 'scored'] : [key, null, 'void']))
    );
    assert.equal(picks.filter((p) => p.status === 'scored').length, scored.size, 'no full over was missed');
    assert.ok(picks.some((p) => p.status === 'void'), 'this match has an over that was cut short');
    assert.equal((await leaderboard(fan)).me.points, [...scored.values()].reduce((sum, p) => sum + p, 0));
  });

  test('the leaderboard has the top 20, shares a rank between equals, and always shows your own', async () => {
    const fans = [];
    for (let i = 0; i < 24; i += 1) fans.push(await newFan());
    // Fan by fan 230, 220, 220, 200, 190 and so on down to 0, each in two overs.
    const points = fans.map((_, i) => (i === 2 ? 220 : 230 - i * 10));
    for (const [i, fan] of fans.entries()) {
      await pool.query(
        `INSERT INTO predictions (user_id, match_id, loop, innings, over_no, bucket, points)
         VALUES ($1, 'demo', 1, 1, 0, 'mid', $2), ($1, 'demo', 1, 1, 1, 'mid', $3)`,
        [fan.id, points[i], 0]
      );
    }
    const newcomer = await newFan();
    await predict(newcomer, 'mid');

    const { top, me } = await leaderboard();
    assert.equal(me, null, 'nobody is logged in');
    assert.equal(top.length, 20);
    assert.deepEqual(top.slice(0, 4), [
      { rank: 1, userId: fans[0].id, name: fans[0].name, points: 230 },
      { rank: 2, userId: fans[1].id, name: fans[1].name, points: 220 },
      { rank: 2, userId: fans[2].id, name: fans[2].name, points: 220 },
      { rank: 4, userId: fans[3].id, name: fans[3].name, points: 200 },
    ]);
    assert.deepEqual((await leaderboard(fans[23])).me, { rank: 24, points: 0 }, 'outside the top 20');
    assert.equal((await leaderboard(newcomer)).me, null, 'no over scored yet');
    assert.equal((await api.call('GET', '/api/leaderboard', { token: 'expired' })).status, 401);
  });
});
