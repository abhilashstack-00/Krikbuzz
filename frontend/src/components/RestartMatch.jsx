// For admins: stops the match that's on and starts a new one. Everyone who's watching gets that, so
// it takes two taps, and says in between what will happen.

import { useState } from 'react';
import { request } from '../fan/api.js';

export function RestartMatch({ matchId, account }) {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null); // what the server says once it's on its way
  const [error, setError] = useState(null);

  async function restart() {
    setBusy(true);
    setError(null);
    try {
      const { message } = await request(`/admin/matches/${matchId}/restart`, { method: 'POST', token: account.token });
      setAnswer(message);
    } catch (err) {
      if (err.status === 401) account.logOut(); // the login has expired, and now the dialog asks for a new one
      else setError(err.message);
    }
    setBusy(false);
  }

  return (
    <details className="restart">
      <summary>Restart the match</summary>
      <p role="status">{answer ?? "This match stops for everyone who's watching, and a new one starts with a new toss. Fans keep their points."}</p>
      {error && <p className="problem" role="alert">{error}</p>}
      {!answer && <button type="button" className="main-action" disabled={busy} onClick={restart}>Restart now</button>}
    </details>
  );
}
