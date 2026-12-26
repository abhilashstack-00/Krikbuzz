// Sums up each innings once it has ended: three highlights, and a sentence or two on how it went.
//
// An AI does both, but it can't get a highlight wrong, because it only chooses them. It gets the facts
// from our saved balls (see inningsFacts() in ../ask/facts.js) as a numbered list, and answers with three
// of the numbers. The text is its own, so that's only used when every number and name in it is in the
// facts as well.
//
// Like the commentary, this holds nothing up, and an innings that nobody is watching has to wait.

const { isBackedUp } = require('../ai/factCheck');
const { inningsFacts, readMatch } = require('../ask/facts');
const { saveInningsSummary } = require('../db/matches');

const INSTRUCTIONS = `You sum up one innings of a T20 cricket match, for fans who have just seen it end and for those who missed it. You get how it went, and then a numbered list of what stood out.

In highlights, give the numbers of the three that say the most about this innings. Pick three that are about different things.

In text, tell how the innings went from its start to its end, in one or two short sentences, like a friend who saw it. For example: "The Lions were 38 for 4 after 6 overs, but Rao and Iyer put on 85 runs. Then the last 5 overs brought another 61." Say only what the facts say. Copy every number in digits, never work out a new one, and don't say why something happened. Fans can see the total and your highlights next to it, so don't go through those again. Call players by name, never he or she.`;

const schemaFor = (highlights) => ({
  type: 'object',
  properties: {
    highlights: { type: 'array', items: { type: 'integer', minimum: 1, maximum: highlights.length }, minItems: 3, maxItems: 3 },
    text: { type: 'string' },
  },
  required: ['highlights', 'text'],
});

// Resolves to { text, highlights }. Without a usable answer, text is null and the highlights are the
// first three.
async function sumUp(write, match, innings) {
  const { course, highlights } = inningsFacts(match, innings);
  const answer = await write({
    instructions: INSTRUCTIONS,
    input: `${course.join('\n')}\n\n${highlights.map((fact, i) => `${i + 1}. ${fact}`).join('\n')}`,
    schema: schemaFor(highlights),
  });
  if (!answer) return { text: null, highlights: highlights.slice(0, 3) };

  const chosen = [...new Set(answer.highlights)].map((number) => highlights[number - 1]).filter(Boolean);
  const text = answer.text.trim();
  const isUsable = text.length > 0 && text.length <= 400 && isBackedUp(text, [...course, ...highlights], match);
  if (!isUsable) console.error('[summary] left out a text with something in it that is not in the facts:', text);
  return { text: isUsable ? text : null, highlights: chosen.length === 3 ? chosen : highlights.slice(0, 3) };
}

// write comes from ../ai/gemini.js.
function startSummarizer({ pool, runner, commentary, write, isWatched }) {
  let waiting = []; // the innings that have ended while nobody was watching

  async function writeAbout({ matchId, loop, innings }) {
    try {
      const match = await readMatch(pool, matchId);
      if (match.loop !== loop) return; // an admin has just started a new one
      const summary = { matchId, loop, innings, ...await sumUp(write, match, innings) };
      await saveInningsSummary(pool, summary);
      commentary.emit('summary', summary);
    } catch (err) {
      console.error('[summary] could not sum up an innings:', err.message);
    }
  }

  function writeIfWatched() {
    if (isWatched()) waiting.splice(0).forEach(writeAbout);
  }

  runner.on('innings_end', (ended) => {
    waiting.push(ended);
    writeIfWatched();
  });
  runner.on('ball', writeIfWatched); // for someone who has come since
  runner.on('loop_start', () => { waiting = []; });
}

module.exports = { startSummarizer, sumUp };
