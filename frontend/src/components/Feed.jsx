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
      <div>
        <p>{ball.commentary}</p>
        {ball.ai && <p className="feed-ai">{ball.ai}</p>}
      </div>
    </li>
  );
}

export function Feed({ match, view }) {
  const entries = feedEntries(match, view);
  return (
    <section className="feed" aria-label="Ball by ball">
      {entries.length === 0 && <p>The first ball is coming up.</p>}
      {match.balls.some((b) => b.ai) && <p className="feed-note">An AI imagines the details after each over.</p>}
      <ol>{entries.map((entry) => <Entry key={entry.key} entry={entry} />)}</ol>
    </section>
  );
}
