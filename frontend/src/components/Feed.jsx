// Everything that has happened in this match, newest first.

import { BallMark } from './BallMark.jsx';
import { feedEntries } from '../live/matchView.js';

function Entry({ entry }) {
  if (entry.type === 'over') {
    return <li className="feed-over">End of over {entry.over}: {entry.overRuns} run{entry.overRuns === 1 ? '' : 's'}, {entry.runs}/{entry.wickets}</li>;
  }
  if (entry.type === 'innings') {
    return <li className="feed-innings">{entry.team.name} finish on {entry.runs}/{entry.wickets}</li>;
  }
  const { ball } = entry;
  return (
    <li className="feed-ball">
      <span className="feed-number">{ball.over}.{ball.ball}</span>
      <BallMark ball={ball} />
      <span>{ball.commentary}</span>
    </li>
  );
}

export function Feed({ match, view }) {
  const entries = feedEntries(match, view);
  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {entries.length === 0 && <p>The first ball is coming up.</p>}
      <ol>{entries.map((entry) => <Entry key={entry.key} entry={entry} />)}</ol>
    </section>
  );
}
