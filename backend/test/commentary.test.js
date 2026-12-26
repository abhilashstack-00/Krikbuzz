// The AI's half of the commentary, from the end of an over to everyone's live feed. A function plays
// the AI, and everything else is real. Like the live feed tests, this needs TEST_DATABASE_URL and
// skips without it.

require('../src/env');
const { describe, test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const { Pool } = require('pg');
const { startCommentator } = require('../src/commentary/commentator');
const { describeBall } = require('../src/cricket/format');
const { mulberry32 } = require('../src/cricket/rng');
const { setup } = require('../src/db/setup');
const { createLiveFeed } = require('../src/realtime/liveFeed');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { waitFor, watchFeed } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

describe('AI commentary', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let server;
  let feed;
  let sockets;
  let asked; // what the AI was asked, in order
  let answer; // what it does with a request

  // Different for every ball, and without a number in it.
  const sentenceFor = (i) => `Bowled ${'very '.repeat(i)}well.`;
  const goodAnswer = ({ schema }) => (
    { sentences: Array.from({ length: schema.properties.sentences.minItems }, (_, i) => sentenceFor(i)) }
  );

  async function watch(query = '') {
    const { socket, messages } = await watchFeed(`ws://127.0.0.1:${server.address().port}/ws${query}`);
    sockets.push(socket);
    return messages;
  }

  // Bowls until an over ends, and returns its balls.
  async function bowlOver() {
    const balls = [];
    const keep = (ball) => balls.push(ball);
    let ended = false;
    runner.on('ball', keep);
    runner.once('over_end', () => { ended = true; });
    while (!ended) await runner.bowlOne();
    runner.off('ball', keep);
    return balls;
  }

  const newMatch = () => runner.restartFromDatabase('Abandoned: test run');
  const written = (messages) => messages.filter((m) => m.type === 'commentary' && 'ai' in m);

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    runner = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(3) });
    server = http.createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const commentary = new EventEmitter();
    feed = createLiveFeed({ server, pool, runner, chat: new EventEmitter(), commentary });
    startCommentator({
      pool, runner, commentary, isWatched: feed.isWatched,
      ask: async (request) => {
        asked.push(request);
        return answer(request);
      },
    });
  });

  beforeEach(async () => {
    sockets = [];
    asked = [];
    answer = goodAnswer;
    await newMatch();
  });

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    await waitFor(() => !feed.isWatched(), 'everyone to leave');
  });

  after(async () => {
    feed?.close();
    server?.close();
    await pool?.end();
  });

  test('after an over each of its balls gets a sentence, live and for whoever comes later', async () => {
    const messages = await watch();
    const balls = await bowlOver();
    await waitFor(() => written(messages).length === balls.length, 'the sentences');

    const plain = balls.map((ball) => describeBall(runner.ctx, ball));
    assert.deepEqual(
      written(messages),
      balls.map((ball, i) => ({ type: 'commentary', matchId: 'demo', seq: ball.seq, text: plain[i], ai: sentenceFor(i) }))
    );
    assert.equal(asked.length, 1);
    balls.forEach((ball, i) => assert.ok(asked[0].input.includes(`${plain[i]}: ${ball.how}`)));

    const [snapshot] = await watch();
    assert.deepEqual(snapshot.balls.map((b) => [b.commentary, b.ai]), plain.map((line, i) => [line, sentenceFor(i)]));
  });

  test('a sentence with a name or a number in it is left out, and so is one that is empty or far too long', async () => {
    const good = ' Played with soft hands. ';
    const bad = ['Menon drives it away.', 'Up goes Joel, and out.', 'That is 4 more.', '  ', 'On and on. '.repeat(20)];
    answer = (request) => ({ sentences: goodAnswer(request).sentences.map((_, i) => bad[i] ?? good) });
    const messages = await watch();
    const balls = await bowlOver();
    await waitFor(() => written(messages).length > 0, 'the good sentences');
    assert.deepEqual(written(messages).map((m) => [m.seq, m.ai]), balls.slice(bad.length).map((b) => [b.seq, good.trim()]));
  });

  test('a sentence that adds a place or an event to what the ball says is left out', async () => {
    // The third one uses the ball's own words, so there's nothing in it that the AI made up.
    answer = ({ input }) => {
      const how = input.split('\n').slice(1).map((line) => line.split(': ')[1]);
      return { sentences: how.map((words, i) => ['Straight to gully.', 'The umpire has a think.', `Now it's ${words}!`][i] ?? 'Played with soft hands.') };
    };
    const messages = await watch();
    const balls = await bowlOver();
    await waitFor(() => written(messages).length > 0, 'the good sentences');
    assert.deepEqual(written(messages).map((m) => m.seq), balls.slice(2).map((b) => b.seq));
    assert.equal(written(messages)[0].ai, `Now it's ${balls[2].how}!`);
  });

  test('sentences are only used when there is one for every ball', async (t) => {
    t.mock.method(console, 'error', () => {});
    answer = (request) => ({ sentences: ['One too many.', ...goodAnswer(request).sentences] });
    const messages = await watch();
    await bowlOver();
    answer = goodAnswer;
    const next = await bowlOver();
    await waitFor(() => written(messages).length >= next.length, 'the next over');
    assert.deepEqual(written(messages).map((m) => m.seq), next.map((b) => b.seq));
    assert.equal(console.error.mock.callCount(), 1);
  });

  test('an over that nobody watches costs no request, and whoever comes gets the last one written up', async () => {
    await bowlOver();
    const last = await bowlOver();
    assert.equal(asked.length, 0);

    const messages = await watch();
    await runner.bowlOne();
    await waitFor(() => written(messages).length === last.length, 'the sentences');
    assert.deepEqual(written(messages).map((m) => m.seq), last.map((b) => b.seq));
    await runner.bowlOne();
    assert.equal(asked.length, 1);
  });

  test('a tab in the background does not count as watching', async () => {
    await watch();
    sockets[0].send('hidden');
    await waitFor(() => !feed.isWatched(), 'the server to hear it');
    await bowlOver();
    assert.equal(asked.length, 0);
    sockets[0].send('visible');
    await waitFor(() => feed.isWatched(), 'the server to hear it');
    await runner.bowlOne();
    assert.equal(asked.length, 1);
  });

  for (const [problem, doNothing] of [['takes forever', () => new Promise(() => {})], ['has no answer', () => null]]) {
    test(`the match goes on when the AI ${problem}`, async () => {
      answer = doNothing;
      const messages = await watch();
      const balls = [...await bowlOver(), ...await bowlOver()];
      const lines = () => messages.filter((m) => m.type === 'commentary');
      await waitFor(() => lines().length === balls.length, 'the plain lines');
      assert.deepEqual(lines().map((m) => [m.seq, m.text]), balls.map((b) => [b.seq, describeBall(runner.ctx, b)]));
      assert.equal(asked.length, 2);
    });
  }

  test('the AI hears who bowls, and when a ball ends the innings or the match', async () => {
    await watch();
    let result;
    runner.once('match_end', (e) => { result = e.result.text; });
    while (!result) await bowlOver();

    const { name, bowl } = runner.ctx.players[(await firstBall()).bowler];
    assert.match(asked[0].input, new RegExp(`^Over 1 of 20, bowled by ${name} \\(${bowl.type}\\)\\.`));
    const endings = asked.map((r) => r.input.split('\n').at(-1)).filter((line) => line.startsWith('The last ball'));
    assert.deepEqual(endings, ['The last ball ends the innings.', `The last ball ends the match: ${result}.`]);
  });

  test('an over that is written up late is not told what happened after it', async () => {
    // Watched from the last ball of the match on, when the AI still has to hear about the over before.
    const inputs = [];
    const late = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(5) });
    startCommentator({
      pool, runner: late, commentary: new EventEmitter(), isWatched: () => late.snapshot().finished,
      ask: async ({ input }) => { inputs.push(input); return null; },
    });
    await late.restartFromDatabase('Abandoned: test run');
    while (!late.snapshot().finished) await late.bowlOne();
    assert.deepEqual(inputs.map((input) => input.includes('ends the match')), [false, true]);
  });

  const firstBall = async () => (await pool.query(
    "SELECT bowler FROM balls WHERE match_id = 'demo' AND loop = $1 ORDER BY seq LIMIT 1", [runner.state.loop]
  )).rows[0];

  test('an abandoned match leaves nothing behind for the next one', async () => {
    await bowlOver(); // still waiting, because nobody is watching
    await runner.bowlOne();
    await newMatch();
    await watch();
    const balls = await bowlOver();
    assert.deepEqual(asked.map((r) => r.schema.properties.sentences.minItems), [balls.length]);
  });

  test('someone who comes back ends up with the same commentary as someone who never left', async (t) => {
    const { connect } = await import('../../frontend/src/live/connection.js');
    const { applyMessage } = await import('../../frontend/src/live/matchState.js');
    const stayed = await watch();
    let match = null;
    const page = connect({
      url: `ws://127.0.0.1:${server.address().port}/ws?matchId=demo`,
      onMessage: (message) => { match = applyMessage(match, message); },
      onStatus: () => {},
    });
    t.after(() => page.close()); // even when this test fails, because the page never gives up
    await waitFor(() => match, 'the match');
    await runner.bowlOne();
    await runner.bowlOne();
    await waitFor(() => match.balls.filter((b) => b.commentary).length === 2, 'the first two balls');
    page.lost();
    await bowlOver();
    await waitFor(() => written(stayed).length > 0 && written(stayed).at(-1).seq === runner.snapshot().lastSeq, 'the sentences');

    page.retryNow();
    const [fresh] = await watch();
    await waitFor(() => match.balls.filter((b) => b.ai).length === fresh.balls.length, 'the sentences written in the meantime');
    const commentary = ({ balls }) => balls.map((b) => [b.seq, b.commentary, b.ai]);
    assert.deepEqual(commentary(match), commentary(fresh));
    page.close(); // before afterEach waits for everyone to leave
  });
});
