import { useEffect, useReducer, useState } from 'react';
import { connect } from './connection.js';
import { applyMessage } from './matchState.js';

// The live match, or null until the first message arrives.
// status is 'connecting', 'live' or 'reconnecting'.
// onMessage is for news that reaches the page in another way than over the live feed.
export function useLiveMatch() {
  const [match, onMessage] = useReducer(applyMessage, null);
  const [status, onStatus] = useState('connecting');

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

  return { match, status, onMessage };
}
