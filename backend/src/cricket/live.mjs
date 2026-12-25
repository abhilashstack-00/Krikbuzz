// The match as it stands right now, worked out from the current loop's scorecard: who is
// batting, the score, the target, and the next over fans can predict. The website imports
// this file too, like scorecard.mjs.

import { MAX_WICKETS } from './scorecard.mjs';

// target is null in the first innings.
const inningsOver = (inn, oversPerInnings, target) =>
  inn.wickets >= MAX_WICKETS || inn.legalBalls >= oversPerInnings * 6 || (target !== null && inn.runs >= target);

const scoreOf = (inn, target) => ({
  innings: inn.innings, battingTeam: inn.battingTeam, runs: inn.runs, wickets: inn.wickets, overs: inn.overs, target,
});

// innings: buildScorecard() for one loop. battingFirst and bowlingFirst are team ids from the toss.
export function currentScore(innings, { oversPerInnings, battingFirst, bowlingFirst }) {
  const [first, second] = innings;
  if (!first) return { innings: 1, battingTeam: battingFirst, runs: 0, wickets: 0, overs: '0.0', target: null };
  if (!second && !inningsOver(first, oversPerInnings, null)) return scoreOf(first, null);
  const target = first.runs + 1;
  // The first innings has ended but the chase hasn't had a ball yet.
  if (!second) return { innings: 2, battingTeam: bowlingFirst, runs: 0, wickets: 0, overs: '0.0', target };
  return scoreOf(second, target);
}

// A wide or a no-ball has to be bowled again, so neither can end an over.
export const endsOver = (ball) => ball.isLegal && ball.ball === 6;

// Who faces the next ball, unless the last one got someone out. The batters change ends after an odd
// number of runs, and again at the end of an over.
export const onStrike = (last) => ((last.batRuns % 2 === 1) !== endsOver(last) ? last.nonStriker : last.striker);

// The over fans can predict now. It opens while the over before it is being bowled and
// locks at its own first ball, so it's always the over after the last ball.
// Overs count from 0. Returns null when there's nothing left to predict.
export function nextOver({ score, lastBall, oversPerInnings, finished }) {
  if (finished || !score) return null;
  if (!lastBall || lastBall.innings !== score.innings) return { innings: score.innings, over: 0 };
  if (lastBall.over + 1 < oversPerInnings) return { innings: score.innings, over: lastBall.over + 1 };
  return score.innings === 1 ? { innings: 2, over: 0 } : null;
}
