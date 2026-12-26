// The ball simulator's rules. This file never touches the database, a timer or Math.random.
// Give bowl() the match context, the current state and a random source, and it returns the
// next delivery, the new state and any events (over, innings or match ended). It doesn't
// change the state you pass in, so the runner can wait until the ball is saved before
// switching to the new one.
//
// Simplifications, also listed in README.md: there are no byes or leg-byes, a run-out always
// dismisses the striker, the new batter always takes strike, and a tie has no super over.

const { pick, pickWeighted } = require('./rng');
const { MAX_WICKETS } = require('./scorecard.mjs');

// How the odds shift in each part of an innings.
const PHASE_MULTIPLIERS = {
  powerplay: { 4: 1.15, 6: 1.1 },               // fielders are up, so more boundaries
  middle: { 1: 1.1, 4: 0.9, 6: 0.9 },           // spinners on, batters milk singles
  death: { dot: 0.85, 4: 1.1, 6: 1.4, wicket: 1.3 }, // batters swing for the ropes and get out more
};

function phaseOf(over, oversPerInnings) {
  if (over < Math.round(oversPerInnings * 0.3)) return 'powerplay';
  if (over >= Math.round(oversPerInnings * 0.8)) return 'death';
  return 'middle';
}

// Builds the lookup tables the engine needs from the seed files (seed/teams.json, seed/match.json
// and seed/deliveries.json).
function buildContext(teamsSeed, matchSeed, deliveries) {
  const m = matchSeed.match;
  const teams = {};
  const players = {};
  for (const t of teamsSeed.teams) {
    if (t.players.length !== 11) throw new Error(`${t.id} needs 11 players, has ${t.players.length}`);
    const order = [...t.players].sort((a, b) => a.battingOrder - b.battingOrder);
    for (const p of t.players) players[p.id] = { ...p, teamId: t.id };
    for (const id of t.bowlingRotation) {
      if (!players[id]?.bowl || players[id].teamId !== t.id) throw new Error(`${id} in ${t.id}'s rotation is not one of its bowlers`);
    }
    // One more bowler than the bare minimum, so the "can't bowl two overs in a row" rule can
    // never leave the last over with nobody allowed to bowl it.
    const needed = Math.ceil(m.oversPerInnings / m.maxOversPerBowler) + 1;
    if (t.bowlingRotation.length < needed) {
      throw new Error(`${t.id} needs at least ${needed} bowlers in bowlingRotation for ${m.oversPerInnings} overs`);
    }
    teams[t.id] = { id: t.id, name: t.name, short: t.short, order, rotation: t.bowlingRotation };
  }
  if (!teams[m.home] || !teams[m.away]) throw new Error('match.home and match.away must be team ids');
  return {
    matchId: m.id,
    home: m.home,
    away: m.away,
    oversPerInnings: m.oversPerInnings,
    maxOversPerBowler: m.maxOversPerBowler,
    weights: matchSeed.outcomeWeights,
    wicketKinds: matchSeed.wicketKinds,
    deliveries,
    teams,
    players,
  };
}

const otherTeam = (ctx, id) => (id === ctx.home ? ctx.away : ctx.home);

// Next bowler: the first one in the team's preference list who has overs left and didn't bowl
// the last over. The top two bowl one end each until their overs run out, then the next two
// take over, and so on. That way the best bowlers bowl the most.
function chooseBowler(ctx, s) {
  const id = ctx.teams[s.bowling].rotation
    .find((b) => (s.bowlerOvers[b] || 0) < ctx.maxOversPerBowler && b !== s.lastOverBowler);
  if (!id) throw new Error(`no bowler available for ${s.bowling}`); // buildContext makes this impossible
  return { bowler: id };
}

// Resets the state for an innings. Changes and returns s.
function startInnings(ctx, s, innings, battingTeam) {
  Object.assign(s, {
    innings,
    batting: battingTeam,
    bowling: otherTeam(ctx, battingTeam),
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    over: 0,
    ballInOver: 0, // legal balls bowled in the current over
    overRuns: 0,
    striker: 0, // positions in the batting order (0 = opener)
    nonStriker: 1,
    nextBatter: 2,
    bowlerOvers: {},
    lastOverBowler: null,
  });
  return Object.assign(s, chooseBowler(ctx, s));
}

// A fresh match for one loop of the demo, starting with the toss.
function newMatchState(ctx, rng, loop) {
  const tossWinner = rng() < 0.5 ? ctx.home : ctx.away;
  const tossDecision = rng() < 0.5 ? 'bat' : 'bowl';
  const battingFirst = tossDecision === 'bat' ? tossWinner : otherTeam(ctx, tossWinner);
  const s = { loop, tossWinner, tossDecision, battingFirst, target: null, firstInnings: null, finished: false, result: null };
  return startInnings(ctx, s, 1, battingFirst);
}

// The odds for one delivery: the base odds, moved by batter against bowler and by the phase.
function deliveryWeights(ctx, over, batter, bowler) {
  const w = { ...ctx.weights };
  // edge > 0 favours the batter. Top order v a good bowler is about 0; a tailender is about -0.6.
  const edge = (batter.bat.skill - bowler.bowl.skill) / 100;
  w[4] *= Math.max(0.2, 1 + edge);
  w[6] *= Math.max(0.2, 1 + edge * 1.5);
  w.dot *= Math.max(0.3, 1 - edge);
  w.wicket *= Math.max(0.3, 1 - edge * 1.5);
  for (const [k, mult] of Object.entries(PHASE_MULTIPLIERS[phaseOf(over, ctx.oversPerInnings)])) w[k] *= mult;
  return w;
}

