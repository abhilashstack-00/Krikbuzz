// The summary of an innings, from its last ball to everyone's page. A function plays the AI, and
// everything else is real. Like the live feed tests, this needs TEST_DATABASE_URL and skips without it.
// What the summary is made from is checked in ask.test.js.

require('../src/env');
const { describe, test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const { Pool } = require('pg');
const { inningsFacts, readMatch } = require('../src/ask/facts');
const { startSummarizer, sumUp } = require('../src/commentary/summarizer');
const { mulberry32 } = require('../src/cricket/rng');
const { setup } = require('../src/db/setup');
const { createLiveFeed } = require('../src/realtime/liveFeed');
const { MatchRunner } = require('../src/sim/runner');
const { loadContext } = require('../src/seed');
const { waitFor, watchFeed } = require('./helpers');

const DB_URL = process.env.TEST_DATABASE_URL;

describe('The summary of an innings', { skip: !DB_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let server;
  let feed;
  let sockets;
  let asked; // what the AI was asked, in order
  let answer; // what it does with a request

  async function watch(query = '') {
    const { socket, messages } = await watchFeed(`ws://127.0.0.1:${server.address().port}/ws${query}`);
    sockets.push(socket);
    return messages;
  }

  async function playInnings() {
    let ended = false;
    runner.once('innings_end', () => { ended = true; });
    while (!ended) await runner.bowlOne();
  }

  const newMatch = () => runner.restartFromDatabase('Abandoned: test run');
  const summariesIn = (messages) => messages.filter((m) => m.type === 'innings_summary');
  const loop = () => runner.snapshot().loop;

  before(async () => {
    pool = new Pool({ connectionString: DB_URL, max: 5 });
    await setup(pool);
    runner = new MatchRunner({ pool, ctx: loadContext(), rng: mulberry32(3) });
    server = http.createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const commentary = new EventEmitter();
    feed = createLiveFeed({ server, pool, runner, chat: new EventEmitter(), commentary });
    startSummarizer({
      pool, runner, commentary, isWatched: feed.isWatched,
      write: async (request) => {
        asked.push(request);
        return answer(request);
      },
    });
  });

  beforeEach(async (t) => {
    t.mock.method(console, 'error', () => {});
    sockets = [];
    asked = [];
    answer = () => ({ highlights: [4, 1, 3], text: ' They got off to a good start. ' });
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

  test('everyone gets it after the last ball, and so does whoever comes later', async () => {
    const messages = await watch();
    const written = [];
    for (const innings of [1, 2]) {
      await playInnings();
      await waitFor(() => summariesIn(messages).length === innings, 'the summary');
      const { course, highlights } = inningsFacts(await readMatch(pool, 'demo'), innings);
      assert.equal(asked[innings - 1].input, `${course.join('\n')}\n\n${highlights.map((h, i) => `${i + 1}. ${h}`).join('\n')}`);
      written.push({ innings, text: 'They got off to a good start.', highlights: [highlights[3], highlights[0], highlights[2]] });
    }
    assert.deepEqual(summariesIn(messages), written.map((w) => ({ type: 'innings_summary', matchId: 'demo', loop: loop(), ...w })));

    const [snapshot] = await watch();
    const [replay] = await watch(`?matchId=demo&since=${snapshot.seq - 3}`);
    assert.equal(replay.type, 'replay');
    assert.deepEqual([snapshot.match.inningsSummaries, replay.match.inningsSummaries], [written, written]);
    await newMatch();
    assert.deepEqual((await watch())[0].match.inningsSummaries, [], 'the next match starts without any');
  });

  test('the AI can only choose from the facts, and a text that adds something to them is left out', async () => {
    await playInnings();
    const match = await readMatch(pool, 'demo');
    const { course, highlights } = inningsFacts(match, 1);
    const firstThree = highlights.slice(0, 3);
    const nobody = Object.values(match.players).find(({ name }) => !highlights.join().includes(name.split(' ').at(-1)));
    const summaryFor = (said) => sumUp(async () => said, match, 1);

    const text = course.join(' ');
    assert.deepEqual(await summaryFor({ highlights: [2, 5, 1], text }), { text, highlights: [highlights[1], highlights[4], highlights[0]] });
    for (const madeUp of ['They made 999.', `${nobody.name} was the star.`, '  ', 'On and on. '.repeat(50)]) {
      assert.deepEqual(await summaryFor({ highlights: [1, 2, 4], text: madeUp }), { text: null, highlights: [highlights[0], highlights[1], highlights[3]] }, madeUp);
    }
    for (const choice of [[1, 1, 2], [0, 1, 2], [1, 2, highlights.length + 1]]) {
      assert.deepEqual(await summaryFor({ highlights: choice, text }), { text, highlights: firstThree }, String(choice));
    }
    assert.deepEqual(await summaryFor(null), { text: null, highlights: firstThree }, 'no AI had an answer');
  });

  test('an innings that nobody watches costs no request, and whoever comes gets its summary', async () => {
    await playInnings();
    await runner.bowlOne();
    assert.equal(asked.length, 0);
    const messages = await watch();
    await runner.bowlOne();
    await waitFor(() => summariesIn(messages).length === 1, 'the summary');
    assert.equal(summariesIn(messages)[0].innings, 1);
    await runner.bowlOne();
    assert.equal(asked.length, 1);

    // And when a match is cut short, there's nobody left to tell.
    for (const socket of sockets) socket.close();
    await waitFor(() => !feed.isWatched(), 'them to leave');
    await playInnings();
    await newMatch();
    await watch();
    await runner.bowlOne();
    assert.equal(asked.length, 1);
  });

  test('an answer that takes long holds nothing up, and stays with its own match', async () => {
    const messages = await watch();
    let finish;
    answer = () => new Promise((resolve) => { finish = resolve; });
    await playInnings();
    await runner.bowlOne();
    await waitFor(() => finish && messages.at(-1).seq === runner.snapshot().lastSeq, 'the next ball');
    const itsOwn = loop();
    await newMatch();
    finish({ highlights: [1, 2, 3], text: 'It went on for long.' });
    await waitFor(() => summariesIn(messages).length === 1, 'the summary');
    assert.equal(summariesIn(messages)[0].loop, itsOwn);
    assert.deepEqual((await watch())[0].match.inningsSummaries, []);
  });
});
