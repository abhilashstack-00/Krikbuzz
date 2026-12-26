const test = require('node:test');
const assert = require('node:assert/strict');
const { loadContext, readSeed } = require('../src/seed');
const { buildContext, newMatchState, bowl } = require('../src/cricket/engine');
const { buildScorecard } = require('../src/cricket/scorecard.mjs');
const { mulberry32 } = require('../src/cricket/rng');

const ctx = loadContext();

// Plays one whole match in memory and returns every ball, event and the final state.
function play(seed, loop = 1) {
  const rng = mulberry32(seed);
  let state = newMatchState(ctx, rng, loop);
  const balls = [];
  const events = [];
  let seq = 0;
  while (!state.finished) {
    const r = bowl(ctx, state, rng);
    balls.push({ ...r.ball, seq: ++seq, score: r.score });
    events.push(...r.events);
    state = r.state;
  }
  return { balls, events, state };
}

test('the same seed plays the same match', () => {
  assert.deepEqual(play(123).balls, play(123).balls);
  assert.notDeepEqual(play(123).balls, play(124).balls);
});

test('bowl() does not change the state it was given', () => {
  const rng = mulberry32(5);
  const state = newMatchState(ctx, rng, 1);
  const copy = structuredClone(state);
  bowl(ctx, state, rng);
  assert.deepEqual(state, copy);
});

test('cricket rules hold over 300 matches', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { balls, events, state } = play(seed);
    for (const innings of [1, 2]) {
      const inn = balls.filter((b) => b.innings === innings);
      assert.ok(inn.length > 0, `seed ${seed}: innings ${innings} has balls`);
      const legal = inn.filter((b) => b.isLegal);
      assert.ok(legal.length <= 120, `seed ${seed}: at most 20 overs`);
      assert.ok(inn.filter((b) => b.dismissed).length <= 10, `seed ${seed}: at most 10 wickets`);

      // Each over: at most 6 legal balls, numbered 1..6 in order, one bowler.
      const overs = Map.groupBy(inn, (b) => b.over);
      let lastBowler = null;
      for (const [over, list] of [...overs].sort((a, b) => a[0] - b[0])) {
        const legalNos = list.filter((b) => b.isLegal).map((b) => b.ball);
        assert.deepEqual(legalNos, legalNos.map((_, i) => i + 1), `seed ${seed}: over ${over} ball numbers`);
        const bowlers = new Set(list.map((b) => b.bowler));
        assert.equal(bowlers.size, 1, `seed ${seed}: one bowler per over`);
        const [bowler] = bowlers;
        assert.notEqual(bowler, lastBowler, `seed ${seed}: no bowler bowls two overs in a row`);
        lastBowler = bowler;
      }
      // No bowler bowls more than 4 overs.
      const oversByBowler = Map.groupBy([...overs.values()].map((l) => l[0].bowler), (id) => id);
      for (const [id, list] of oversByBowler) assert.ok(list.length <= 4, `seed ${seed}: ${id} bowled ${list.length} overs`);

      // Batters are always two different players from the batting side.
      for (const b of inn) {
        assert.notEqual(b.striker, b.nonStriker);
        assert.equal(ctx.players[b.striker].teamId, b.battingTeam);
        assert.notEqual(ctx.players[b.bowler].teamId, b.battingTeam);
      }
    }

    // The chase stops the moment the target is reached.
    const first = balls.filter((b) => b.innings === 1).at(-1).score;
    const second = balls.filter((b) => b.innings === 2);
    assert.ok(second.slice(0, -1).every((b) => b.score.runs <= first.runs), `seed ${seed}: chase went past the target early`);

    // The result agrees with the scores.
    const last = second.at(-1).score;
    if (last.runs > first.runs) assert.equal(state.result.by, 'wickets');
    else if (last.runs === first.runs) assert.equal(state.result.by, 'tie');
    else assert.equal(state.result.by, 'runs');
    assert.equal(events.filter((e) => e.type === 'match_end').length, 1);
  }
});

test('how a ball happened fits its result and its bowler', () => {
  const deliveries = readSeed('deliveries.json');
  for (let seed = 1; seed <= 50; seed++) {
    for (const b of play(seed).balls) {
      const kind = ['fast', 'medium'].includes(ctx.players[b.bowler].bowl.type) ? 'pace' : 'spin';
      const result = b.wicketKind ?? (b.extraType === 'wide' ? 'wide' : b.batRuns || 'dot');
      assert.ok(deliveries[kind][result].includes(b.how), `seed ${seed}: "${b.how}" for ${kind}, ${result}`);
    }
  }
});

test('wides and no-balls add a run, are not legal, and keep the ball number', () => {
  let checked = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const { balls } = play(seed);
    balls.forEach((b, i) => {
      if (b.isLegal) return;
      checked += 1;
      assert.equal(b.extras, 1);
      assert.ok(['wide', 'noball'].includes(b.extraType));
      if (b.extraType === 'wide') assert.equal(b.batRuns, 0);
      assert.equal(b.dismissed, null, 'nobody is out off a wide or no-ball in this simulator');
      const next = balls[i + 1];
      if (next && next.innings === b.innings && next.over === b.over) assert.equal(next.ball, b.ball);
    });
  }
  assert.ok(checked > 50, 'enough extras were bowled to test');
});

test('over_end events add up to the innings total', () => {
  const { balls, events } = play(77);
  for (const innings of [1, 2]) {
    const overRuns = events.filter((e) => e.type === 'over_end' && e.innings === innings).reduce((n, e) => n + e.runs, 0);
    const total = balls.filter((b) => b.innings === innings).at(-1).score.runs;
    assert.equal(overRuns, total);
  }
  // Every over ends exactly once, and only the last one of an innings can be incomplete.
  for (const innings of [1, 2]) {
    const ends = events.filter((e) => e.type === 'over_end' && e.innings === innings);
    assert.deepEqual(ends.map((e) => e.over), ends.map((_, i) => i));
    assert.ok(ends.slice(0, -1).every((e) => e.complete));
  }
});

test('the scorecard built from the balls matches the live score', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const { balls } = play(seed);
    const card = buildScorecard(balls);
    assert.equal(card.length, 2);
    for (const inn of card) {
      const live = balls.filter((b) => b.innings === inn.innings).at(-1).score;
      assert.equal(inn.runs, live.runs);
      assert.equal(inn.wickets, live.wickets);
      assert.equal(inn.legalBalls, live.legalBalls);
      // Batters' runs plus extras make the total; bowlers conceded all of it (no byes here).
      assert.equal(inn.batters.reduce((n, b) => n + b.runs, 0) + inn.extras.total, inn.runs);
      assert.equal(inn.bowlers.reduce((n, b) => n + b.runs, 0), inn.runs);
    }
  }
});

test('the seed checks catch a broken team', () => {
  const teams = readSeed('teams.json');
  const match = readSeed('match.json');
  const short = structuredClone(teams);
  short.teams[0].players.pop();
  assert.throws(() => buildContext(short, match), /11 players/);

  const fewBowlers = structuredClone(teams);
  fewBowlers.teams[0].bowlingRotation = fewBowlers.teams[0].bowlingRotation.slice(0, 5);
  assert.throws(() => buildContext(fewBowlers, match), /at least 6 bowlers/);

  const wrongTeam = structuredClone(teams);
  wrongTeam.teams[0].bowlingRotation[0] = 'hhk-08';
  assert.throws(() => buildContext(wrongTeam, match), /not one of its bowlers/);
});

test('bowling after the match has finished is refused', () => {
  const { state } = play(9);
  assert.throws(() => bowl(ctx, state, mulberry32(1)), /finished/);
});
