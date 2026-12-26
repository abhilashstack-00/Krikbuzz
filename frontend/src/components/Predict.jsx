// The prediction game, at the foot of the board. Three plates hang there, one for each range of
// runs. Picking one takes the other two off their hooks, and the next over hangs up a new set.

import { BUCKETS, POINTS } from '../../../backend/src/cricket/predictions.mjs';
import { ballsIn, runsOff } from '../live/matchView.js';
import { sameOver } from '../fan/usePredictions.js';
import { when } from '../when.js';

const RULES = `${POINTS.right} points if you're right, ${POINTS.oneOff} if you're close.`;

// 1st, 2nd, 3rd, 4th. English has a rule for this that 11th and 12th don't follow, and the
// browser knows it.
const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });
const ordinal = (n) => `${n}${{ one: 'st', two: 'nd', few: 'rd', other: 'th' }[ordinals.select(n)]}`;

function question(match, open, savedAt) {
  if (savedAt) return 'No connection right now';
  if (match.result) return 'Guess again in the next match.';
  if (!open) return 'Last over, so nothing left to guess.';
  if (open.innings === 2 && open.over === 0) return 'Runs in over 1 of the chase?';
  return `How many runs in over ${open.over + 1}?`;
}

// How the pick before this one is doing. These all fit on one line of a phone, so the page below
// stays where it is when they change.
function news(pick, runs) {
  const over = `Over ${pick.over + 1}`;
  if (pick.status === 'void') return `${over} was cut short. It doesn't count.`;
  if (pick.status === 'scored') return `${over} went for ${runs}. You said ${pick.bucket}.`;
  return `${over}: you said ${pick.bucket}, ${runs} run${runs === 1 ? '' : 's'} so far.`;
}

// What it earned, on a plate of its own. An empty hook until the over has been scored.
function Earned({ points }) {
  if (points === null) return <span className="hook" />;
  return <span className={`plate ${points === POINTS.right ? 'plate-right' : ''}`} aria-hidden="true">{points > 0 && '+'}{points}</span>;
}

// savedAt is only there without a connection. Then nobody can guess, and this says how old the score is.
// picks, standing, error and predict come from usePredictions().
export function Predict({ match, open, savedAt, picks, standing, error, predict, loggedIn, onLogIn }) {
  const pick = open && picks.find((p) => sameOver(p, open));
  const before = picks.find((p) => p !== pick);
  const runs = before && runsOff(ballsIn(match, before));

  return (
    <section className="predict" aria-label="Predict the next over">
      <h3>{question(match, open, savedAt)}</h3>
      {open && <p className="locks">{open.locksIn === 1 ? 'Locks next ball' : `Locks in ${open.locksIn} balls`}</p>}
      <ul className="choices">
        {BUCKETS.map(({ id }) => {
          const hangs = open && (!pick || pick.bucket === id);
          return (
            <li key={id}>
              <button
                type="button"
                disabled={!hangs}
                aria-pressed={pick?.bucket === id}
                onClick={() => { if (!loggedIn) onLogIn(); else if (!pick) predict(id); }}
              >
                {hangs ? <span key={`${match.loop}/${open.innings}/${open.over}`} className="plate">{id}</span> : <span className="hook" />}
                <span className="sr-only">{hangs ? ' runs' : `${id} runs`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="picked">
        {savedAt && <p>This is the score from {when(savedAt)}. It catches up by itself once you're back online.</p>}
        {!savedAt && error && <p className="problem" role="alert">{error}</p>}
        {!savedAt && !error && (
          <>
            {before && <Earned key={before.over} points={before.points} />}
            <div>
              {before && <p>{news(before, runs)}</p>}
              {loggedIn
                ? <p>{standing ? `You're ${ordinal(standing.rank)} with ${standing.points} points.` : RULES}</p>
                : <p>{RULES} <button type="button" className="link" onClick={onLogIn}>Log in to play</button></p>}
            </div>
          </>
        )}
        {/* Reads the points out once, instead of the runs after every ball. */}
        <p className="sr-only" role="status">{before?.status === 'scored' && `${news(before, runs)} That's ${before.points} points.`}</p>
      </div>
    </section>
  );
}
