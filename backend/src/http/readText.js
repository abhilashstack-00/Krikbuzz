// Takes a text that a fan typed out of a request, and refuses it with a 400 when there's nothing in it
// or too much of it. `what` is what the fan calls it: a message, a question.

const { HttpError } = require('./errors');

// Matches if there's anything to see. Some characters are invisible without being spaces.
const VISIBLE = /[^\s\p{Cc}\p{Cf}]/u;

function readText(value, what, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!VISIBLE.test(text)) throw new HttpError(400, `Write a ${what} first`);
  // Counted the way people count. For JavaScript's own length, one emoji is 2 or more.
  if ([...text].length > maxLength) throw new HttpError(400, `A ${what} can be up to ${maxLength} characters long`);
  return text;
}

module.exports = { readText };