function matchResult(ctx, s) {
  const name = (id) => ctx.teams[id].name;
  if (s.runs >= s.target) {
    const margin = MAX_WICKETS - s.wickets;
    return { winner: s.batting, by: 'wickets', margin, text: `${name(s.batting)} won by ${margin} wicket${margin === 1 ? '' : 's'}` };
  }
  if (s.runs === s.target - 1) return { winner: null, by: 'tie', margin: 0, text: 'Match tied' };
  const margin = s.target - 1 - s.runs;
  return { winner: s.firstInnings.team, by: 'runs', margin, text: `${name(s.firstInnings.team)} won by ${margin} run${margin === 1 ? '' : 's'}` };
}

const swapStrike = (s) => { [s.striker, s.nonStriker] = [s.nonStriker, s.striker]; };

// Bowls one delivery. Returns { ball, score, state, events }.
//   ball   what gets saved and sent (no seq: the runner adds it)
//   score  the batting side's total right after this ball, for the live message
//   events over_end / innings_end / match_end, in that order
function bowl(ctx, state, rng) {
  if (state.finished) throw new Error('the match is finished; start a new loop');
  const s = structuredClone(state);
  const battingOrder = ctx.teams[s.batting].order;
  const striker = battingOrder[s.striker];
  const nonStriker = battingOrder[s.nonStriker];
  const bowler = ctx.players[s.bowler];

  const ball = {
    loop: s.loop,
    innings: s.innings,
    over: s.over,
    ball: s.ballInOver + 1,
    battingTeam: s.batting,
    striker: striker.id,
    nonStriker: nonStriker.id,
    bowler: bowler.id,
    batRuns: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    wicketKind: null,
    dismissed: null,
  };

  const weights = deliveryWeights(ctx, s.over, striker, bowler);
  const outcome = pickWeighted(weights, rng);
  if (outcome === 'wide') {
    Object.assign(ball, { extras: 1, extraType: 'wide', isLegal: false });
  } else if (outcome === 'noball') {
    // One run for the no-ball, and the batter can still score off it (but can't be out).
    const hit = pickWeighted({ 0: weights.dot, 1: weights[1], 2: weights[2], 4: weights[4], 6: weights[6] }, rng);
    Object.assign(ball, { extras: 1, extraType: 'noball', isLegal: false, batRuns: Number(hit) });
  } else if (outcome === 'wicket') {
    Object.assign(ball, { wicketKind: pickWeighted(ctx.wicketKinds, rng), dismissed: striker.id });
  } else {
    ball.batRuns = outcome === 'dot' ? 0 : Number(outcome);
  }

  // How it happened: a line from seed/deliveries.json that fits the result.
  const kind = bowler.bowl.type.endsWith('spin') ? 'spin' : 'pace';
  const result = ball.extraType === 'wide' ? 'wide' : ball.wicketKind ?? (ball.batRuns || 'dot');
  ball.how = pick(ctx.deliveries[kind][result], rng);

  // Apply the ball to the state.
  const runs = ball.batRuns + ball.extras;
  s.runs += runs;
  s.overRuns += runs;
  if (ball.dismissed) {
    s.wickets += 1;
    if (s.wickets < MAX_WICKETS) s.striker = s.nextBatter++;
  } else if (ball.batRuns % 2 === 1) {
    swapStrike(s);
  }
  if (ball.isLegal) {
    s.legalBalls += 1;
    s.ballInOver += 1;
  }

  const score = { innings: s.innings, battingTeam: s.batting, runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls, target: s.target };
  const overDone = ball.isLegal && s.ballInOver === 6;
  const inningsDone = s.wickets === MAX_WICKETS
    || s.legalBalls === ctx.oversPerInnings * 6
    || (s.innings === 2 && s.runs >= s.target);
  const events = [];

  // An over can also stop early, when the innings ends in the middle of it.
  if (overDone || inningsDone) {
    events.push({ type: 'over_end', loop: s.loop, innings: s.innings, over: s.over, runs: s.overRuns, complete: overDone });
  }
  if (overDone) {
    s.bowlerOvers[bowler.id] = (s.bowlerOvers[bowler.id] || 0) + 1;
    s.lastOverBowler = bowler.id;
    s.over += 1;
    s.ballInOver = 0;
    s.overRuns = 0;
    swapStrike(s); // batters change ends between overs
  }

  if (inningsDone) {
    events.push({ type: 'innings_end', loop: s.loop, innings: s.innings, battingTeam: s.batting, runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls });
    if (s.innings === 1) {
      s.firstInnings = { team: s.batting, runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls };
      s.target = s.runs + 1;
      startInnings(ctx, s, 2, s.bowling);
    } else {
      s.finished = true;
      s.result = matchResult(ctx, s);
      events.push({ type: 'match_end', loop: s.loop, result: s.result });
    }
  } else if (overDone) {
    Object.assign(s, chooseBowler(ctx, s));
  }

  return { ball, score, state: s, events };
}

module.exports = { buildContext, newMatchState, bowl, deliveryWeights, phaseOf };
