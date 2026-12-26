// How an innings went and what stood out, in the feed and on the scorecard. text is missing when the AI
// had no answer.
export function InningsSummary({ text, highlights }) {
  return (
    <div className="summary">
      {text && <p>{text}</p>}
      <ul>{highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}</ul>
      {text && <p className="summary-note">Written by an AI, from the scorecard.</p>}
    </div>
  );
}
