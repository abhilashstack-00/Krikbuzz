import { useEffect, useReducer, useState } from 'react';
import { connect } from './connection.js';
import { applyMessage } from './matchState.js';
import { readSavedMatch, saveMatch } from './savedMatch.js';

// Most breaks are shorter than this. After it, the page says that it's offline.
const OFFLINE_AFTER_MS = 3000;

// The live match, or null until the first message arrives.
// status is 'connecting', 'live', 'reconnecting' or 'offline'. Offline, the match is as it was at
// savedAt, which is null the rest of the time.
// onMessage is for news that reaches the page in another way than over the live feed.
export function useLiveMatch() {
  const [match, onMessage] = useReducer(applyMessage, null);
  const [status, onStatus] = useState('connecting');
  const [savedAt, setSavedAt] = useState(null);
  const isLive = status === 'live';

  useEffect(() => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const feed = connect({ url: `${scheme}://${location.host}/ws?matchId=demo`, onMessage, onStatus });
    feed.setVisibility(document.visibilityState);
    // The browser often knows about a lost or returning signal before the connection does.
    const onVisibility = () => {
      feed.setVisibility(document.visibilityState);
      if (!document.hidden) feed.retryNow();
    };
    window.addEventListener('offline', feed.lost);
    window.addEventListener('online', feed.retryNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('offline', feed.lost);
      window.removeEventListener('online', feed.retryNow);
      document.removeEventListener('visibilitychange', onVisibility);
      feed.close();
    };
  }, []);

  // After every ball, and once more with the result and with each summary.
  useEffect(() => {
    if (isLive && match) saveMatch(match);
  }, [isLive, match?.balls, match?.result, match?.inningsSummaries]);

  // Without a connection, the page goes on with what was saved last. It waits a little, unless the browser
  // knows that there's no signal, or the first try has failed and the screen is still empty.
  useEffect(() => {
    if (isLive) {
      setSavedAt(null);
      return undefined;
    }
    const canWait = navigator.onLine && (match || status === 'connecting');
    const timer = setTimeout(() => {
      const saved = readSavedMatch();
      if (!saved) return;
      onMessage({ type: 'saved', match: saved.match });
      setSavedAt(saved.savedAt);
    }, canWait ? OFFLINE_AFTER_MS : 0);
    return () => clearTimeout(timer);
  }, [status]);

  return { match, status: savedAt ? 'offline' : status, savedAt, onMessage };
}
