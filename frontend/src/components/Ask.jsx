// Questions about the match, which the server answers from the scorecard. The newest is on top, and
// they're only kept while the page is open.

import { useState } from 'react';
import { request } from '../fan/api.js';

const EXAMPLES = ["Who's the top scorer?", 'How is Lama doing?', 'What happened last over?', 'Kaun jeet raha hai?'];

export function Ask({ match }) {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(null); // the question that's being looked up
  const [answers, setAnswers] = useState([]);
  const [error, setError] = useState(null);

  async function ask(question) {
    if (asking) return;
    setAsking(question);
    setError(null);
    try {
      const reply = await request(`/matches/${match.id}/ask`, { method: 'POST', body: { question } });
      setAnswers((earlier) => [{ question, ...reply }, ...earlier]);
      setText((now) => (now === question ? '' : now)); // they may be typing the next one already
    } catch (err) {
      setError(err.message);
    }
    setAsking(null);
  }

  function onSubmit(event) {
    event.preventDefault();
    const box = event.currentTarget.elements.question;
    if (matchMedia('(pointer: coarse)').matches) box.blur(); // or a phone's keyboard would cover the answer
    else box.focus();
    ask(text);
  }

  // The match moves on every 3 seconds, so an answer says which score it goes with.
  function scoreLine({ battingTeam, runs, wickets, overs }) {
    const { short } = [match.home, match.away].find((team) => team.id === battingTeam);
    return `${short} ${runs}/${wickets} (${overs})`;
  }

  return (
    <section className="talk" aria-label="Ask the match">
      <form onSubmit={onSubmit}>
        <input
          name="question" aria-label="Your question" placeholder="Ask about this match"
          maxLength={200} autoComplete="off" enterKeyHint="send"
          value={text} onChange={(event) => { setText(event.target.value); setError(null); }}
        />
        <button className="main-action" disabled={asking !== null || !text.trim()}>Ask</button>
      </form>
      {error && <p className="problem" role="alert">{error}</p>}
      <ul className="examples" aria-label="Examples">
        {EXAMPLES.map((question) => (
          <li key={question}><button className="link" onClick={() => ask(question)}>{question}</button></li>
        ))}
      </ul>
      {!asking && answers.length === 0 && (
        <p>Ask about the score, a player, an over or a wicket. The numbers come from the scorecard, and an AI puts them into words.</p>
      )}
      <div role="log" aria-label="Answers">
        <ol>
          {asking && <li><b>{asking}</b><p>Looking it up</p></li>}
          {answers.map(({ question, answer, basedOn, score }, i) => (
            <li key={answers.length - i}>
              <b>{question}</b>
              <span className="asked-at">{scoreLine(score)}</span>
              <p className="answer">{answer}</p>
              {basedOn.length > 0 && (
                <details>
                  <summary>From the scorecard</summary>
                  {basedOn.map((fact) => <p key={fact}>{fact}</p>)}
                </details>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
