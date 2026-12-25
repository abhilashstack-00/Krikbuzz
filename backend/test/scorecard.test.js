const test = require('node:test');
const assert = require('node:assert/strict');
const { buildScorecard, howOut, oversText } = require('../src/cricket/scorecard.mjs');
const { wicketKinds } = require('../seed/match.json');

// A hand-written over, so each rule is checked against a known answer.
const base = { loop: 1, innings: 1, over: 0, battingTeam: 'ccy', striker: 'A', nonStriker: 'B', bowler: 'X', batRuns: 0, extras: 0, extraType: null, isLegal: true, wicketKind: null, dismissed: null };
const balls = [
  { ...base, seq: 1, ball: 1, batRuns: 4 },
  { ...base, seq: 2, ball: 2, extras: 1, extraType: 'wide', isLegal: false },
  { ...base, seq: 3, ball: 2, extras: 1, extraType: 'noball', isLegal: false, batRuns: 6 },
  { ...base, seq: 4, ball: 2, batRuns: 1 },
  { ...base, seq: 5, ball: 3, striker: 'B', nonStriker: 'A', wicketKind: 'runout', dismissed: 'B' },
  { ...base, seq: 6, ball: 4, striker: 'C', wicketKind: 'bowled', dismissed: 'C' },
  { ...base, seq: 7, ball: 5, striker: 'D' },
  { ...base, seq: 8, ball: 6, striker: 'D', batRuns: 2 },
];

test('a hand-written over adds up', () => {
  const [inn] = buildScorecard([...balls].reverse()); // order of input must not matter
  assert.equal(inn.runs, 4 + 1 + 7 + 1 + 2);
  assert.equal(inn.wickets, 2);
  assert.equal(inn.legalBalls, 6);
  assert.equal(inn.overs, '1.0');
  assert.deepEqual(inn.extras, { wides: 1, noballs: 1, total: 2 });

  const a = inn.batters.find((b) => b.id === 'A');
  assert.equal(a.runs, 11, '4 + 6 off the no-ball + 1');
  assert.equal(a.balls, 3, 'the no-ball counts as faced, the wide does not');
  assert.equal(a.fours, 1);
  assert.equal(a.sixes, 1);
  assert.equal(a.out, null);

  assert.deepEqual(inn.batters.map((b) => b.id), ['A', 'B', 'C', 'D'], 'batting order is the order they came in');
  assert.equal(inn.batters.find((b) => b.id === 'B').out.kind, 'runout');

  const [x] = inn.bowlers;
  assert.equal(x.runs, 15, 'wides and no-balls are charged to the bowler');
  assert.equal(x.wickets, 1, 'a run-out is not the bowler\'s wicket');
  assert.equal(x.overs, '1.0');
  assert.equal(x.dots, 3);
  assert.equal(x.economy, 15);

  assert.deepEqual(inn.fallOfWickets, [
    { wicket: 1, runs: 13, over: '0.3', player: 'B' },
    { wicket: 2, runs: 13, over: '0.4', player: 'C' },
  ]);
});

test('an empty list of balls gives no innings', () => {
  assert.deepEqual(buildScorecard([]), []);
});

test('overs are written as overs.balls', () => {
  assert.equal(oversText(0), '0.0');
  assert.equal(oversText(5), '0.5');
  assert.equal(oversText(6), '1.0');
  assert.equal(oversText(119), '19.5');
  assert.equal(oversText(120), '20.0');
});

test('there are words for every way the simulator gets someone out', () => {
  assert.deepEqual(Object.keys(wicketKinds).map((kind) => howOut(kind, 'Raghavan')), [
    'caught off Raghavan', 'bowled by Raghavan', 'lbw to Raghavan', 'run out', 'stumped off Raghavan',
  ]);
});
