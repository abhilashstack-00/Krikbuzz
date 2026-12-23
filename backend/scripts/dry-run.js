// Plays matches in memory, without the database or the 3-second wait, to check that the
// simulator's scores look like real T20.
//
//   npm run sim:dry              one match, ball by ball, then the scorecard
//   npm run sim:dry -- --stats   500 matches, averages only
//   npm run sim:dry -- --seed 7  pick the random seed

const { loadContext } = require('../src/seed');
const { newMatchState, bowl } = require('../src/cricket/engine');
const { buildScorecard } = require('../src/cricket/scorecard.mjs');
const { BUCKETS, bucketFor } = require('../src/cricket/predictions.mjs');
const { describeBall } = require('../src/cricket/format');
const { mulberry32 } = require('../src/cricket/rng');

const args = process.argv.slice(2);
const seedArg = args.indexOf('--seed');
const seed = seedArg >= 0 ? Number(args[seedArg + 1]) : 42;
const ctx = loadContext();

function playMatch(rng, loop = 1, onBall = () => {}) {
  let state = newMatchState(ctx, rng, loop);
  const balls = [];
  const overs = [];
  let seq = 0;
  while (!state.finished) {
    const r = bowl(ctx, state, rng);
    const ball = { ...r.ball, seq: ++seq };
    balls.push(ball);
    onBall(ball, r.score);
    for (const e of r.events) if (e.type === 'over_end' && e.complete) overs.push(e.runs);
    state = r.state;
  }
  return { state, balls, overs };
}

const name = (id) => ctx.players[id].name;

if (args.includes('--stats')) {
  const rng = mulberry32(seed);
  const n = 500;
  let innings = 0, totalRuns = 0, totalWkts = 0, allOuts = 0, ties = 0, chaseWins = 0, deliveries = 0;
  const buckets = Object.fromEntries(BUCKETS.map((b) => [b.label, 0]));
  for (let i = 0; i < n; i++) {
    const { state, balls, overs } = playMatch(rng, i + 1);
    deliveries += balls.length;
    const card = buildScorecard(balls);
    totalRuns += card[0].runs; totalWkts += card[0].wickets; innings += 1;
    if (card[0].wickets === 10) allOuts += 1;
    if (state.result.by === 'tie') ties += 1;
    if (state.result.by === 'wickets') chaseWins += 1;
    for (const r of overs) buckets[bucketFor(r).label] += 1;
  }
  const totalOvers = Object.values(buckets).reduce((a, b) => a + b, 0);
  console.log(`${n} matches, seed ${seed}`);
  console.log(`first innings: average ${(totalRuns / innings).toFixed(1)}/${(totalWkts / innings).toFixed(1)}, all out ${((allOuts / innings) * 100).toFixed(0)}%`);
  console.log(`chasing side won ${((chaseWins / n) * 100).toFixed(0)}%, ties ${ties}`);
  console.log(`deliveries per match ${(deliveries / n).toFixed(0)} = about ${((deliveries / n) * 3 / 60).toFixed(0)} minutes at one ball every 3 s`);
  console.log('complete overs by prediction bucket:');
  for (const [k, v] of Object.entries(buckets)) console.log(`  ${k.padEnd(5)} ${((v / totalOvers) * 100).toFixed(1)}%`);
} else {
  const rng = mulberry32(seed);
  const { state, balls } = playMatch(rng, 1, (b, s) => {
    if ((b.ball === 1 && b.isLegal && b.over % 5 === 0) || b.dismissed) {
      console.log(`#${String(b.seq).padStart(3)}  inn ${b.innings}  ${b.over}.${b.ball}  ${describeBall(ctx, b).padEnd(42)} ${s.runs}/${s.wickets}`);
    }
  });
  console.log(`\nToss: ${ctx.teams[state.tossWinner].name} chose to ${state.tossDecision}. ${state.result.text}.\n`);
  for (const inn of buildScorecard(balls)) {
    console.log(`${ctx.teams[inn.battingTeam].name} ${inn.runs}/${inn.wickets} (${inn.overs} ov)  extras ${inn.extras.total}`);
    for (const b of inn.batters) {
      const out = b.out ? `${b.out.kind} (${name(b.out.bowler)})` : 'not out';
      console.log(`  ${name(b.id).padEnd(20)} ${String(b.runs).padStart(3)} (${b.balls})  ${out}`);
    }
    for (const b of inn.bowlers) console.log(`    ${name(b.id).padEnd(20)} ${b.overs}-${b.dots}-${b.runs}-${b.wickets}`);
    console.log('');
  }
}
