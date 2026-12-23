// Decides whether a chat message is abusive. The word filter goes first, because it's instant and
// free. An AI then reads what got past it, because abuse doesn't need a rude word: "go back to
// where you came from" has none.
//
// The chat has to keep working when the AI doesn't. If an answer takes more than 2 seconds, or
// doesn't come at all, the message goes through. The AI then gets half a minute's rest, or every
// message would be 2 seconds late for as long as it's down.

const { hasAbuse } = require('./wordFilter');

function createModerator({ askAI, timeoutMs = 2000, restMs = 30_000 }) {
  let restUntil = 0;

  return async function isAbusive(text) {
    if (hasAbuse(text)) return true;
    if (Date.now() < restUntil) return false;
    try {
      return await askAI(text, AbortSignal.timeout(timeoutMs));
    } catch (err) {
      restUntil = Date.now() + restMs;
      console.error('[chat] the AI check failed, so only the word filter is checking messages:', err.message);
      return false;
    }
  };
}

module.exports = { createModerator };
