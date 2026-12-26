import { Activity, useState } from 'react';
import { AccountDialog } from './components/AccountDialog.jsx';
import { Ask } from './components/Ask.jsx';
import { Board } from './components/Board.jsx';
import { Chat } from './components/Chat.jsx';
import { Feed } from './components/Feed.jsx';
import { Leaderboard } from './components/Leaderboard.jsx';
import { Predict } from './components/Predict.jsx';
import { Scorecard } from './components/Scorecard.jsx';
import { Tabs, useTab } from './components/Tabs.jsx';
import { useAccount } from './fan/useAccount.js';
import { usePredictions } from './fan/usePredictions.js';
import { useLiveMatch } from './live/useLiveMatch.js';
import { matchView } from './live/matchView.js';

export function App() {
  const { match, status, savedAt, onMessage } = useLiveMatch();
  const view = match?.battingFirst ? matchView(match) : null; // battingFirst comes with the first toss
  const account = useAccount();
  const game = usePredictions({ match, view, account, offline: savedAt !== null });
  const [showAccount, setShowAccount] = useState(false);
  const tab = useTab();
  const last = match?.balls.at(-1);
  const openAccount = () => setShowAccount(true);

  return (
    <main className="screen" style={view && { '--team': view.batting.color }}>
      <title>{view ? `${view.batting.short} ${view.runs}/${view.wickets} (${view.overs}) | Krikbuzz Live` : 'Krikbuzz Live'}</title>
      <Board match={match} view={view} status={status} user={account.user} onAccount={openAccount}>
        <Predict match={match} open={savedAt ? null : view?.open} savedAt={savedAt} {...game} loggedIn={account.user !== null} onLogIn={openAccount} />
      </Board>
      {view && (
        <div className="side">
          <Tabs current={tab} />
          {tab === 'ball-by-ball' && <Feed match={match} view={view} />}
          {tab === 'scorecard' && <Scorecard match={match} view={view} />}
          {tab === 'leaderboard' && (
            <Leaderboard match={match} view={view} user={account.user} picks={game.picks} standing={game.standing} />
          )}
          {/* These two are only hidden, not removed, so a look at another tab doesn't lose a half-written
              message or the answers. */}
          <Activity mode={tab === 'chat' ? 'visible' : 'hidden'}>
            <Chat match={match} account={account} onMessage={onMessage} onLogIn={openAccount} />
          </Activity>
          <Activity mode={tab === 'ask' ? 'visible' : 'hidden'}>
            <Ask match={match} />
          </Activity>
        </div>
      )}
      {showAccount && <AccountDialog account={account} matchId={match?.id} onClose={() => setShowAccount(false)} />}
      {/* Reads each ball out to people using a screen reader. */}
      <p className="sr-only" aria-live="polite">{last?.commentary && `${last.commentary}. ${view.runs} for ${view.wickets}.`}</p>
    </main>
  );
}
