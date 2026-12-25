// Finds out what a fan's question is about. The AI that does this can't write. It only says how
// likely each option on our lists is, so whatever a question tells it to do, all we get back is
// something from a list.

const { firstAnswer } = require('../ai/firstAnswer');
const { TOPICS } = require('./facts');

// An option counts from here on. That way "Lama or Menon?" finds both players, and "what's the
// score and who's batting?" finds both topics.
const LIKELY = 0.2;

const likely = ({ probabilities }) => Object.keys(probabilities).filter((option) => probabilities[option] >= LIKELY);

const ABOUTS = {
  ...Object.fromEntries(Object.entries(TOPICS).map(([topic, { about }]) => [topic, about])),
  other: "Anything that a scorecard of this match doesn't say: predictions, opinions, the weather, the crowd, other cricket, the players' lives, small talk",
};

// Options without a description speak for themselves.
const withoutDescriptions = (options) => Object.fromEntries(options.map((option) => [option, '']));

const questionsFor = (names, oversPerInnings) => ({
  topic: { type: 'choice', instructions: 'A fan asks this about a live cricket match. What is it about?', criteria: ABOUTS },
  player: {
    type: 'choice',
    instructions: 'Which player does this question name? The name can be misspelled, or only half of it.',
    criteria: { ...withoutDescriptions(names), 'someone else': 'A player who is not on this list', nobody: 'The question names no player' },
  },
  over: {
    type: 'choice',
    instructions: 'Which over is this question about?',
    criteria: {
      ...withoutDescriptions(Array.from({ length: oversPerInnings }, (_, i) => String(i + 1))),
      this: 'The over that is being bowled now',
      last: 'The last over, the one that has just ended',
      none: 'The question is not about one over',
    },
  },
});

// decide comes from ../ai/decisions.js.
function createQuestionReader({ decide, timeoutMs = 5000, hurryMs = 1500 }) {
  // Resolves to { topics, players, over }, which is what factsFor() takes, or to null when the
  // question isn't about anything we know.
  return async function readQuestion(question, match) {
    const ids = Object.fromEntries(Object.values(match.players).map(({ id, name }) => [name, id]));
    const ask = () => decide({
      text: question,
      questions: questionsFor(Object.keys(ids), match.oversPerInnings),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const answers = await firstAnswer([ask, ask], hurryMs); // it mostly takes half a second
    if (!answers || answers.topic.choice === 'other') return null;

    const topics = new Set(likely(answers.topic).filter((topic) => topic !== 'other'));
    const players = likely(answers.player).filter((name) => name in ids).map((name) => ids[name]);
    const over = answers.over.choice;
    // "How many sixes has Lama hit?" is about sixes, and "Who bowled over 10?" is about bowlers. But the
    // answers are in what we know about Lama, and about over 10.
    if (players.length > 0) topics.add('player');
    if (Number(over)) topics.add('over'); // and not for "this", "last" or "none"
    return { topics: [...topics], players, over: over === 'none' ? 'last' : over };
  };
}

module.exports = { createQuestionReader };
