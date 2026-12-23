// What fans say about the match, newest first, with the box to write in on top.

import { useState } from 'react';
import { request } from '../fan/api.js';

const TIME = new Intl.DateTimeFormat([], { timeStyle: 'short' });
const DAY_AND_TIME = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'short' });

// Today's messages only need a time.
function when(at) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  return (isToday ? TIME : DAY_AND_TIME).format(date);
}

function MessageBox({ matchId, account, onMessage, onLogIn }) {
  const { user, token, logOut } = account;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  async function send(event) {
    event.preventDefault();
    if (!user) {
      onLogIn();
      return;
    }
    event.currentTarget.elements.text.focus(); // or a phone would close its keyboard after every message
    setSending(true);
    setError(null);
    try {
      const { message } = await request(`/matches/${matchId}/chat`, { method: 'POST', token, body: { text } });
      onMessage({ type: 'chat', ...message }); // the live feed brings it too, but not while it's reconnecting
      // Clears only what was sent, because they may have typed on in the meantime.
      setText((now) => (now.startsWith(text) ? now.slice(text.length) : now));
    } catch (err) {
      if (err.status === 401) { // the login has expired
        logOut();
        onLogIn();
      } else {
        setError(err.message);
      }
    }
    setSending(false);
  }

  const action = user ? 'Send' : 'Log in';
  return (
    <>
      <form onSubmit={send}>
        <input
          name="text" aria-label="Your message" placeholder="Say something about the match"
          maxLength={500} autoComplete="off" enterKeyHint="send"
          value={text} onChange={(event) => { setText(event.target.value); setError(null); }}
        />
        <button className="main-action" disabled={sending || (user && !text.trim())}>{sending ? 'Sending' : action}</button>
      </form>
      {error && <p className="problem" role="alert">{error}</p>}
    </>
  );
}

export function Chat({ match, account, onMessage, onLogIn }) {
  const isMine = (message) => message.userId === account.user?.id;

  return (
    <section className="chat" aria-label="Chat">
      <MessageBox matchId={match.id} account={account} onMessage={onMessage} onLogIn={onLogIn} />
      {match.chat.length === 0 && <p>Nobody has said anything yet. Who do you think will win?</p>}
      <div role="log" aria-label="Messages">
        <ol>
          {match.chat.map((message) => (
            <li key={message.id} className={isMine(message) ? 'is-me' : undefined}>
              <b>{message.name}{isMine(message) && ' (you)'}</b>
              <time dateTime={message.at}>{when(message.at)}</time>
              <p>{message.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
