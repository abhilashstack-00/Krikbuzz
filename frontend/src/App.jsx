import { Board } from './components/Board.jsx';
import { Feed } from './components/Feed.jsx';
import { useLiveMatch } from './live/useLiveMatch.js';
import { matchView } from './live/matchView.js';

export function App() {
  const { match, status } = useLiveMatch();
  const view = match?.battingFirst ? matchView(match) : null; // battingFirst comes with the first toss
  const last = match?.balls.at(-1);

  return (
    <main className="screen" style={view && { '--team': view.batting.color }}>
      <title>{view ? `${view.batting.short} ${view.runs}/${view.wickets} (${view.overs}) | Krikbuzz Live` : 'Krikbuzz Live'}</title>
      <Board match={match} view={view} status={status} />
      {view && <Feed match={match} view={view} />}
      {/* Reads each ball out to people using a screen reader. */}
      <p className="sr-only" aria-live="polite">{last?.commentary && `${last.commentary}. ${view.runs} for ${view.wickets}.`}</p>
    </main>
  );
}
