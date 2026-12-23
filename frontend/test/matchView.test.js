// The numbers on the screen, checked against the simulator's own after every ball of 20 matches.

import test from 'node:test';
import assert from 'node:assert/strict';
import engine from '../../backend/src/cricket/engine.js';
import rng from '../../backend/src/cricket/rng.js';
import seed from '../../backend/src/seed.js';
import { ballMark, feedEntries, matchView } from '../src/live/matchView.js';

const ctx = seed.loadContext();

// Plays a match and calls onBall(match, state, bowled) after every ball, with the match as the page would have it.
function play(seedNumber, onBall) {
  const random = rng.mulberry32(seedNumber);
  let state = engine.newMatchState(ctx, random, 1);
  let match = {
    home: { id: ctx.home, name: 'Home' }, away: { id: ctx.away, name: 'Away' },
    oversPerInnings: ctx.oversPerInnings, battingFirst: state.battingFirst, balls: [],
  };
  while (!state.finished) {
    const bowled = engine.bowl(ctx, state, random);
    state = bowled.state;
    match = { ...match, balls: [...match.balls, { ...bowled.ball, seq: match.balls.length + 1 }] };
    onBall(match, state, bowled);
  }
  return { match, state };
}

test('the board shows what the simulator has, after every ball', () => {
  for (let n = 1; n <= 20; n += 1) {
    play(n, (match, state, { ball, events }) => {
      const view = matchView(match);
      const at = `match ${n}, ball ${match.balls.length}`;
      assert.deepEqual(
        [view.batting.id, view.runs, view.wickets, view.legalBalls],
        [state.batting, state.runs, state.wickets, state.legalBalls], at
      );
      if (state.innings === 1) assert.equal(view.chase, null, at);
      else {
        assert.equal(view.chase.runsNeeded, Math.max(0, state.target - state.runs), at);
        assert.equal(view.chase.ballsLeft, 120 - state.legalBalls, at);
        assert.equal(view.chase.first.runs, state.firstInnings.runs, at);
      }
      if (events.some((e) => e.type === 'innings_end' && e.innings === 1)) {
        assert.deepEqual([view.thisOver, view.batters, view.bowler], [[], [], undefined], `${at}: a clean board for the chase`);
        return;
      }
      assert.deepEqual(new Set(view.batters.map((b) => b.id)), new Set([ball.striker, ball.nonStriker]), at);
      assert.equal(view.bowler.id, ball.bowler, at);
      assert.ok(view.thisOver.every((b) => b.over === ball.over && b.innings === ball.innings), at);
      assert.equal(view.thisOver.at(-1).seq, match.balls.length, at);
      // After a wicket the next batter isn't known yet, and after the match nobody faces a ball.
      if (!ball.dismissed && !state.finished) {
        assert.equal(view.onStrike, ctx.teams[state.batting].order[state.striker].id, `${at}: who is on strike`);
      }
    });
  }
});

test('the feed has every ball, newest first, and sums up each full over and the first innings', () => {
  for (let n = 1; n <= 20; n += 1) {
    const overs = [];
    const { match, state } = play(n, (_, __, { events }) => {
      for (const e of events) if (e.type === 'over_end' && e.complete) overs.unshift([e.over + 1, e.runs]);
    });
    const entries = feedEntries(match, matchView(match));
    const of = (type) => entries.filter((e) => e.type === type);
    assert.deepEqual(of('ball').map((e) => e.ball.seq), match.balls.map((b) => b.seq).reverse());
    assert.deepEqual(of('over').map((e) => [e.over, e.overRuns]), overs, `match ${n}`);
    assert.deepEqual(of('innings').map((e) => [e.runs, e.wickets]), [[state.firstInnings.runs, state.firstInnings.wickets]]);
    assert.equal(new Set(entries.map((e) => e.key)).size, entries.length, 'React needs every key to be different');
  }
});

test('each kind of ball gets the mark a scorer would use', () => {
  const ball = { batRuns: 0, extraType: null, dismissed: null };
  const marks = (more) => { const { mark, words, kind } = ballMark({ ...ball, ...more }); return [mark, words, kind]; };
  assert.deepEqual(marks({}), ['•', 'no run', 'dot']);
  assert.deepEqual(marks({ batRuns: 1 }), ['1', '1 run', 'plain']);
  assert.deepEqual(marks({ batRuns: 6 }), ['6', '6 runs', 'boundary']);
  assert.deepEqual(marks({ dismissed: 'ccy-01' }), ['W', 'wicket', 'wicket']);
  assert.deepEqual(marks({ extraType: 'wide' }), ['wd', 'wide', 'plain']);
  assert.deepEqual(marks({ extraType: 'noball' }), ['nb', 'no-ball', 'plain']);
  assert.deepEqual(marks({ extraType: 'noball', batRuns: 4 }), ['nb4', 'no-ball and 4', 'boundary']);
});
