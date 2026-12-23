const test = require('node:test');
const assert = require('node:assert/strict');
const { loadContext } = require('../src/seed');
const { newMatchState, bowl } = require('../src/cricket/engine');
const { buildScorecard, oversText } = require('../src/cricket/scorecard.mjs');
const { mulberry32 } = require('../src/cricket/rng');
const { currentScore, nextOver } = require('../src/cricket/live.mjs');

const ctx = loadContext();
const OVERS = ctx.oversPerInnings;

test('the over to predict is the one after the last ball', () => {
  const at = (innings, lastBall, finished = false) => nextOver({ score: { innings }, lastBall, oversPerInnings: OVERS, finished });
  assert.deepEqual(at(1, undefined), { innings: 1, over: 0 }, 'before the first ball');
  assert.deepEqual(at(1, { innings: 1, over: 3 }), { innings: 1, over: 4 });
  assert.deepEqual(at(1, { innings: 1, over: 19 }), { innings: 2, over: 0 }, 'during the last over of the first innings');
  assert.deepEqual(at(2, { innings: 1, over: 12 }), { innings: 2, over: 0 }, 'between the innings');
  assert.equal(at(2, { innings: 2, over: 19 }), null, 'during the last over of the chase');
  assert.equal(at(2, { innings: 2, over: 7 }, true), null, 'after the match');
});

test('the live score from the saved balls matches the engine after every ball', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed);
    let state = newMatchState(ctx, rng, 1);
    const options = {
      oversPerInnings: OVERS,
      battingFirst: state.battingFirst,
      bowlingFirst: state.battingFirst === ctx.home ? ctx.away : ctx.home,
    };
    const balls = [];
    while (!state.finished) {
      const r = bowl(ctx, state, rng);
      state = r.state;
      balls.push({ ...r.ball, seq: balls.length + 1 });

      const score = currentScore(buildScorecard(balls), options);
      assert.deepEqual(score, {
        innings: state.innings, battingTeam: state.batting, runs: state.runs, wickets: state.wickets,
        overs: oversText(state.legalBalls), target: state.target,
      }, `seed ${seed}, ball ${balls.length}`);

      // Fans can only predict an over that hasn't started, and the API never skips one.
      const next = nextOver({ score, lastBall: r.ball, oversPerInnings: OVERS, finished: state.finished });
      if (next) {
        const started = (over) => balls.some((b) => b.innings === next.innings && b.over === over);
        assert.ok(!started(next.over), `seed ${seed}: over ${next.over} of innings ${next.innings} has already started`);
        if (next.over > 0) assert.ok(started(next.over - 1), `seed ${seed}: over ${next.over - 1} was skipped`);
      } else {
        assert.ok(state.finished || (r.ball.innings === 2 && r.ball.over === OVERS - 1), `seed ${seed}: nothing to predict too early`);
      }
    }
  }
});
