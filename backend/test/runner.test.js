// The match runner against a real Postgres: what becomes of the match when a connection breaks, and
// when a server starts or stops. Like the API tests, it needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const { setup } = require('../src/db/setup');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');

const DB_URL = process.env.TEST_DATABASE_URL;
const MAX_CONNECTIONS = 5;

describe('Match runner', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner; // a new one for each test, which has the match lock and is about to bowl its first ball
  let announced; // the balls it told everyone about, as seq numbers
  let tapped; // the connection that listenIn() changed

  const newRunner = (options) => new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(5), intervalMs: 5, keepLoops: 2, ...options });

  // Calls watch(sql) before each thing the runner says to the database, and after(sql) once it's done.
  function listenIn({ watch = () => {}, after: afterwards = () => {} }) {
    const client = runner.lockClient;
    const { query } = client;
    tapped = client;
    client.query = async (sql, params) => {
      watch(sql.trim());
      const result = await query.call(client, sql, params);
      await afterwards(sql.trim());
      return result;
    };
  }

  // Cuts the connection that holds the match lock, like a network problem would.
  async function cutConnection() {
    const lost = once(runner.lockClient, 'error');
    await pool.query('SELECT pg_terminate_backend($1)', [runner.lockClient.processID]);
    await lost;
  }

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: MAX_CONNECTIONS });
    await setup(pool);
  });

  beforeEach(async () => {
    runner = newRunner();
    await runner.tick();
    announced = [];
    runner.on('ball', (ball) => announced.push(ball.seq));
  });

  afterEach(async () => {
    await runner.stop();
    if (tapped) delete tapped.query; // the next test may get this connection from the pool
  });
  after(() => pool?.end());

  test('losing the connection that holds the match lock starts a new loop instead of crashing', async () => {
    const { loop } = runner.snapshot();
    await cutConnection();
    await runner.tick();
    assert.ok(runner.lockClient, 'the runner has the lock again');
    assert.equal(runner.snapshot().loop, loop + 1);
  });

  test('a ball that was saved just before the connection broke is never bowled again', async () => {
    const { loop, lastSeq } = runner.snapshot();
    listenIn({
      after: async (sql) => {
        if (sql !== 'COMMIT') return;
        await cutConnection();
        throw new Error('the connection broke');
      },
    });
    await runner.tick();
    assert.deepEqual(announced, [], 'the runner cannot know that it was saved');
    await runner.tick(); // starts a new loop from what's in the database
    await runner.tick();
    assert.deepEqual(announced, [lastSeq + 2]);
    const { rows } = await pool.query("SELECT seq, loop FROM balls WHERE match_id = 'demo' AND seq > $1 ORDER BY seq", [lastSeq]);
    assert.deepEqual(rows.map((r) => [Number(r.seq), r.loop]), [[lastSeq + 1, loop], [lastSeq + 2, loop + 1]]);
  });

  test('a ball does not wait for a free connection, however busy the database is', async () => {
    const others = await Promise.all(Array.from({ length: MAX_CONNECTIONS - 1 }, () => pool.connect()));
    await Promise.race([runner.tick(), sleep(2000)]);
    for (const client of others) client.release();
    assert.equal(announced.length, 1);
  });

  test('stopping halfway through a ball saves it first, and only then lets go of the match', async () => {
    await runner.start();
    const said = [];
    let stopping;
    listenIn({
      watch: (sql) => {
        said.push(sql.split(' ')[0]);
        if (said.at(-1) === 'INSERT') stopping = runner.stop();
      },
    });
    await once(runner, 'ball', { signal: AbortSignal.timeout(5000) });
    await stopping;
    assert.deepEqual(said, ['BEGIN', 'INSERT', 'UPDATE', 'COMMIT', 'SELECT'], 'the SELECT gives the lock back');
    assert.equal(announced.length, 1);
  });

  test('during a deploy, the new server waits until the old one has let go of the match', async () => {
    const newServer = newRunner();
    try {
      await newServer.tick();
      assert.equal(newServer.snapshot(), null);
      await runner.tick();
      const { loop, lastSeq } = runner.snapshot();
      await runner.stop();
      await newServer.tick();
      assert.deepEqual([newServer.snapshot().loop, newServer.snapshot().lastSeq], [loop + 1, lastSeq]);
    } finally {
      await newServer.stop();
    }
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
    const late = newRunner({ pool: slowPool });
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
