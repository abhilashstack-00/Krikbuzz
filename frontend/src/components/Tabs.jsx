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

// The tabs stay on screen while you scroll. Without this, a new tab would start as far down as the
// one before it was scrolled.
function showTop({ currentTarget }) {
  const side = currentTarget.parentElement;
  if (side.getBoundingClientRect().top < 0) side.scrollIntoView();
}

export function Tabs({ current }) {
  return (
    <nav className="tabs" onClick={showTop}>
      {Object.entries(TABS).map(([tab, name]) => (
        <a key={tab} href={`#${tab}`} aria-current={tab === current ? 'page' : undefined}>{name}</a>
      ))}
    </nav>
  );
}
