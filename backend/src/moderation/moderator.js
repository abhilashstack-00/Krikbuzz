// Decides whether a chat message is abusive. The word filter goes first, because it's instant and
// free. An AI then reads what got past it, because abuse doesn't need a rude word: "go back to
// where you came from" has none.
//
// The chat has to keep working when the AI doesn't. If an answer takes more than 3 seconds, or
// doesn't come at all, the message goes through. The AI then gets half a minute's rest, or every
// message would be 3 seconds late for as long as it's down.

const { hasAbuse } = require('./wordFilter');

// How sure the AI must be before a message is refused, from 0 to 1. In scripts/try-ai-check.js
// abuse scores 0.67 or more, and cricket talk 0.4 or less.
const SURE_ENOUGH = 0.6;

function createModerator({ askAI, timeoutMs = 3000, restMs = 30_000 }) {
  let restUntil = 0;

  return async function isAbusive(text) {
    if (hasAbuse(text)) return true;
    if (Date.now() < restUntil) return false;
    try {
      return (await askAI(text, AbortSignal.timeout(timeoutMs))) >= SURE_ENOUGH;
    } catch (err) {
      restUntil = Date.now() + restMs;
      console.error('[chat] the AI check failed, so only the word filter is checking messages:', err.message);
      return false;
    }
  };
}

module.exports = { createModerator, SURE_ENOUGH };
