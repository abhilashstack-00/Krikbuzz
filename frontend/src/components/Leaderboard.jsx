// The 20 fans with the most points, and the logged-in fan's own picks in this match.

import { BUCKETS, POINTS } from '../../../backend/src/cricket/predictions.mjs';
import { ballsIn, runsOff } from '../live/matchView.js';

const RESULT = { waiting: 'waiting', void: "doesn't count" };

export function Leaderboard({ match, view, user, picks, standing }) {
  const top = match.leaderboard;
  // Someone further down still gets to see where they are.
  const isFurtherDown = standing && !top.some((fan) => fan.userId === user.id);
  const fans = isFurtherDown ? [...top, { ...standing, userId: user.id, name: user.name }] : top;
  const battingIn = (innings) => (innings === view.innings ? view.batting : view.bowling);

  return (
    <section className="leaderboard" aria-label="Leaderboard">
      <p>{POINTS.right} points for the right range, {POINTS.oneOff} for the one next to it.</p>
      {fans.length === 0 ? <p>Nobody has any points yet. Guess the next over and you could be first.</p> : (
        <table>
          <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Points</th></tr></thead>
          <tbody>
            {fans.map((fan) => (
              <tr key={fan.userId} className={fan.userId === user?.id ? 'is-me' : undefined}>
                <td>{fan.rank}</td>
                <th scope="row">{fan.name}{fan.userId === user?.id && ' (you)'}</th>
                <td>{fan.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {picks.length > 0 && (
        <>
          <h2>Your picks in this match</h2>
          <table>
            <thead><tr><th scope="col">Over</th><th scope="col">You said</th><th scope="col">Runs</th><th scope="col">Points</th></tr></thead>
            <tbody>
              {picks.map((pick) => (
                <tr key={`${pick.innings}/${pick.over}`}>
                  <th scope="row">{battingIn(pick.innings).short} {pick.over + 1}</th>
                  <td>{BUCKETS.find((b) => b.id === pick.bucket).label}</td>
                  <td>{runsOff(ballsIn(match, pick))}</td>
                  <td>{pick.points ?? RESULT[pick.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
