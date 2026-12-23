// Works out what the screen shows from the match's facts and its balls. The scorecard rules
// come from the server's own files, so the site and the API can't disagree about a score.

import { buildScorecard } from '../../../backend/src/cricket/scorecard.mjs';
import { currentScore } from '../../../backend/src/cricket/live.mjs';

const perOver = (runs, balls) => (balls > 0 ? (runs / balls) * 6 : 0);
const endsOver = (ball) => ball.isLegal && ball.ball === 6;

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
  const swapped = last && (last.batRuns % 2 === 1) !== endsOver(last);

  return {
    ...score,
    batting: teams[score.battingTeam],
    bowling: teams[score.battingTeam === match.home.id ? match.away.id : match.home.id],
    legalBalls,
    runRate: perOver(score.runs, legalBalls),
    chase: score.target && {
      first: innings[0],
      runsNeeded,
      ballsLeft,
      requiredRate: perOver(runsNeeded, ballsLeft),
    },
    thisOver: last ? match.balls.filter((b) => b.innings === last.innings && b.over === last.over) : [],
    batters: last ? card.batters.filter((b) => b.id === last.striker || b.id === last.nonStriker) : [],
    // The batters change ends after an odd number of runs, and again at the end of an over.
    onStrike: last && (swapped ? last.nonStriker : last.striker),
    bowler: last && card.bowlers.find((b) => b.id === last.bowler),
  };
}

// The feed, newest first: every ball, with a summary after each full over and each innings.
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
    const next = match.balls[i + 1];
    if (ball.innings === 1 && (next ? next.innings === 2 : view.innings === 2)) {
      entries.push({ type: 'innings', key: `innings-${ball.seq}`, team: view.bowling, runs, wickets });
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
