// The logged-in fan's side of the prediction game: their picks in this match, their points and
// rank, and making a new pick. The leaderboard itself is the same for everyone, so that comes
// over the live feed.

import { startTransition, useEffect, useOptimistic, useRef, useState } from 'react';
import { request } from './api.js';

const NO_PICKS = [];

export const sameOver = (a, b) => a.innings === b.innings && a.over === b.over;

export function usePredictions({ match, view, account, offline }) {
  const { token, logOut } = account;
  const [saved, setSaved] = useState({}); // { picks, standing }, and the token and loop they're for
  const [error, setError] = useState(null);
  const lastRequest = useRef(0);

  // Points come in when an over ends, and picks stop counting when the innings or the match
  // does. So whenever this changes, it's time to ask the server again. Coming back online counts too.
  const stage = view && !offline && `${match.loop}/${view.innings}/${Math.floor(view.legalBalls / 6)}/${match.result}`;

  useEffect(() => {
    setError(null); // old news after another over, or a new login
    if (token && stage) load();
  }, [token, stage]);

  async function load() {
    const { id, loop } = match;
    lastRequest.current += 1;
    const number = lastRequest.current;
    try {
      const [{ predictions }, { me }] = await Promise.all([
        request(`/matches/${id}/predictions`, { token }),
        request(`/matches/${id}/leaderboard`, { token }),
      ]);
      // An old request can be answered after a newer one.
      if (number === lastRequest.current) setSaved({ token, loop, picks: predictions, standing: me });
    } catch (err) {
      if (err.status === 401) logOut(); // the login has expired
      // Otherwise the screen keeps what it has, and the end of the next over asks again.
    }
  }

  // Never someone else's picks after a new login, or the last match's after a new toss.
  const mine = saved.token === token;
  const picks = mine && saved.loop === match?.loop ? saved.picks : NO_PICKS;
  // A new pick shows up as soon as it's tapped. When the request is done, React goes back to
  // the picks the server has saved, which by then include it.
  const [shownPicks, showPick] = useOptimistic(picks, (current, pick) => [pick, ...current.filter((p) => !sameOver(p, pick))]);

  function predict(bucket) {
    const { innings, over } = view.open;
    setError(null);
    startTransition(async () => {
      showPick({ innings, over, bucket, points: null, status: 'waiting' });
      try {
        await request(`/matches/${match.id}/predictions`, { method: 'POST', token, body: { innings, over, bucket } });
      } catch (err) {
        setError(err.message);
      }
      await load(); // even after an error, because the pick may have been saved anyway
    });
  }

  return {
    picks: shownPicks, // newest first, like the API sends them
    standing: mine ? saved.standing : null, // { rank, points }, or null before the first points
    error, // why the last pick wasn't saved, or null
    predict,
  };
}
