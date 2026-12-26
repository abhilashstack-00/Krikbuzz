// Ask the match: the facts, what the AI may do with a question, and what happens to its answer. The
// tests use stand-ins for both AIs. The ones that go through the API need TEST_DATABASE_URL.

require('../src/env');
const { describe, test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const { createApp } = require('../src/app');
const { createAnswerer } = require('../src/ask/answerer');
const { TOPICS, factsFor, inningsFacts } = require('../src/ask/facts');
const { createQuestionReader } = require('../src/ask/questionReader');
const { bowl, newMatchState } = require('../src/cricket/engine');
const { mulberry32 } = require('../src/cricket/rng');
const { buildScorecard, oversText } = require('../src/cricket/scorecard.mjs');
const { summary } = require('../src/db/matches');
const { setup } = require('../src/db/setup');
const { loadContext, readSeed } = require('../src/seed');
const { MatchRunner } = require('../src/sim/runner');
const { JWT_SECRET, serve } = require('./helpers');

const ctx = loadContext();
const TEAMS = readSeed('teams.json').teams;
const PLAYERS = Object.fromEntries(TEAMS.flatMap((t) => t.players.map(({ id, name }) => [id, { id, name, team: t.id }])));

// What readMatch() gives for a match that has had these balls.
function matchWith(balls, { battingFirst = 'hhk', result = null } = {}) {
  const m = {
    id: 'demo', home_team: 'ccy', away_team: 'hhk', venue: 'Harbour Park', overs_per_innings: 20, last_seq: balls.length,
    toss_winner: battingFirst, toss_decision: 'bat', batting_first: battingFirst, finished_at: result && new Date(), result_text: result,
  };
  const teams = new Map(TEAMS.map(({ id, name }) => [id, { id, name }]));
  const innings = buildScorecard(balls);
  return { ...summary({ m, teams, balls }, innings), teams: Object.fromEntries(teams), players: PLAYERS, balls, innings };
}

// "hhk-01" becomes "Tenzin Lama", and so on. Each ball is the over and ball, the striker, the other
// batter, the bowler, and what happened.
let seq = 0;
const ball = (innings, at, striker, nonStriker, bowler, what = {}) => {
  const [over, number] = at.split('.').map(Number);
  seq += 1;
  return {
    seq, innings, over, ball: number, battingTeam: striker.slice(0, 3), striker, nonStriker, bowler,
    batRuns: 0, extras: 0, extraType: null, isLegal: true, wicketKind: null, dismissed: null, how: 'full and straight', ...what,
  };
};
const FIRST_INNINGS = [
  ball(1, '0.1', 'hhk-01', 'hhk-02', 'ccy-08', { batRuns: 4 }),
  ball(1, '0.2', 'hhk-01', 'hhk-02', 'ccy-08', { batRuns: 1 }),
  ball(1, '0.3', 'hhk-02', 'hhk-01', 'ccy-08', { extras: 1, extraType: 'wide', isLegal: false }),
  ball(1, '0.3', 'hhk-02', 'hhk-01', 'ccy-08', { batRuns: 6 }),
  ball(1, '0.4', 'hhk-02', 'hhk-01', 'ccy-08', { wicketKind: 'caught', dismissed: 'hhk-02', how: 'slower ball, chipped to mid-off' }),
  ball(1, '0.5', 'hhk-03', 'hhk-01', 'ccy-08'),
  ball(1, '0.6', 'hhk-03', 'hhk-01', 'ccy-08', { batRuns: 1 }),
  ball(1, '1.1', 'hhk-03', 'hhk-01', 'ccy-09', { batRuns: 2 }),
];
const facts = (balls, topic, { players = [], over = 'last', ...options } = {}) => (
  factsFor(matchWith(balls, options), { topics: [topic], players, over })
);

test('the facts after eight balls', () => {
  assert.deepEqual(facts(FIRST_INNINGS, 'score'), [
    'Highland Hawks are 15 for 1 after 1.1 overs, a run rate of 12.86 an over.',
    'Highland Hawks have 113 balls left, which is 18.5 overs.',
    'Highland Hawks are batting first, so there is no target yet and nobody is ahead.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'batters'), [
    'Most runs in the match: Rohan Bhattarai with 6 runs off 2 balls.',
    'The top scorers for Highland Hawks: Rohan Bhattarai with 6 runs off 2 balls, Tenzin Lama with 5 runs off 2 balls, Daniel Marak with 3 runs off 3 balls.',
    'Batters with a fifty (50 runs or more): nobody yet.',
    'Batters with a century (100 runs or more): nobody yet.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'bowlers'), [
    'Most wickets in the match: Vishnu Raghavan with 1 wicket for 13 runs in 1.0 overs.',
    'The best bowlers for Coastal Cyclones: Vishnu Raghavan with 1 wicket for 13 runs in 1.0 overs, Imran Sheikh with 0 wickets for 2 runs in 0.1 overs.',
    'The most runs given away: Vishnu Raghavan with 1 wicket for 13 runs in 1.0 overs.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'player', { players: ['hhk-02', 'ccy-08'] }), [
    'Rohan Bhattarai plays for Highland Hawks.',
    'Rohan Bhattarai has scored 6 runs off 2 balls, with 0 fours and 1 six, a strike rate of 300, and is out.',
    'How Rohan Bhattarai got out: caught off Vishnu Raghavan, slower ball, chipped to mid-off.',
    "Rohan Bhattarai hasn't bowled in this match.",
    'Vishnu Raghavan plays for Coastal Cyclones.',
    "Vishnu Raghavan hasn't batted in this match.",
    'Vishnu Raghavan has bowled 1.0 overs and taken 1 wicket for 13 runs, 13.00 an over, with 2 dot balls, 1 wide and 0 no-balls.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'player'), ["The player in the question isn't in either team, or it isn't clear who is meant."]);
  assert.deepEqual(facts(FIRST_INNINGS, 'boundaries'), [
    'The whole match has had 2 boundaries: 1 four and 1 six.',
    'Highland Hawks have hit 2 boundaries: 1 four and 1 six.',
    'Most sixes: Rohan Bhattarai (1).',
    'Most fours: Tenzin Lama (1).',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'extras'), [
    'The whole match has had 1 extra: 1 wide and 0 no-balls.',
    'Coastal Cyclones have bowled 1 extra: 1 wide and 0 no-balls.',
    'Most wides: Vishnu Raghavan (1).',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'big_overs'), [
    'Most runs in an over: 13, made by Highland Hawks in over 1, bowled by Vishnu Raghavan of Coastal Cyclones.',
    'Second most runs in an over: 2, made by Highland Hawks in over 2, bowled by Imran Sheikh of Coastal Cyclones.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'wickets'), [
    'The last wicket to fall was wicket 1 of Highland Hawks: Rohan Bhattarai, out for 6 off 2 balls. It fell in over 1 (ball 0.4), with the score on 12. How Rohan Bhattarai got out: caught off Vishnu Raghavan, slower ball, chipped to mid-off.',
  ]);
  assert.deepEqual(facts(FIRST_INNINGS, 'now'), [
    'Batting now: Tenzin Lama with 5 runs off 2 balls, Daniel Marak with 3 runs off 3 balls.',
    'Daniel Marak is on strike.',
    'Bowling now: Imran Sheikh with 0 wickets for 2 runs in 0.1 overs.',
    'The partnership: 3 runs off 3 balls.',
    'The last ball: Sheikh to Marak, 2 runs, full and straight.',
  ]);
});

test('a wide is not a ball faced, and the batters change ends after an over', () => {
  const wide = ball(1, '1.2', 'hhk-03', 'hhk-01', 'ccy-09', { extras: 1, extraType: 'wide', isLegal: false });
  assert.equal(facts([...FIRST_INNINGS, wide], 'now')[3], 'The partnership: 4 runs off 3 balls.');
  // Marak took a single off the last ball of the over, so Marak faces the next one as well.
  assert.deepEqual(facts(FIRST_INNINGS.slice(0, 7), 'now').slice(1, 3), [
    'Daniel Marak is on strike.',
    'The over has just ended. It was bowled by Vishnu Raghavan with 1 wicket for 13 runs in 1.0 overs.',
  ]);
});

test('the best economy and strike rate are for those who have bowled or faced enough', () => {
  // Two overs of dots from Raghavan to Lama, and two overs of singles from Sheikh to Bhattarai.
  const fourOvers = Array.from({ length: 24 }, (_, i) => {
    const over = Math.floor(i / 6);
    const [striker, other, bowler] = over % 2 ? ['hhk-02', 'hhk-01', 'ccy-09'] : ['hhk-01', 'hhk-02', 'ccy-08'];
    return ball(1, `${over}.${(i % 6) + 1}`, striker, other, bowler, { batRuns: over % 2 });
  });
  assert.equal(
    facts(fourOvers, 'bowlers').at(-2),
    'The best economy, among bowlers with 2 overs or more: 0.00 an over, Vishnu Raghavan with 0 wickets for 0 runs in 2.0 overs.'
  );
  assert.equal(
    facts(fourOvers, 'batters').at(-3),
    'The best strike rate, among batters who have faced 10 balls or more: 100, Rohan Bhattarai with 12 runs off 12 balls.'
  );
});

test('the last 5 overs', () => {
  // Over 1 has 1 run, over 2 has 2, and so on. The first ball of over 6 gets someone out.
  const overs = (n) => Array.from({ length: n * 6 }, (_, i) => {
    const over = Math.floor(i / 6);
    const what = i % 6 === 1 ? { batRuns: over + 1 } : i === 30 ? { wicketKind: 'bowled', dismissed: 'hhk-01' } : {};
    return ball(1, `${over}.${(i % 6) + 1}`, i <= 30 ? 'hhk-01' : 'hhk-03', 'hhk-02', 'ccy-08', what);
  });
  assert.equal(facts(overs(4), 'score').length, 3, 'nothing about it yet');
  const said = 'In the last 5 full overs, which are overs 2 to 6, Highland Hawks made 20 runs and lost 1 wicket.';
  assert.equal(facts(overs(6), 'score')[1], said);
  assert.equal(facts([...overs(6), ball(1, '6.1', 'hhk-03', 'hhk-02', 'ccy-09', { batRuns: 6 })], 'score')[1], said);
  // The chase needs 5 overs of its own first.
  assert.doesNotMatch(facts([...overs(6), ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08')], 'score').join(' '), /last 5/);
});

test('before the toss and between the innings', () => {
  assert.deepEqual(facts([], 'score', { battingFirst: null }), ["This match hasn't had a ball yet."]);
  assert.equal(facts([], 'match', { battingFirst: null })[1], "The toss hasn't happened yet.");

  const allOut = Array.from({ length: 10 }, (_, i) => {
    const batter = `hhk-${String(i + 1).padStart(2, '0')}`;
    return ball(1, `${Math.floor(i / 6)}.${(i % 6) + 1}`, batter, 'hhk-11', 'ccy-08', { wicketKind: 'bowled', dismissed: batter });
  });
  assert.deepEqual(facts(allOut, 'score').slice(1), [
    'The target is 1.',
    'Coastal Cyclones need 1 more run to win. Coastal Cyclones have 120 balls left, which is 20.0 overs.',
    'The required rate is 0.05 an over.',
  ]);
  assert.equal(facts(allOut, 'now')[0], 'The first innings has just ended, and Coastal Cyclones bat next.');
  assert.match(facts(allOut, 'wickets')[0], /^The last wicket to fall was wicket 10 of Highland Hawks: Lalremruata Hmar/);
});

test('a fact that two topics share is only there once', () => {
  const result = 'Highland Hawks won by 9 runs';
  const said = factsFor(matchWith(FIRST_INNINGS, { result }), { topics: ['score', 'match'] });
  assert.equal(said.filter((fact) => fact === `${result}.`).length, 1);
});

test('which over a question means', () => {
  const first = 'over 1, bowled by Vishnu Raghavan of Coastal Cyclones, Highland Hawks made 13 runs and lost 1 wicket, with 1 four and 1 six. That took them to 13 for 1. Ball by ball: '
    + 'Raghavan to Lama, FOUR; Raghavan to Lama, 1 run; Raghavan to Bhattarai, wide; Raghavan to Bhattarai, SIX; Raghavan to Bhattarai, OUT! Rohan Bhattarai caught; '
    + 'Raghavan to Marak, no run; Raghavan to Marak, 1 run.';
  const second = 'So far in this over, over 2, bowled by Imran Sheikh of Coastal Cyclones, Highland Hawks made 2 runs and lost 0 wickets, with 0 fours and 0 sixes. That took them to 15 for 1. Ball by ball: Sheikh to Marak, 2 runs.';
  assert.deepEqual(facts(FIRST_INNINGS, 'over', { over: 'last' }), [`In the last over, ${first}`]);
  assert.deepEqual(facts(FIRST_INNINGS, 'over', { over: '1' }), [`In ${first}`]);
  assert.deepEqual(facts(FIRST_INNINGS, 'over', { over: 'this' }), [second]);
  assert.deepEqual(facts(FIRST_INNINGS, 'over', { over: '3' }), ["Over 3 hasn't been bowled yet."]);
  assert.deepEqual(facts(FIRST_INNINGS.slice(0, 4), 'over', { over: 'last' }), ['The first over is still going on.']);
  // The one that has just ended is the last over, until the next one begins.
  assert.deepEqual(facts(FIRST_INNINGS.slice(0, 7), 'over', { over: 'last' }), [`In the last over, ${first}`]);
  // Both innings have an over 1.
  const chase = [...FIRST_INNINGS, ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08')];
  assert.equal(facts(chase, 'over', { over: '1' }).length, 2);
});

test('the chase, and who is ahead', () => {
  const last = (balls, options) => facts([...FIRST_INNINGS, ...balls], 'score', options).slice(1);
  assert.deepEqual(last([ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08', { batRuns: 6 }), ball(2, '0.2', 'ccy-01', 'ccy-02', 'hhk-08', { batRuns: 4 })]), [
    'Coastal Cyclones are 10 for 0 after 0.2 overs, a run rate of 30.00 an over.',
    'The target is 16.',
    'Coastal Cyclones need 6 more runs to win. Coastal Cyclones have 118 balls left, which is 19.4 overs.',
    'The required rate is 0.31 an over.',
    'Going by the run rates, Coastal Cyclones are ahead right now.',
  ]);
  assert.equal(last([ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08')]).at(-1), 'Going by the run rates, Highland Hawks are ahead right now.');
  assert.deepEqual(last([ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08', { batRuns: 6 })], { result: 'Highland Hawks won by 9 runs' }), [
    'Coastal Cyclones made 6 for 0 in 0.1 overs, a run rate of 36.00 an over.',
    'Highland Hawks won by 9 runs.',
    'Coastal Cyclones had 119 balls left at the end.',
  ]);
});

test('the wicket that fell last comes first, also when it is the lower one', () => {
  const chase = [...FIRST_INNINGS, ball(2, '0.1', 'ccy-01', 'ccy-02', 'hhk-08', { wicketKind: 'runout', dismissed: 'ccy-01' })];
  const [newest, before] = facts(chase, 'wickets');
  assert.match(newest, /^The last wicket to fall was wicket 1 of Coastal Cyclones: Aarav Menon, out for 0 off 1 ball\. .* got out: run out, full and straight\.$/);
  assert.match(before, /^Before that came wicket 1 of Highland Hawks: Rohan Bhattarai/);
  assert.equal(facts(chase, 'now')[1], 'Aarav Menon is just out, so a new batter is coming in.');
});

test('an innings that has ended, for its summary', () => {
  assert.deepEqual(inningsFacts(matchWith(FIRST_INNINGS), 1), {
    course: ['Highland Hawks batted first and made 15 for 1 in 1.1 overs.'],
    highlights: [
      'Rohan Bhattarai made 6 runs off 2 balls, with 1 six.',
      'Vishnu Raghavan took 1 wicket for 13 runs in 1 over.',
      'The biggest partnership: 12 runs off 4 balls by the openers, Tenzin Lama and Rohan Bhattarai.',
      'The biggest over: 13 runs in over 1, bowled by Vishnu Raghavan.',
      'Tenzin Lama made 5 runs off 2 balls, with 1 four, and was not out.',
      'Daniel Marak made 3 runs off 3 balls, and was not out.',
    ],
  });

  // An innings with a single off the second ball of every over. at has the balls that went differently.
  const singles = (innings, overs, team, bowler, at = {}) => {
    let [striker, other, next] = [1, 2, 3];
    return Array.from({ length: overs * 6 }, (_, i) => {
      const where = `${Math.floor(i / 6)}.${(i % 6) + 1}`;
      const what = at[where] ?? (i % 6 === 1 ? { batRuns: 1 } : {});
      const id = (n) => `${team}-${String(n).padStart(2, '0')}`;
      const bowled = ball(innings, where, id(striker), id(other), bowler, what.wicketKind ? { ...what, dismissed: id(striker) } : what);
      if (what.wicketKind) [striker, next] = [next, next + 1];
      return bowled;
    });
  };
  const first = singles(1, 20, 'hhk', 'ccy-08', {
    '7.1': { wicketKind: 'bowled' }, '7.4': { wicketKind: 'runout' }, '15.1': { batRuns: 6 }, '19.6': { wicketKind: 'lbw' },
  });
  const { course, highlights } = inningsFacts(matchWith(first), 1);
  assert.deepEqual(course, [
    'Highland Hawks batted first and made 26 for 3 in 20 overs.',
    'After 6 overs, Highland Hawks were 6 for 0.',
    'The last 5 overs brought 11 runs and 1 wicket.',
  ]);
  assert.deepEqual(highlights.slice(1, 5), [
    'Vishnu Raghavan took 2 wickets for 26 runs in 20 overs.', // the run-out isn't one of the bowler's
    'The biggest partnership: 18 runs off 74 balls by Kabir Sangma and Rohan Bhattarai, who came together in over 8 at 8 for 2.',
    'The biggest over: 7 runs in over 16, bowled by Vishnu Raghavan.',
    '2 wickets fell in over 8.',
  ]);

  const chase = singles(2, 17, 'ccy', 'hhk-08', { '9.6': { batRuns: 6 }, '16.3': { batRuns: 4 } }).slice(0, -3);
  const won = inningsFacts(matchWith([...first, ...chase], { result: 'Coastal Cyclones won by 10 wickets' }), 2);
  assert.deepEqual(won.course, [
    'Coastal Cyclones needed 27 to win and made 27 for 0 in 16.3 overs. Coastal Cyclones won by 10 wickets with 21 balls left.',
    'After 6 overs, Coastal Cyclones were 6 for 0.',
    'With 5 overs left, Coastal Cyclones needed 6 runs.',
  ]);
  assert.deepEqual(won.highlights.map((h) => h.split(' ')[0]), ['Aarav', 'The', 'The', 'Kiran'], 'nobody took a wicket');
});

test('the facts about an innings agree with the simulator', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const rng = mulberry32(seed);
    let state = newMatchState(ctx, rng, 1);
    const { battingFirst } = state;
    const balls = [];
    const ends = [];
    const stands = [[0], [0]]; // the runs of each partnership, in both innings
    while (!state.finished) {
      const r = bowl(ctx, state, rng);
      state = r.state;
      balls.push({ ...r.ball, seq: balls.length + 1 });
      const stand = stands[r.ball.innings - 1];
      stand[stand.length - 1] += r.ball.batRuns + r.ball.extras;
      if (r.ball.dismissed) stand.push(0);
      ends.push(...r.events.filter((e) => e.type === 'innings_end'));
    }
    const match = matchWith(balls, { battingFirst, result: state.result.text });
    for (const { innings, runs, wickets, legalBalls } of ends) {
      const { course, highlights } = inningsFacts(match, innings);
      const at = `seed ${seed}, innings ${innings}`;
      const total = wickets === 10 ? `were all out for ${runs}` : `made ${runs} for ${wickets}`;
      assert.ok(course[0].includes(`${total} in ${oversText(legalBalls).replace('.0', '')} overs.`), `${at}: ${course[0]}`);
      assert.ok(highlights.some((h) => h.startsWith(`The biggest partnership: ${Math.max(...stands[innings - 1])} run`)), at);
      assert.ok(highlights.length >= 3, at);
      assert.doesNotMatch([...course, ...highlights].join('\n'), /undefined|null|NaN|Infinity|object|false|needed (0|-)/, at);
    }
  }
});

// Whatever the moment, there's something to say, and it never has a hole in it.
test('every kind of question has facts after every ball of a match', () => {
  for (const seed of [1, 2, 3]) {
    const rng = mulberry32(seed);
    let state = newMatchState(ctx, rng, 1);
    const { battingFirst } = state;
    const balls = [];
    const check = () => {
      const match = matchWith(balls, { battingFirst, result: state.result?.text });
      for (const topic of Object.keys(TOPICS)) {
        const said = factsFor(match, { topics: [topic], players: ['hhk-01', 'ccy-09'], over: 'last' });
        assert.ok(said.length > 0, topic);
        assert.doesNotMatch(said.join('\n'), /undefined|null|NaN|Infinity|object/, `seed ${seed}, ball ${balls.length}, ${topic}`);
      }
      const total = `${ctx.teams[state.batting].name} ${state.finished ? 'made' : 'are'} ${state.runs} for ${state.wickets} ${state.finished ? 'in' : 'after'} ${oversText(state.legalBalls)} overs`;
      if (state.legalBalls > 0) assert.match(factsFor(match, { topics: ['score'] }).join('\n'), new RegExp(total));
    };
    check();
    while (!state.finished) {
      const r = bowl(ctx, state, rng);
      state = r.state;
      balls.push({ ...r.ball, seq: balls.length + 1 });
      check();
    }
  }
});

// What the AI that reads questions answers. Everything it isn't sure of gets the rest.
const reading = ({ topic, player = { nobody: 1 }, over = 'none' }) => {
  const choice = (probabilities) => ({ choice: Object.keys(probabilities).sort((a, b) => probabilities[b] - probabilities[a])[0], probabilities });
  return { topic: choice(topic), player: choice(player), over: choice({ [over]: 1 }) };
};

test('reading a question', async () => {
  let sent;
  const read = (answers) => createQuestionReader({
    decide: async (request) => {
      sent = request;
      return answers;
    },
  })('Who is it?', matchWith(FIRST_INNINGS));

  assert.deepEqual(await read(reading({ topic: { score: 0.9, now: 0.1 } })), { topics: ['score'], players: [], over: 'last' });
  assert.equal(sent.text, 'Who is it?');
  assert.deepEqual(Object.keys(sent.questions.topic.criteria), [...Object.keys(TOPICS), 'other']);
  assert.equal(Object.keys(sent.questions.player.criteria).length, 24, '22 players, someone else and nobody');
  assert.deepEqual(Object.keys(sent.questions.over.criteria).slice(-4), ['20', 'this', 'last', 'none']);

  // Two topics, two players
  assert.deepEqual((await read(reading({ topic: { score: 0.4, now: 0.35, other: 0.25 } }))).topics, ['score', 'now']);
  const two = await read(reading({ topic: { player: 0.6, batters: 0.3 }, player: { 'Tenzin Lama': 0.5, 'Aarav Menon': 0.45 } }));
  assert.deepEqual([two.topics, two.players], [['player', 'batters'], ['hhk-01', 'ccy-01']]);
  // A named player always brings their own numbers, and so does a numbered over.
  assert.deepEqual((await read(reading({ topic: { boundaries: 0.9 }, player: { 'Tenzin Lama': 1 } }))).topics, ['boundaries', 'player']);
  assert.deepEqual((await read(reading({ topic: { player: 1 }, player: { 'someone else': 1 } }))).players, []);
  assert.deepEqual(await read(reading({ topic: { bowlers: 1 }, over: '7' })), { topics: ['bowlers', 'over'], players: [], over: '7' });
  assert.deepEqual(await read(reading({ topic: { now: 1 }, over: 'this' })), { topics: ['now'], players: [], over: 'this' });
  // Nothing we know, or stopped by Google's own filter
  assert.equal(await read(reading({ topic: { other: 0.6, score: 0.3 } })), null);
  assert.equal(await read(null), null);

  // The first request fails or takes long, and the second one is answered.
  for (const first of [Promise.reject(new Error('503')), sleep(300)]) {
    const replies = [first, reading({ topic: { score: 1 } })];
    const readAgain = createQuestionReader({ decide: async () => replies.shift(), hurryMs: 20 });
    assert.deepEqual((await readAgain("What's the score?", matchWith(FIRST_INNINGS))).topics, ['score']);
  }
});

describe('Asking over the API', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let pool;
  let runner;
  let api;
  let decide; // the AI that reads the question
  let write; // the AI that writes the answer
  let written; // what the second one was asked

  const ask = async (question, matchId = 'demo') => api.call('POST', `/api/matches/${matchId}/ask`, { body: { question } });
  const start = (options) => serve(createApp({ pool, runner, jwtSecret: JWT_SECRET, ...options }));

  before(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 5 });
    await setup(pool);
    runner = new MatchRunner({ pool, ctx, rng: mulberry32(3) });
    await runner.restartFromDatabase('Abandoned: test run');
    for (let i = 0; i < 100; i += 1) await runner.bowlOne();
    const answerQuestion = createAnswerer({
      pool,
      decide: (...args) => decide(...args),
      write: (request) => {
        written.push(request);
        return write(request);
      },
    });
    api = await start({ answerQuestion, rateLimits: { ask: { max: 100 } } });
  });

  beforeEach((t) => t.mock.method(console, 'error', () => {}));

  after(async () => {
    api?.stop();
    await runner?.stop();
    await pool?.end();
  });

  // Asks with stand-ins that see `topic` in the question and give `answer`. Every reply also has the
  // score, which is checked here so the tests can leave it out.
  async function answerTo(topic, answer) {
    decide = async () => reading({ topic: { [topic]: 1 } });
    write = async () => (typeof answer === 'string' ? { inFacts: true, answer } : answer);
    written = [];
    const { status, json } = await ask("Who's the top scorer?");
    assert.equal(status, 200);
    const { score, ...reply } = json;
    assert.deepEqual(score, (await api.call('GET', '/api/matches')).json.matches[0].score);
    return reply;
  }

  // The same numbers, counted by the database itself.
  const topScorer = async () => (await pool.query(
    `SELECT name, sum(bat_runs)::int AS runs, (count(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide'))::int AS balls
       FROM balls JOIN players ON players.id = striker
      WHERE match_id = 'demo' AND loop = $1 GROUP BY name ORDER BY runs DESC LIMIT 1`,
    [runner.snapshot().loop]
  )).rows[0];

  test('the numbers are the ones in the database, and the AI gets nothing else', async () => {
    const { name, runs, balls } = await topScorer();
    const { answer, basedOn } = await answerTo('batters', `${name} is on ${runs} off ${balls}.`);
    assert.equal(answer, `${name} is on ${runs} off ${balls}.`);
    assert.equal(basedOn[0], `Most runs in the match: ${name} with ${runs} runs off ${balls} balls.`);
    assert.equal(written[0].input, `Question: Who's the top scorer?\n\nFacts:\n${basedOn.join('\n')}`);
  });

  test('the AI picks from the languages that go with the letters of the question', async () => {
    await answerTo('score', null);
    const choicesFor = async (question) => {
      assert.equal((await ask(question)).status, 200);
      return written.at(-1).schema.properties.language.enum;
    };
    assert.deepEqual(await choicesFor('స్కోర్ ఎంత?'), ['Telugu in Telugu letters']);
    assert.deepEqual(await choicesFor('Menon कैसे आउट हुआ?'), ['Hindi', 'Marathi', 'Nepali'].map((language) => `${language} in Devanagari letters`));
    const typedInEnglishLetters = await choicesFor('score entha?');
    assert.equal(typedInEnglishLetters[0], 'English');
    assert.ok(typedInEnglishLetters.includes('Telugu in English letters'));
  });

  test('an answer can have the digits of its own language', async () => {
    const { name, runs } = await topScorer();
    for (const digits of ['০১২৩৪৫৬৭৮৯', '०१२३४५६७८९', '౦౧౨౩౪౫౬౭౮౯']) {
      const inThose = (number) => String(number).replace(/\d/g, (digit) => digits[digit]);
      assert.equal((await answerTo('batters', `${name}: ${inThose(runs)}`)).answer, `${name}: ${inThose(runs)}`);
      assert.match((await answerTo('batters', `${name}: ${inThose(runs + 1000)}`)).answer, /^Most runs in the match/);
    }
  });

  test("an answer with something that isn't in the facts never gets out", async () => {
    const { name, runs } = await topScorer();
    const plain = (await answerTo('batters', null)).answer; // no AI had time, so these are the facts
    assert.match(plain, new RegExp(`^Most runs in the match: ${name} with ${runs} runs`));
    const madeUp = [
      `${name} is on ${runs + 1000}.`,
      `${name} is on ${runs}.5 runs.`,
      `${name} has hit twelve sixes.`,
      `${name} ने १२३४ रन बनाए.`,
      `${name} is on ${runs}, ahead of Bikram Limbu.`, // who comes in at 11
      `Limbu is on ${runs}.`,
      '   ',
    ];
    for (const answer of madeUp) assert.deepEqual(await answerTo('batters', answer), { answer: plain, basedOn: [] }, answer);
  });

  test('a question that the data has no answer to is refused', async () => {
    const refusal = "The scorecard of this match doesn't say. You can ask about the score, a player, an over, a wicket or the toss.";
    assert.deepEqual(await answerTo('other', 'It will rain.'), { answer: refusal, basedOn: [] });
    assert.equal(written.length, 0, 'nobody has to write anything for that');
    assert.deepEqual(await answerTo('wickets', { inFacts: false, answer: '' }), { answer: refusal, basedOn: [] });
  });

  test('the match before this one, leaving out the ones a restart cut short', async () => {
    const { loop } = runner.snapshot();
    await pool.query("DELETE FROM match_loops WHERE match_id = 'demo' AND loop < $1", [loop]);
    assert.equal((await answerTo('last_match', null)).answer, 'Nobody won the last match, because no match has been finished before this one.');
    await pool.query(
      `INSERT INTO match_loops (match_id, loop, toss_winner, toss_decision, batting_first, finished_at, result_text)
       VALUES ('demo', $1, 'ccy', 'bat', 'ccy', now(), 'Match tied'), ('demo', $2, 'ccy', 'bat', 'ccy', now(), 'Abandoned: server restarted')`,
      [loop - 2, loop - 1]
    );
    // This match has just ended, and that doesn't make it the one before.
    await pool.query("UPDATE match_loops SET result_text = 'Highland Hawks won by 1 run' WHERE match_id = 'demo' AND loop = $1", [loop]);
    assert.equal((await answerTo('last_match', null)).answer, 'The last match before this one: Match tied.');
  });

  test('requests that make no sense', async () => {
    decide = () => assert.fail('the AI was asked');
    for (const question of [undefined, 7, '', '  \n', '​']) assert.equal((await ask(question)).status, 400);
    assert.deepEqual((await ask('a'.repeat(201))).json, { error: 'A question can be up to 200 characters long' });
    assert.equal((await ask("What's the score?", 'no-such-match')).status, 404);
  });

  test('no AI to read the question', async () => {
    decide = async () => { throw new Error('Gemini answered 503: overloaded'); };
    const { status, json } = await ask("What's the score?");
    assert.deepEqual([status, json], [503, { error: "The AI can't take questions right now. Try again in a minute." }]);
    assert.match(console.error.mock.calls[0].arguments.join(' '), /503: overloaded/, 'the log says why');

    const withoutKey = await start();
    try {
      assert.equal((await withoutKey.call('POST', '/api/matches/demo/ask', { body: { question: "What's the score?" } })).status, 503);
    } finally {
      withoutKey.stop();
    }
  });

  test('30 questions a minute', async () => {
    const limited = await start({ answerQuestion: async () => ({ answer: 'Yes.', basedOn: [] }) });
    try {
      const replies = [];
      for (let i = 0; i < 31; i += 1) replies.push(await limited.call('POST', '/api/matches/demo/ask', { body: { question: 'Is it on?' } }));
      assert.deepEqual(replies.map((r) => r.status), [...Array(30).fill(200), 429]);
      assert.match(replies[30].json.error, /^You're asking too fast\. Try again in (\d+ s|1 min)\.$/);
    } finally {
      limited.stop();
    }
  });
});
