// Asks Gemini Decision 2 to judge a text. It can't write anything. It answers a yes/no question
// with how likely a yes is, from 0 to 1, and a list of options with how likely each of them is.
// https://aistudio.google.com/docs/decisions-api

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/decisions';

// Google's own filter stops the worst texts before the model sees them, with one of these.
const STOPPED = ['safety', 'prohibited_content', 'blocklist', 'content_blocked'];

function createDecisions({ apiKey, url = GEMINI }) {
  // Resolves to the answers, under the names of the questions, or to null if the filter stopped it.
  return async function decide({ text, questions, signal }) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ model: 'gemini-decision-2', input: text, questions }),
      signal,
    });
    const { answers, error } = await res.json();
    if (STOPPED.includes(error?.code)) return null;
    for (const name of Object.keys(questions)) {
      if (!answers?.[name]) throw new Error(`Gemini answered ${res.status}: ${error?.message ?? `nothing about "${name}"`}`);
    }
    return answers;
  };
}

module.exports = { createDecisions };
