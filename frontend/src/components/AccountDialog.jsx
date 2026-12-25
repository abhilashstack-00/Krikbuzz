// Logging in, signing up and logging out, and the restart button for admins. It's the browser's own
// dialog, so the focus stays inside it, Escape closes it, and the page behind it can't be clicked.

import { useEffect, useRef, useState } from 'react';
import { RestartMatch } from './RestartMatch.jsx';

export function AccountDialog({ account, matchId, onClose }) {
  const dialog = useRef(null);
  const [isNew, setIsNew] = useState(false); // making an account instead of logging in
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { dialog.current.showModal(); }, []);

  async function submit(event) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError(null);
    try {
      await (isNew ? account.signUp(form) : account.logIn(form));
      dialog.current.close();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function logOut() {
    account.logOut();
    dialog.current.close();
  }

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby="account-title" onClose={onClose}>
      {account.user ? (
        <>
          <h2 id="account-title">{account.user.name}</h2>
          <p>Logged in as {account.user.email}</p>
          <button type="button" className="main-action" onClick={logOut}>Log out</button>
          {account.user.role === 'admin' && matchId && <RestartMatch matchId={matchId} account={account} />}
        </>
      ) : (
        <form onSubmit={submit}>
          <h2 id="account-title">{isNew ? 'Create an account' : 'Log in'}</h2>
          {isNew && (
            <label>Name, as other fans will see it
              <input name="name" autoComplete="name" required maxLength={60} />
            </label>
          )}
          <label>Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <label>Password{isNew && ', at least 8 characters'}
            <input name="password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} required minLength={isNew ? 8 : undefined} />
          </label>
          {error && <p className="problem" role="alert">{error}</p>}
          <button className="main-action" disabled={busy}>{isNew ? 'Create account' : 'Log in'}</button>
          <button type="button" className="link" onClick={() => { setIsNew(!isNew); setError(null); }}>
            {isNew ? 'I already have an account' : 'Create an account'}
          </button>
        </form>
      )}
      <button type="button" className="close" onClick={() => dialog.current.close()} aria-label="Close">×</button>
    </dialog>
  );
}
