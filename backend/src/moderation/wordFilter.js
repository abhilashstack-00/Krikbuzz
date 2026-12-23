// Finds abuse by looking for words from a list. It's instant, it costs nothing and it can't be
// down, but it only knows the words it has.

const { BLOCKED, RUDE } = require('./blockedWords');

const LOOKALIKES = { $: 's', '@': 'a', '!': 'i', 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' };

// Undoes the usual ways around a filter, and leaves only words with one space between them.
function clean(text) {
  return text
    .normalize('NFKD') // splits accents off their letters, and turns fancy fonts into plain ones
    .replace(/[\u0300-\u036f\ufe0f*\p{Cf}]/gu, '') // f*ck, fück, and characters nobody can see
    .toLowerCase()
    .replace(/[$013457]|(?<=\p{L})[@!](?=\p{L})/gu, (c) => LOOKALIKES[c]) // b1tch, a$$hole
    // fuuuck. Not for two in a row, because that can be another word: "chuttiya" means holidays.
    .replace(/(\p{L})\1{2,}/gu, '$1')
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .trim();
}

const blocked = BLOCKED.map((entry) => ` ${clean(entry)} `);

// "you idiot", "u r such a loser", "tum log bewakoof ho". But not "you call that a stupid shot?"
const RUDE_TO_SOMEONE = new RegExp(
  ' (?:you|u|ur|youre|tu|tum|तू|तुम)'
  + ' (?:(?:are|r|re|is|all|guys|people|lot|just|really|so|such|very|a|an|the|bloody|absolute|total|complete|ek|log|toh|to|एक|लोग) )*'
  + `(?:${RUDE.map(clean).join('|')}) `
);

function hasAbuse(text) {
  const words = ` ${clean(text)} `;
  const joined = words.replace(/(?<= \p{L}) (?=\p{L} )/gu, ''); // f u c k
  return RUDE_TO_SOMEONE.test(words) || blocked.some((entry) => joined.includes(entry));
}

module.exports = { hasAbuse };
