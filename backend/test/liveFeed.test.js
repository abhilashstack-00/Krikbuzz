// The live feed end to end: a real server, a real Postgres and real WebSocket clients. Like the
// API tests, it needs TEST_DATABASE_URL and skips without it.

require('../src/env');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { EventEmitter, once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const { WebSocket } = require('ws');
const { setup } = require('../src/db/setup');
const { createLiveFeed } = require('../src/realtime/liveFeed');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { mulberry32 } = require('../src/cricket/rng');
const { pointsFor } = require('../src/cricket/predictions.mjs');
const { buildScorecard } = require('../src/cricket/scorecard.mjs');
const { fromRow } = require('../src/db/balls');
const { waitFor, watchFeed } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

// Every ball in a list of messages, in the order it arrived, as seq numbers.
const seqs = (messages) => messages.flatMap((m) => (m.type === 'ball' ? [m.seq] : (m.balls ?? []).map((b) => b.seq)));
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// A cable between the page and the server that a test can cut, like a phone losing its signal.
async function createCable(port) {
  const ends = new Set();
  const cable = net.createServer((near) => {
    const far = net.connect(port, '127.0.0.1');
    for (const end of [near, far]) {
      ends.add(end);
      end.on('error', () => {});
      end.on('close', () => { ends.delete(end); near.destroy(); far.destroy(); });
    }
    near.pipe(far).pipe(near);
  }).listen(0, '127.0.0.1');
  await once(cable, 'listening');
  const cut = () => { for (const end of ends) end.destroy(); };
  return { port: cable.address().port, cut, remove: () => { cable.close(); cut(); } };
}

describe('Live feed', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let firstSeq; // the first ball this file bowled
  let main; // the server most of the tests share
  const servers = [];

  const latestSeq = () => runner.snapshot().lastSeq;

  async function bowl(balls) {
    for (let i = 0; i < balls; i += 1) {
      if (runner.state.finished) await runner.startLoop(runner.state.loop + 1);
      await runner.bowlOne();
    }
  }

  async function serve(options) {
    const server = http.createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const feed = createLiveFeed({ server, pool, runner, chat: new EventEmitter(), commentary: new EventEmitter(), ...options });
    servers.push({ server, feed });
    const { port } = server.address();
    return { server, feed, port, url: `ws://127.0.0.1:${port}/ws` };
  }

  const watch = (query = '', { url = main.url, ...options } = {}) => watchFeed(url + query, options);

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    // Skipping 1000 numbers makes it look as if older balls have been deleted, and lets the
    // tests ask for a seq from long ago even when the database is new.
    await pool.query("UPDATE matches SET last_seq = last_seq + 1000 WHERE id = 'demo'");
    runner = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(11), keepLoops: 3 });
    await runner.restartFromDatabase('Abandoned: test run');
    firstSeq = latestSeq() + 1;
    await bowl(15);
    main = await serve();
  });

  // Closing every server here means a test that fails halfway can't leave one running.
  after(async () => {
    for (const { server, feed } of servers) {
      feed.close();
      server.close();
    }
    await pool?.end();
  });

  test('a new visitor gets the match so far, then each ball with its commentary after it', async () => {
    const { socket, messages } = await watch();
    const last = latestSeq();
    await bowl(1);
    await waitFor(() => messages.length >= 3, 'the ball and its commentary');
    const [snapshot, ball, commentary] = messages;

    assert.equal(snapshot.type, 'snapshot');
    assert.equal(snapshot.seq, last);
    assert.deepEqual(seqs([snapshot]), range(last - 14, last));
    assert.equal(snapshot.match.loop, runner.snapshot().loop);
    const [{ battingTeam, striker, nonStriker }] = snapshot.balls;
    assert.equal(snapshot.match.players[striker], runner.ctx.players[striker].name);
    assert.deepEqual(snapshot.match.battingOrders[battingTeam].slice(0, 2), [striker, nonStriker], 'the openers bat first');
    assert.ok(snapshot.balls.every((b) => b.commentary), 'balls from the database come with their commentary');

    assert.deepEqual([ball.type, ball.seq, ball.commentary], ['ball', last + 1, undefined]);
    assert.deepEqual([commentary.type, commentary.seq], ['commentary', last + 1]);
    assert.ok(commentary.text);
    socket.close();
  });

  test('someone who comes back gets every ball they missed, one by one, before the live ones', async () => {
    const away = await watch();
    const last = latestSeq();
    away.socket.terminate();
    await bowl(10);

    const { socket, messages } = await watch(`?matchId=demo&since=${last}`);
    await waitFor(() => messages.length > 10, 'the missed balls');
    assert.deepEqual([messages[0].type, messages[0].seq, messages[0].missed], ['replay', last + 10, 10]);
    const missed = messages.slice(1, 11);
    assert.deepEqual(missed.map((m) => [m.type, m.seq]), range(last + 1, last + 10).map((seq) => ['ball', seq]));
    assert.ok(missed.every((ball) => ball.commentary));
    await bowl(1);
    await waitFor(() => seqs(messages).length > 10, 'the next live ball');
    assert.deepEqual(seqs(messages), range(last + 1, last + 11));
    socket.close();
  });

  test('someone whose missed balls have partly been deleted gets all the ones that are left', async () => {
    const { socket, messages } = await watch(`?since=${firstSeq - 5}`);
    await waitFor(() => seqs(messages).at(-1) === latestSeq(), 'the newest ball');
    assert.deepEqual(seqs(messages), range(firstSeq, latestSeq()));
    assert.equal(messages[0].missed, messages.length - 1);
    socket.close();
  });

  test('balls bowled while the server is reading the missed ones are not lost or doubled', async () => {
    const last = latestSeq();
    await bowl(3);
    // This pool bowls a ball just before and just after every read, the worst moments for one. Not
    // for the leaderboard, because the server also reads that when an over ends, and then two
    // balls would be bowled at once.
    const busyPool = {
      query: async (sql, params) => {
        if (sql.includes('FROM predictions')) return pool.query(sql, params);
        await bowl(1);
        const result = await pool.query(sql, params);
        await bowl(1);
        return result;
      },
    };
    const busy = await serve({ pool: busyPool });
    for (const query of [`?since=${last}`, '']) {
      const { socket, messages } = await watch(query, { url: busy.url });
      await waitFor(() => seqs(messages).at(-1) === latestSeq(), 'the newest ball');
      const got = seqs(messages);
      assert.ok(latestSeq() - messages[0].seq >= 5, 'some of them did land during the reads');
      assert.deepEqual(got, range(got[0], latestSeq()), query || 'a new visitor');
      if (query) assert.equal(got[0], last + 1);
      socket.close();
    }
  });

  test('a replay carries on into the next match', async () => {
    while (!runner.state.finished) await bowl(1);
    const last = latestSeq() - 5;
    const { loop } = runner.snapshot();
    await bowl(4); // starts the next loop
    const { socket, messages } = await watch(`?since=${last}`);
    await waitFor(() => messages.length > 9, 'the missed balls');
    const [replay, ...missed] = messages;
    assert.deepEqual(seqs(missed), range(last + 1, last + 9));
    assert.deepEqual([...new Set(missed.map((b) => b.loop))], [loop, loop + 1]);
    assert.equal(replay.match.loop, loop + 1);
    socket.close();
  });

  test('a since that makes no sense gets the whole match, like a new visitor', async () => {
    const cases = {
      'a ball that hasn\'t been bowled yet': latestSeq() + 50,
      'not a number': 'abc',
      'a negative number': -1,
      'nothing after the =': '',
    };
    for (const [name, since] of Object.entries(cases)) {
      const { socket, messages: [message] } = await watch(`?since=${since}`);
      assert.equal(message.type, 'snapshot', name);
      assert.ok(message.balls.every((b) => b.loop === runner.snapshot().loop), name);
      socket.close();
    }
  });

  test('a match that does not exist is refused', async () => {
    const socket = new WebSocket(`${main.url}?matchId=no-such-match`);
    assert.equal((await once(socket, 'close'))[0], 1008);
  });

  test('50 people all get every ball in well under a second', async () => {
    const delays = [];
    const crowd = await Promise.all(Array.from({ length: 50 }, () => watch()));
    for (const { socket } of crowd) {
      socket.on('message', (data) => {
        const message = JSON.parse(data);
        if (message.type === 'ball') delays.push(Date.now() - message.bowledAt);
      });
    }
    const last = latestSeq();
    await bowl(6);
    await waitFor(() => delays.length === 300, '6 balls for each of 50 people');
    for (const { socket, messages } of crowd) {
      assert.deepEqual(seqs(messages.slice(1)), range(last + 1, last + 6));
      socket.close();
    }
    assert.ok(Math.max(...delays) < 1000, `the slowest took ${Math.max(...delays)} ms`);
  });

  // Bowls until an over is finished, and returns the engine's summary of it.
  async function finishOver() {
    let summary;
    runner.once('over_end', (e) => { summary = e; });
    while (!summary) await bowl(1);
    return summary;
  }

  test('the leaderboard comes with the match, and again after each full over', async () => {
    await runner.restartFromDatabase('Abandoned: test run');
    await pool.query('DELETE FROM predictions');
    const { rows: [fan] } = await pool.query(
      `INSERT INTO predictions (user_id, match_id, loop, innings, over_no, bucket)
       SELECT id, 'demo', $1, 1, 0, '6-10' FROM users WHERE role = 'fan' LIMIT 1
       RETURNING user_id AS id, (SELECT name FROM users WHERE id = user_id) AS name`,
      [runner.snapshot().loop]
    );
    const { socket, messages } = await watch();
    assert.deepEqual(messages[0].leaderboard, []);

    const { runs } = await finishOver();
    const news = () => messages.filter((m) => m.type === 'leaderboard');
    await waitFor(() => news().length > 0, 'the new leaderboard');
    const top = [{ rank: 1, userId: Number(fan.id), name: fan.name, points: pointsFor('6-10', runs) }];
    assert.deepEqual(news().map((m) => m.leaderboard), [top]);
    const late = await watch();
    assert.deepEqual(late.messages[0].leaderboard, top);
    socket.close();
    late.socket.close();
  });

  test('a leaderboard that cannot be read does not stop the match', async (t) => {
    let broken = false;
    t.after(() => { broken = false; });
    const flakyPool = {
      query: async (sql, params) => {
        if (broken && sql.includes('FROM predictions')) throw new Error('the database is too busy');
        return pool.query(sql, params);
      },
    };
    const flaky = await serve({ pool: flakyPool });
    const { socket, messages } = await watch('', { url: flaky.url });
    broken = true;
    await finishOver();
    await bowl(1);
    await waitFor(() => seqs(messages).at(-1) === latestSeq(), 'the next ball');
    assert.ok(!messages.some((m) => m.type === 'leaderboard'));
    socket.close();
  });

  test('a client that sends rubbish is cut off, and everyone else carries on', async (t) => {
    // The test runner hides a crash that another connection's message causes, so look for one.
    const crashes = [];
    const onCrash = (err) => crashes.push(err.message);
    process.on('uncaughtException', onCrash);
    t.after(() => process.off('uncaughtException', onCrash));

    const good = await watch();
    const bad = await watch();
    bad.socket.send('x'.repeat(5000));
    const [code] = await once(bad.socket, 'close');
    assert.equal(code, 1009, 'message too big');
    const last = latestSeq();
    await bowl(1);
    await waitFor(() => seqs(good.messages).at(-1) === last + 1, 'the next ball');
    assert.deepEqual(crashes, []);
    good.socket.close();
  });

  test('a connection that has gone quiet is dropped, and a healthy one is kept', async () => {
    const quick = await serve({ heartbeatMs: 100 });
    const healthy = await watch('', { url: quick.url });
    const dead = await watch('', { url: quick.url, autoPong: false });
    await once(dead.socket, 'close', { signal: AbortSignal.timeout(3000) });
    await sleep(300);
    assert.equal(healthy.socket.readyState, WebSocket.OPEN);
    assert.ok(healthy.messages.some((m) => m.type === 'heartbeat'));
    healthy.socket.close();
  });

  test('the server can stop while people are watching, even one who never answers', async () => {
    const stopping = await serve();
    const { socket } = await watch('', { url: stopping.url });
    // Opens the feed by hand and then ignores everything the server says.
    const mute = net.connect(stopping.port, '127.0.0.1');
    mute.on('error', () => {});
    mute.write('GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\n\r\n');
    await once(mute, 'data');

    const told = once(socket, 'close', { signal: AbortSignal.timeout(4000) });
    stopping.feed.close();
    stopping.server.close();
    assert.equal((await told)[0], 1012, 'the reason is "service restart"');
    await once(stopping.server, 'close', { signal: AbortSignal.timeout(4000) });
  });

  test('the page has the whole match after losing its connection again and again', async (t) => {
    const { connect } = await import('../../frontend/src/live/connection.js');
    const { applyMessage } = await import('../../frontend/src/live/matchState.js');
    const cable = await createCable(main.port);
    const catchUps = [];
    let match = null;
    let status;
    const page = connect({
      url: `ws://127.0.0.1:${cable.port}/ws?matchId=demo`,
      onMessage: (message) => {
        if (message.type === 'snapshot' || message.type === 'replay') catchUps.push(message.type);
        match = applyMessage(match, message);
      },
      onStatus: (next) => { status = next; },
    });
    // Even when this test fails. The page never gives up, so it would keep the tests running.
    t.after(() => { page.close(); cable.remove(); });
    for (let i = 0; i < 6; i += 1) {
      await waitFor(() => status === 'live', 'the page to be live');
      await bowl(2);
      cable.cut();
      await waitFor(() => status === 'reconnecting', 'the page to notice');
      await bowl(4);
      page.retryNow(); // what the page does when the browser says it's back online
      await bowl(2);
    }
    await waitFor(() => match.balls.at(-1)?.seq === latestSeq(), 'the newest ball');
    assert.deepEqual(catchUps, ['snapshot', 'replay', 'replay', 'replay', 'replay', 'replay', 'replay']);

    const { rows } = await pool.query("SELECT * FROM balls WHERE match_id = 'demo' AND loop = $1 ORDER BY seq", [runner.snapshot().loop]);
    assert.deepEqual(match.balls.map((b) => b.seq), rows.map((r) => Number(r.seq)));
    assert.deepEqual(buildScorecard(match.balls), buildScorecard(rows.map(fromRow)), 'the page and the server agree on the score');
    assert.ok(match.balls.every((b) => b.commentary));
  });
});
