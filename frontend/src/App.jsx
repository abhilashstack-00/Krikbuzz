import { useState } from 'react';
import { AccountDialog } from './components/AccountDialog.jsx';
import { Board } from './components/Board.jsx';
import { Feed } from './components/Feed.jsx';
import { Leaderboard } from './components/Leaderboard.jsx';
import { Predict } from './components/Predict.jsx';
import { Tabs, useTab } from './components/Tabs.jsx';
import { useAccount } from './fan/useAccount.js';
import { usePredictions } from './fan/usePredictions.js';
import { useLiveMatch } from './live/useLiveMatch.js';
import { matchView } from './live/matchView.js';

export function App() {
  const { match, status } = useLiveMatch();
  const view = match?.battingFirst ? matchView(match) : null; // battingFirst comes with the first toss
  const account = useAccount();
  const game = usePredictions({ match, view, account });
  const [showAccount, setShowAccount] = useState(false);
  const tab = useTab();
  const last = match?.balls.at(-1);
  const openAccount = () => setShowAccount(true);

  return (
    <main className="screen" style={view && { '--team': view.batting.color }}>
      <title>{view ? `${view.batting.short} ${view.runs}/${view.wickets} (${view.overs}) | Krikbuzz Live` : 'Krikbuzz Live'}</title>
      <Board match={match} view={view} status={status} user={account.user} onAccount={openAccount}>
        <Predict match={match} open={view?.open} {...game} loggedIn={account.user !== null} onLogIn={openAccount} />
      </Board>
      {view && (
        <div className="side">
          <Tabs current={tab} />
          {tab === 'leaderboard'
            ? <Leaderboard match={match} view={view} user={account.user} picks={game.picks} standing={game.standing} />
            : <Feed match={match} view={view} />}
        </div>
      )}
      {showAccount && <AccountDialog account={account} onClose={() => setShowAccount(false)} />}
      {/* Reads each ball out to people using a screen reader. */}
      <p className="sr-only" aria-live="polite">{last?.commentary && `${last.commentary}. ${view.runs} for ${view.wickets}.`}</p>
    </main>
  );
}
