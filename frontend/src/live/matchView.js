// Works out what the screen shows from the match's facts and its balls. The scorecard rules
// come from the server's own files, so the site and the API can't disagree about a score.

import { buildScorecard } from '../../../backend/src/cricket/scorecard.mjs';
import { currentScore, endsOver, nextOver, onStrike } from '../../../backend/src/cricket/live.mjs';

const perOver = (runs, balls) => (balls > 0 ? (runs / balls) * 6 : 0);

// The balls of one over so far. `over` is anything that has an innings and an over number.
export const ballsIn = (match, over) => match.balls.filter((b) => b.innings === over.innings && b.over === over.over);
export const runsOff = (balls) => balls.reduce((sum, b) => sum + b.batRuns + b.extras, 0);

export function matchView(match) {
  const teams = { [match.home.id]: match.home, [match.away.id]: match.away };
  const bowlingFirst = match.battingFirst === match.home.id ? match.away.id : match.home.id;
  const innings = buildScorecard(match.balls);
  const score = currentScore(innings, { oversPerInnings: match.oversPerInnings, battingFirst: match.battingFirst, bowlingFirst });

  // Missing for a moment at the start of each innings, before its first ball.
  const card = innings.find((inn) => inn.innings === score.innings);
  const legalBalls = card?.legalBalls ?? 0;
  const ballsLeft = match.oversPerInnings * 6 - legalBalls;
  // Never below 0: the winning hit arrives just before the message with the result.
  const runsNeeded = Math.max(0, score.target - score.runs);
  const last = card && match.balls.at(-1);
  const thisOver = last ? ballsIn(match, last) : [];
  const open = nextOver({ score, lastBall: match.balls.at(-1), oversPerInnings: match.oversPerInnings, finished: Boolean(match.result) });

  return {
    ...score,
    batting: teams[score.battingTeam],
    bowling: teams[score.battingTeam === match.home.id ? match.away.id : match.home.id],
    scorecard: innings, // see inningsCards()
    legalBalls,
    runRate: perOver(score.runs, legalBalls),
    chase: score.target && {
      first: innings[0],
      runsNeeded,
      ballsLeft,
      requiredRate: perOver(runsNeeded, ballsLeft),
    },
    thisOver,
    batters: last ? card.batters.filter((b) => b.id === last.striker || b.id === last.nonStriker) : [],
    onStrike: last && onStrike(last),
    bowler: last && card.bowlers.find((b) => b.id === last.bowler),
    // The over fans can predict, or null. It locks at its own first ball: locksIn 1 is the next
    // ball from now, and 4 means three more in this over and then that one.
    open: open && { ...open, locksIn: last && !endsOver(last) ? 7 - thisOver.filter((b) => b.isLegal).length : 1 },
  };
}

// What the AI says about an innings, once it has ended.
const summaryOf = (match, innings) => match.inningsSummaries.find((s) => s.innings === innings);

// The scorecard's innings, latest first, with the team, the run rate, who hasn't batted yet and the summary.
export function inningsCards(match, view) {
  return view.scorecard.map((card) => ({
    ...card,
    team: card.battingTeam === view.batting.id ? view.batting : view.bowling,
    isOn: card.innings === view.innings && !match.result, // still going on
    runRate: perOver(card.runs, card.legalBalls),
    toBat: match.battingOrders[card.battingTeam].filter((id) => !card.batters.some((b) => b.id === id)),
    summary: summaryOf(match, card.innings),
  })).reverse();
}

// The feed, newest first: every ball, with the score after each full over and each innings.
export function feedEntries(match, view) {
  const entries = [];
  let innings;
  let runs;
  let wickets;
  let overRuns;
  for (const [i, ball] of match.balls.entries()) {
    if (ball.innings !== innings) [innings, runs, wickets, overRuns] = [ball.innings, 0, 0, 0];
    runs += ball.batRuns + ball.extras;
    overRuns += ball.batRuns + ball.extras;
    if (ball.dismissed) wickets += 1;
    entries.push({ type: 'ball', key: ball.seq, ball });

    if (endsOver(ball)) {
      entries.push({ type: 'over', key: `over-${ball.seq}`, over: ball.over + 1, overRuns, runs, wickets });
      overRuns = 0;
    }
    // After the first innings the view moves on to the chase, before that has had a ball.
    const inningsNow = match.balls[i + 1]?.innings ?? view.innings;
    if (inningsNow > ball.innings || (match.result && i === match.balls.length - 1)) {
      const team = ball.battingTeam === view.batting.id ? view.batting : view.bowling;
      entries.push({ type: 'innings', key: `innings-${ball.seq}`, team, runs, wickets, summary: summaryOf(match, ball.innings) });
    }
  }
  return entries.reverse();
}

// The letter or number a scorer writes down for a ball, what it means in words, and whether it
// deserves a colour of its own.
export function ballMark(ball) {
  if (ball.dismissed) return { mark: 'W', words: 'wicket', kind: 'wicket' };
  if (ball.extraType === 'wide') return { mark: 'wd', words: 'wide', kind: 'plain' };
  const kind = ball.batRuns >= 4 ? 'boundary' : 'plain';
  if (ball.extraType === 'noball') return { mark: `nb${ball.batRuns || ''}`, words: `no-ball${ball.batRuns ? ` and ${ball.batRuns}` : ''}`, kind };
  if (ball.batRuns === 0) return { mark: '•', words: 'no run', kind: 'dot' };
  return { mark: String(ball.batRuns), words: `${ball.batRuns} run${ball.batRuns === 1 ? '' : 's'}`, kind };
}
