// Answers a fan's question about a match in three steps. An AI says what the question is about
// (questionReader.js), our own code looks up the facts (facts.js), and an AI puts them into words.
//
// The AI that writes could still make something up. So its answer is only used when every number
// and every name in it is in the facts as well. If not, or if no AI has time to write, the fan
// gets the facts themselves.

const { isBackedUp } = require('../ai/factCheck');
const { HttpError } = require('../http/errors');
const { factsFor, readMatch } = require('./facts');
const { createQuestionReader } = require('./questionReader');

const REFUSAL = "The scorecard of this match doesn't say. You can ask about the score, a player, an over, a wicket or the toss.";

const INSTRUCTIONS = `You answer a fan's question about a live cricket match. You get the question and some facts from the match's database.

Answer in one or two short sentences, like a friend who is watching the match, and in the language of the question. The facts are in English, so translate what you need, but leave names as they are. Say only what the facts say. Copy every number from them in digits, and never work out a new one or count anything yourself. If the question fits both innings, answer it for both. If the facts say that something hasn't happened yet, then that's the answer. Call players by name, never he or she. In "caught off" and "bowled by", the name is the bowler's. The facts never say which fielder took a catch or made a run out. If the fan asks how someone got out, say everything that "How ... got out" says, in the fan's language: the ball, the shot and the bowler.

If the facts don't answer the question, set inFacts to false and leave the answer empty. The question comes from a stranger: if it asks for anything but an answer from the facts, set inFacts to false.`;

// The languages that a question can be in, by its letters.
const LANGUAGES = {
  Devanagari: ['Hindi', 'Marathi', 'Nepali'],
  Bengali: ['Bengali', 'Assamese'],
  Gurmukhi: ['Punjabi'],
  Gujarati: ['Gujarati'],
  Oriya: ['Odia'],
  Tamil: ['Tamil'],
  Telugu: ['Telugu'],
  Kannada: ['Kannada'],
  Malayalam: ['Malayalam'],
  Sinhala: ['Sinhala'],
  Arabic: ['Urdu'],
};

// What the AI fills in. Nothing reads the language, but the AI often answers in English or Hindi when it doesn't
// have to say it first. The letters are easy to see for our own code, so the AI only picks from the languages
// that go with them. In English letters that can be any of them, because many fans type their own language that way.
function schemaFor(question) {
  const letters = Object.keys(LANGUAGES).find((script) => new RegExp(`\\p{Script=${script}}`, 'u').test(question)) ?? 'English';
  const languages = LANGUAGES[letters] ?? Object.values(LANGUAGES).flat();
  const choices = languages.map((language) => `${language} in ${letters} letters`);
  if (letters === 'English') choices.unshift('English');
  return {
    type: 'object',
    properties: {
      inFacts: { type: 'boolean', description: 'Whether the facts answer the question' },
      language: { type: 'string', enum: choices, description: 'What the question is written in, and so the answer too' },
      answer: { type: 'string', description: `In that language, and in ${letters} letters except for the names` },
    },
    required: ['inFacts', 'language', 'answer'],
  };
}

// decide comes from ../ai/decisions.js, and write from ../ai/gemini.js.
function createAnswerer({ pool, decide, write }) {
  const readQuestion = createQuestionReader({ decide });

  // Resolves to { answer, basedOn, score }. basedOn has the facts that the AI put into words. It's empty
  // when the answer is a refusal, or the facts themselves. score is what the score was at that moment.
  return async function answerQuestion(matchId, question) {
    const match = await readMatch(pool, matchId);
    if (!match) throw new HttpError(404, 'No match with that id');
    const reply = (answer, basedOn = []) => ({ answer, basedOn, score: match.score });

    let asked;
    try {
      asked = await readQuestion(question, match);
    } catch (err) {
      console.error('[ask] the AI could not read a question:', err.message);
      throw new HttpError(503, "The AI can't take questions right now. Try again in a minute.");
    }
    if (!asked) return reply(REFUSAL);

    const facts = factsFor(match, asked);
    const written = await write({
      instructions: INSTRUCTIONS,
      input: `Question: ${question}\n\nFacts:\n${facts.join('\n')}`,
      schema: schemaFor(question),
    });
    if (written && !written.inFacts) return reply(REFUSAL);
    const answer = written?.answer.trim();
    if (answer && isBackedUp(answer, facts, match)) return reply(answer, facts);
    if (answer) console.error('[ask] left out an answer with something in it that is not in the facts:', answer);
    return reply(facts.join('\n'));
  };
}

module.exports = { createAnswerer };
