// The prediction game: its rules, then the whole thing over HTTP against a real Postgres. Like the
// API tests, that part needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { createApp } = require('../src/app');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');
const { BUCKETS, pointsFor } = require('../src/cricket/predictions.mjs');
const { JWT_SECRET, serve, newFan: addFan } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

test('the right range earns 10 points and the one next to it 3', () => {
  const earned = (runs) => ['0-5', '6-10', '11+'].map((bucket) => pointsFor(bucket, runs));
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

  const newFan = () => addFan(pool, 'prediction-test.local');
  const nextOver = async () => (await api.call('GET', '/api/matches')).json.matches.find((m) => m.id === 'demo').nextOver;
  const predict = async (fan, bucket, over) => (
    api.call('POST', '/api/matches/demo/predictions', { token: fan.token, body: { bucket, ...(over ?? await nextOver()) } })
  );
  const picksOf = async (fan) => (await api.call('GET', '/api/matches/demo/predictions', { token: fan.token })).json.predictions;
  const leaderboard = async (fan) => (await api.call('GET', '/api/matches/demo/leaderboard', { token: fan?.token })).json;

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
    const first = await predict(early, '6-10');
    assert.equal(first.status, 201);
    assert.deepEqual(first.json.prediction, { innings: 1, over: 0, bucket: '6-10', points: null, status: 'waiting' });
    const tooEarly = await predict(late, '6-10', { innings: 1, over: 1 });
    assert.deepEqual([tooEarly.status, tooEarly.json.error], [409, 'That over is not open yet']);

    await runner.bowlOne();
    const tooLate = await predict(late, '6-10', { innings: 1, over: 0 });
    assert.deepEqual([tooLate.status, tooLate.json.error], [409, 'Too late for that over']);
    await finishOver();
    assert.deepEqual(await nextOver(), { innings: 1, over: 1 });
    assert.equal((await predict(late, '6-10')).status, 201, 'still open between the two overs');
    await runner.bowlOne();
    assert.equal((await predict(early, '6-10', { innings: 1, over: 1 })).status, 409, 'locked again');
  });

  test('a fan gets one prediction per over, even if two arrive together', async () => {
    const fan = await newFan();
    const over = await nextOver();
    const both = await Promise.all([predict(fan, '0-5', over), predict(fan, '11+', over)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await predict(fan, '6-10', over)).status, 409, 'no changing it later either');
    const kept = both.find((r) => r.status === 201).json.prediction;
    assert.deepEqual(await picksOf(fan), [kept]);
  });

  test('requests that make no sense are refused', async () => {
    const fan = await newFan();
    const good = { innings: 1, over: 0, bucket: '6-10' };
    const send = async (body, { token = fan.token, match = 'demo' } = {}) => (
      (await api.call('POST', `/api/matches/${match}/predictions`, { token, body })).status
    );
    assert.equal(await send(good, { token: null }), 401);
    for (const bad of [{ bucket: '0-6' }, { bucket: undefined }, { over: '0' }, { over: 0.5 }, { innings: null }]) {
      assert.equal(await send({ ...good, ...bad }), 400, JSON.stringify(bad));
    }
    assert.equal(await send(good, { match: 'no-such-match' }), 404);
    assert.equal((await api.call('GET', '/api/matches/demo/predictions')).status, 401);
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
    await predict(fan, '6-10');
    loseNextScore = true;
    await assert.rejects(finishOver(), /the connection dropped/);
    assert.equal(loseNextScore, false, 'the points had been worked out');
    assert.deepEqual((await picksOf(fan)).map((p) => p.points), [null]);

    const { runs } = await finishOver();
    assert.deepEqual((await picksOf(fan)).map((p) => p.points), [pointsFor('6-10', runs)]);
    assert.equal((await leaderboard(fan)).me.points, pointsFor('6-10', runs));
  });

  test('the same over of the next match is a new prediction, and the old points stay', async () => {
    const fan = await newFan();
    await predict(fan, '6-10', { innings: 1, over: 0 });
    const { runs } = await finishOver();
    await runner.restartFromDatabase('Abandoned: test run');
    assert.deepEqual(await picksOf(fan), [], 'nothing predicted in this match yet');
    assert.equal((await predict(fan, '0-5', { innings: 1, over: 0 })).status, 201);
    assert.deepEqual((await leaderboard(fan)).me, { rank: 1, points: pointsFor('6-10', runs) });
  });

  test('over a whole match, each full over scores and the ones cut short do not count', async () => {
    runner.rng = mulberry32(16); // a short match, in which both innings end in the middle of an over
    await runner.restartFromDatabase('Abandoned: test run');
    const fan = await newFan();
    const scored = new Map(); // every full over, and what '6-10' earns for it
    const onOver = (e) => { if (e.complete) scored.set(`${e.innings}/${e.over}`, pointsFor('6-10', e.runs)); };
    runner.on('over_end', onOver);
    let picked = null;
    while (!runner.state.finished) {
      const over = await nextOver();
      const key = over && `${over.innings}/${over.over}`;
      if (over && key !== picked) {
        assert.equal((await predict(fan, '6-10', over)).status, 201, key);
        picked = key;
      }
      await runner.bowlOne();
    }
    runner.off('over_end', onOver);
    assert.equal((await predict(fan, '6-10', { innings: 2, over: 5 })).status, 409, 'nothing is open after the match');

    const picks = await picksOf(fan);
    assert.deepEqual(
      picks.map((p) => [`${p.innings}/${p.over}`, p.points, p.status]),
      picks.map((p) => `${p.innings}/${p.over}`).map((key) => (scored.has(key) ? [key, scored.get(key), 'scored'] : [key, null, 'void']))
    );
    assert.equal(picks.filter((p) => p.status === 'scored').length, scored.size, 'no full over was missed');
    assert.equal(picks.filter((p) => p.status === 'void').length, 4, 'each innings has an over that was cut short, and one after it that never began');
    assert.equal((await leaderboard(fan)).me.points, [...scored.values()].reduce((sum, p) => sum + p, 0));
  });

  test('the leaderboard has the top 100, shares a rank between equals, and always shows your own', async () => {
    const fans = [];
    for (let i = 0; i < 104; i += 1) fans.push(await newFan());
    // Fan by fan 1030, 1020, 1020, 1000, 990 and so on down to 0, each in two overs.
    const points = fans.map((_, i) => (i === 2 ? 1020 : 1030 - i * 10));
    for (const [i, fan] of fans.entries()) {
      await pool.query(
        `INSERT INTO predictions (user_id, match_id, loop, innings, over_no, bucket, points)
         VALUES ($1, 'demo', 1, 1, 0, '6-10', $2), ($1, 'demo', 1, 1, 1, '6-10', $3)`,
        [fan.id, points[i], 0]
      );
    }
    const newcomer = await newFan();
    await predict(newcomer, '6-10');

    const { leaderboard: top, me } = await leaderboard();
    assert.equal(me, null, 'nobody is logged in');
    assert.equal(top.length, 100);
    assert.deepEqual(top.slice(0, 4), [
      { rank: 1, userId: fans[0].id, name: fans[0].name, points: 1030 },
      { rank: 2, userId: fans[1].id, name: fans[1].name, points: 1020 },
      { rank: 2, userId: fans[2].id, name: fans[2].name, points: 1020 },
      { rank: 4, userId: fans[3].id, name: fans[3].name, points: 1000 },
    ]);
    assert.deepEqual((await leaderboard(fans[103])).me, { rank: 104, points: 0 }, 'outside the top 100');
    assert.equal((await leaderboard(newcomer)).me, null, 'no over scored yet');
    assert.equal((await api.call('GET', '/api/matches/demo/leaderboard', { token: 'expired' })).status, 401);
  });

  test('a database with the old names for the ranges is brought up to date', async () => {
    const fan = await newFan();
    await pool.query('ALTER TABLE predictions DROP CONSTRAINT predictions_bucket_check');
    await pool.query(
      `INSERT INTO predictions (user_id, match_id, loop, innings, over_no, bucket, points)
       SELECT $1, 'demo', 1, 1, * FROM (VALUES (0, 'low', 10), (1, 'mid', 3), (2, 'high', NULL), (3, '0-5', 0)) AS old`,
      [fan.id]
    );
    await setup(pool);
    await setup(pool); // every deploy runs it again
    const { rows } = await pool.query('SELECT bucket, points FROM predictions WHERE user_id = $1 ORDER BY over_no', [fan.id]);
    assert.deepEqual(rows.map((r) => [r.bucket, r.points]), [['0-5', 10], ['6-10', 3], ['11+', null], ['0-5', 0]]);
    await assert.rejects(pool.query("UPDATE predictions SET bucket = 'low' WHERE user_id = $1", [fan.id]), /predictions_bucket_check/);
  });
});
