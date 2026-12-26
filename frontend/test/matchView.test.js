// The numbers on the screen, checked against the simulator's own after every ball of 20 matches.

import test from 'node:test';
import assert from 'node:assert/strict';
// First, because both use scorecard.mjs, and Node 22 stops when the simulator require()s it before it has run.
import { ballMark, feedEntries, inningsCards, matchView } from '../src/live/matchView.js';
import engine from '../../backend/src/cricket/engine.js';
import rng from '../../backend/src/cricket/rng.js';
import seed from '../../backend/src/seed.js';

const ctx = seed.loadContext();

// Plays a match and calls onBall(match, state, bowled) after every ball, with the match as the page would have it.
function play(seedNumber, onBall) {
  const random = rng.mulberry32(seedNumber);
  let state = engine.newMatchState(ctx, random, 1);
  let match = {
    home: { id: ctx.home, name: 'Home' }, away: { id: ctx.away, name: 'Away' },
    oversPerInnings: ctx.oversPerInnings, battingFirst: state.battingFirst, balls: [], inningsSummaries: [],
    battingOrders: Object.fromEntries(Object.values(ctx.teams).map((t) => [t.id, t.order.map((p) => p.id)])),
  };
  while (!state.finished) {
    const bowled = engine.bowl(ctx, state, random);
    state = bowled.state;
    match = {
      ...match,
      balls: [...match.balls, { ...bowled.ball, seq: match.balls.length + 1 }],
      result: state.finished ? state.result.text : null,
    };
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

test('the scorecard starts with the innings that is on, and knows who is still to bat', () => {
  for (let n = 1; n <= 20; n += 1) {
    play(n, (match, state, { ball }) => {
      const at = `match ${n}, ball ${match.balls.length}`;
      const cards = inningsCards(match, matchView(match));
      const [card] = cards;
      assert.deepEqual(cards.map((c) => [c.innings, c.team.id === state.battingFirst]), ball.innings === 1 ? [[1, true]] : [[2, false], [1, true]], at);
      assert.deepEqual(cards.map((c) => c.isOn), [!state.finished && state.innings === ball.innings, false].slice(0, cards.length), at);
      // Two openers, and one more for every wicket. After a wicket the next batter isn't on the card yet.
      const cameIn = 2 + card.wickets - (ball.dismissed ? 1 : 0);
      assert.deepEqual(card.toBat, ctx.teams[ball.battingTeam].order.slice(cameIn).map((p) => p.id), at);
    });
  }
});

test('the over on offer is always the next one, and locks when the page says it will', () => {
  for (let n = 1; n <= 20; n += 1) {
    const offers = []; // what the page offers after each ball
    const { match } = play(n, (soFar) => offers.push(matchView(soFar).open));
    for (const [i, open] of offers.entries()) {
      const now = match.balls[i];
      const later = match.balls.slice(i + 1);
      const at = `match ${n}, ball ${i + 1}`;
      const isLastOver = now.innings === 2 && now.over === 19;
      assert.equal(open === null, isLastOver || later.length === 0, `${at}: is there anything to guess`);

      // How many balls come before the next over. -1 if the match ends in this one.
      const wait = later.findIndex((b) => b.innings !== now.innings || b.over !== now.over);
      // Being all out can end this over early, and nobody can know that beforehand.
      const wentAsPlanned = wait === 0 || (wait > 0 && later[wait - 1].isLegal && later[wait - 1].ball === 6);
      if (wentAsPlanned) {
        const { innings, over } = later[wait];
        // Wides and no-balls are bowled again, so they don't bring the lock any closer.
        const locksIn = later.slice(0, wait).filter((b) => b.isLegal).length + 1;
        assert.deepEqual(open, { innings, over, locksIn }, at);
      }
    }
  }
});

test('the feed has every ball, newest first, with the score after each full over and each innings', () => {
  for (let n = 1; n <= 20; n += 1) {
    const overs = [];
    const { match, state } = play(n, (_, __, { events }) => {
      for (const e of events) if (e.type === 'over_end' && e.complete) overs.unshift([e.over + 1, e.runs]);
    });
    const entries = feedEntries(match, matchView(match));
    const of = (type) => entries.filter((e) => e.type === type);
    assert.deepEqual(of('ball').map((e) => e.ball.seq), match.balls.map((b) => b.seq).reverse());
    assert.deepEqual(of('over').map((e) => [e.over, e.overRuns]), overs, `match ${n}`);
    const { firstInnings } = state;
    assert.deepEqual(of('innings').map((e) => [e.team.id, e.runs, e.wickets]), [
      [state.batting, state.runs, state.wickets], [firstInnings.team, firstInnings.runs, firstInnings.wickets],
    ]);
    assert.equal(entries[0].type, 'innings', 'the end of the match is on top');
    assert.equal(new Set(entries.map((e) => e.key)).size, entries.length, 'React needs every key to be different');
  }
});

test('the summary of an innings is at its end in the feed, and on its scorecard', () => {
  const summary = (innings) => ({ innings, text: `Innings ${innings}.`, highlights: ['One.', 'Two.', 'Three.'] });
  const match = { ...play(1, () => {}).match, inningsSummaries: [summary(1), summary(2)] };
  const view = matchView(match);
  const inFeed = feedEntries(match, view).filter((e) => e.type === 'innings');
  assert.deepEqual(inFeed.map((e) => e.summary), [summary(2), summary(1)]);
  assert.deepEqual(inningsCards(match, view).map((c) => c.summary), [summary(2), summary(1)]);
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
