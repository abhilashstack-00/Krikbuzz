// Checks what an AI wrote about a match against the facts it got, because now and then it makes
// something up.

// Digits in any script, and numbers written as words. Four and six aren't on the list, because in
// cricket they're also the names of shots.
const NUMBERS = /\p{Nd}+(?:\.\p{Nd}+)?|\b(?:two|three|five|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|century)\b/gu;
// Many Indian languages have digits of their own, and the AI uses them now and then: ১৩০ is 130. This row has
// all ten of each script, from zero up, so a digit's place in it says which one it is.
const INDIAN_DIGITS = '०१२३४५६७८९০১২৩৪৫৬৭৮৯੦੧੨੩੪੫੬੭੮੯૦૧૨૩૪૫૬૭૮૯୦୧୨୩୪୫୬୭୮୯௦௧௨௩௪௫௬௭௮௯౦౧౨౩౪౫౬౭౮౯೦೧೨೩೪೫೬೭೮೯൦൧൨൩൪൫൬൭൮൯';
const withPlainDigits = (text) => text.replace(new RegExp(`[${INDIAN_DIGITS}]`, 'g'), (digit) => INDIAN_DIGITS.indexOf(digit) % 10);

// 7.50 and 7.5 are the same number. A word stays a word.
const numbersIn = (text) => (withPlainDigits(text).toLowerCase().match(NUMBERS) ?? []).map((n) => (Number.isNaN(Number(n)) ? n : Number(n)));

// Whether every number, player and team in the text is in the facts as well.
function isBackedUp(text, facts, { players, teams }) {
  const known = facts.join(' ');
  const numbers = new Set(numbersIn(known));
  const names = [...Object.values(players), ...Object.values(teams)].flatMap(({ name }) => name.split(' '));
  return numbersIn(text).every((n) => numbers.has(n)) && names.every((name) => !text.includes(name) || known.includes(name));
}

module.exports = { isBackedUp };
