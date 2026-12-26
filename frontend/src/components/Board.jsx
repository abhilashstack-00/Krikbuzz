// The scoreboard: everything that is true right now. It works like the hand-operated boards at
// real grounds, with a plate on a hook for each digit.

import { BallMark } from './BallMark.jsx';
import { runsOff } from '../live/matchView.js';

// `places` keeps room for bigger numbers, and shows an empty hook where there is no digit yet.
// The digit is part of the key, so a plate that changes is a new one and swings into place.
function Plates({ value, places }) {
  return [...String(value).padStart(places)].map((digit, i) => (
    digit === ' ' ? <span key={i} className="hook" /> : <span key={`${i}${digit}`} className="plate">{digit}</span>
  ));
}

function Total({ runs = '', wickets = '', overs = '.' }) {
  const [over, ball] = overs.split('.');
  return (
    <div className="total" aria-hidden="true">
      <span className="plates plates-big"><Plates value={runs} places={3} /></span>
      <div>
        <p><span className="plates"><Plates value={wickets} places={1} /></span> {wickets === 1 ? 'wicket' : 'wickets'}</p>
        <p><span className="plates"><Plates value={over} places={2} /><b>.</b><Plates value={ball} places={1} /></span> overs</p>
      </div>
    </div>
  );
}

// The sentence fans look for first: what the batting side needs, or where it's heading.
function Situation({ match, view }) {
  const { toss, home, away, oversPerInnings, result } = match;
  const tossLine = `${toss.winner === home.id ? home.name : away.name} won the toss and chose to ${toss.decision}`;
  const runRate = `Run rate ${view.runRate.toFixed(2)}`;
  let headline = tossLine;
  let detail = view.legalBalls > 0 ? `${runRate}. ${match.venue}` : match.venue;
  if (result) {
    headline = result;
    detail = 'The next match starts in a moment.';
  } else if (view.chase) {
    const { first, runsNeeded, ballsLeft, requiredRate } = view.chase;
    headline = `Need ${runsNeeded} from ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'}`;
    detail = `${view.bowling.name} made ${first.runs}/${first.wickets}. ${runRate}, required ${requiredRate.toFixed(2)}.`;
  } else if (view.legalBalls >= 6) {
    headline = `Heading for ${Math.round(view.runRate * oversPerInnings)}`;
    detail = `${runRate}. ${tossLine}.`;
  }
  return (
    <div className="situation">
      <p className="headline">{headline}</p>
      <p>{detail}</p>
    </div>
  );
}

function ThisOver({ balls }) {
  const toCome = 6 - balls.filter((b) => b.isLegal).length;
  const runs = runsOff(balls);
  return (
    <div className="this-over">
      <h3>This over</h3>
      <ol>
        {balls.map((b) => <li key={b.seq}><BallMark ball={b} /></li>)}
        {Array.from({ length: toCome }, (_, i) => <li key={i} className="ball ball-to-come" aria-hidden="true" />)}
      </ol>
      <p>{runs} run{runs === 1 ? '' : 's'}</p>
    </div>
  );
}

function AtTheCrease({ batters, onStrike, bowler, players }) {
  if (!bowler) return <p className="crease">The openers are walking out.</p>;
  return (
    <table className="crease">
      <tbody>
        {batters.map((b) => (
          <tr key={b.id} className={b.out ? 'is-out' : undefined}>
            <th scope="row">
              {players[b.id]}
              {b.out ? ', out' : b.id === onStrike && <span className="on-strike"><span className="sr-only">, on strike</span></span>}
            </th>
            <td><b>{b.runs}</b> ({b.balls})</td>
          </tr>
        ))}
        <tr className="bowler">
          <th scope="row">{players[bowler.id]}, bowling</th>
          <td><b>{bowler.wickets}/{bowler.runs}</b> ({bowler.overs})</td>
        </tr>
      </tbody>
    </table>
  );
}

const STATUS_TEXT = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', offline: 'Offline' };

// user is whoever is logged in, or null. children go at the foot of the board.
export function Board({ match, view, status, user, onAccount, children }) {
  return (
    <section className="board" aria-label="Score">
      <header>
        <h1>Krikbuzz Live</h1>
        <p className={`status status-${status}`} role="status">{STATUS_TEXT[status]}</p>
        <button type="button" className="account" onClick={onAccount}>{user ? user.name.split(' ')[0] : 'Log in'}</button>
      </header>
      {view ? (
        <>
          <h2>{view.batting.name}</h2>
          <Total runs={view.runs} wickets={view.wickets} overs={view.overs} />
          <p className="sr-only">{view.runs} for {view.wickets} after {view.overs} overs</p>
          <Situation match={match} view={view} />
          <ThisOver balls={view.thisOver} />
          <AtTheCrease batters={view.batters} onStrike={match.result ? null : view.onStrike} bowler={view.bowler} players={match.players} />
          {children}
        </>
      ) : (
        <>
          <h2>{status === 'reconnecting' ? "Can't reach the match" : 'Getting the score'}</h2>
          <Total />
          {status === 'reconnecting' && <p className="situation">Trying again every few seconds. Check your connection if this doesn't change.</p>}
        </>
      )}
    </section>
  );
}
