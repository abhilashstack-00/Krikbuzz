// What to show next to the board. The choice is in the address (#leaderboard), so the back button
// works and a link can open the right one.

import { useSyncExternalStore } from 'react';

const TABS = { 'ball-by-ball': 'Ball by ball', scorecard: 'Scorecard', leaderboard: 'Leaderboard', chat: 'Chat', ask: 'Ask' };

function onHashChange(callback) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

export function useTab() {
  const tab = useSyncExternalStore(onHashChange, () => location.hash.slice(1));
  return tab in TABS ? tab : 'ball-by-ball';
}

export function Tabs({ current }) {
  return (
    <nav className="tabs">
      {Object.entries(TABS).map(([tab, name]) => (
        <a key={tab} href={`#${tab}`} aria-current={tab === current ? 'page' : undefined}>{name}</a>
      ))}
    </nav>
  );
}
