// The AI's half of the commentary. Every ball already has a plain line that says what happened,
// "Bhutia to Menon, FOUR", and the AI adds a sentence on how it happened. The simulator only knows
// the runs and the wickets, so the shot and the fielder are the AI's own idea.
//
// It writes about a whole over at once, right after the over's last ball. Asking after every ball
// would take 28,800 requests a day, and the best models allow 500 for free. Overs that nobody is
// watching are left out for the same reason.
//
// Nothing waits for the AI. The ball and its plain line are out long before, and when there's no
// answer, the plain line is all there is.

const { describeBall } = require('../cricket/format');
const { saveCommentary } = require('../db/balls');

const INSTRUCTIONS = `You add the colour to the live text commentary of a T20 cricket match. You get one over: who bowls it, and for each ball the fact that is already on the page. Write the sentence that follows each fact and says how it happened.

Make up the delivery, the shot and where the ball went, but all of it has to fit the facts. A spinner doesn't bowl bouncers, nobody runs when there is no run, and nobody is out unless the fact says so. Never repeat the fact itself. No names, no numbers, and say batter, never he, she or batsman.

Write like the ball-by-ball text on a cricket site: plain, quick and varied, 4 to 14 words, with no grand adjectives. Start every sentence of an over differently.

For example:
After "Rao to Iyer, FOUR" you could write "Short and wide, cut away past point."
After "Rao to Iyer, no run" you could write "Good length outside off, left alone."
After "Rao to Iyer, 2 runs" you could write "Into the gap at midwicket, and they hurry back for the second."
After "Rao to Iyer, wide" you could write "Too far down the leg side."
After "Rao to Iyer, OUT! Dev Iyer caught" you could write "Slower ball, hit straight up, and mid-on settles under it."`;

// One sentence for each ball.
const schemaFor = (balls) => ({
  type: 'object',
  properties: { sentences: { type: 'array', items: { type: 'string' }, minItems: balls.length, maxItems: balls.length } },
  required: ['sentences'],
});

function startCommentator({ pool, runner, commentary, ask, isWatched }) {
  const { ctx, matchId } = runner;
  const names = new RegExp(`\\b(${Object.values(ctx.players).flatMap((p) => p.name.split(' ')).join('|')})\\b`);
  let over = []; // the balls of the over that's being bowled
  let finished = null; // the over before it and the match right after it, until the AI has been asked

  // What the AI gets to see: the plain lines, and what the last ball did to the match. Showing it
  // its earlier sentences too, so that it wouldn't repeat itself, made it copy most of them.
  function facts(balls, match) {
    const { over: number, innings, bowler } = balls[0];
    const { name, bowl } = ctx.players[bowler];
    return [
      `Over ${number + 1} of ${ctx.oversPerInnings}, bowled by ${name} (${bowl.type}).`,
      ...balls.map((ball, i) => `${i + 1}. ${describeBall(ctx, ball)}`),
      match.result && `The last ball ends the match: ${match.result.text}.`,
      match.innings > innings && 'The last ball ends the innings.',
    ].filter(Boolean).join('\n');
  }

  // The AI doesn't always do as it's told. A name or a number that it made up could be wrong.
  const isUsable = (sentence) => sentence.length > 0 && sentence.length <= 160 && !/\d/.test(sentence) && !names.test(sentence);

  async function writeAboutLastOver() {
    if (!finished || !isWatched()) return;
    const { balls, match } = finished;
    finished = null;
    try {
      const answer = await ask({ instructions: INSTRUCTIONS, input: facts(balls, match), schema: schemaFor(balls) });
      if (!answer) return;
      const { sentences } = answer;
      // Then there's no telling which sentence is about which ball.
      if (sentences.length !== balls.length) throw new Error(`${sentences.length} sentences for ${balls.length} balls`);
      const written = balls
        .map((ball, i) => ({ ...ball, ai: sentences[i].trim() }))
        .filter((ball) => isUsable(ball.ai));
      await saveCommentary(pool, matchId, written);
      for (const ball of written) commentary.emit('written', ball);
    } catch (err) {
      console.error('[commentary] could not write about an over:', err.message);
    }
  }

  runner.on('ball', (ball) => {
    over.push(ball);
    writeAboutLastOver(); // for someone who has come since the last over ended
  });
  runner.on('over_end', () => {
    finished = { balls: over, match: runner.snapshot() };
    over = [];
    writeAboutLastOver();
  });
  runner.on('loop_start', () => {
    finished = null;
    over = [];
  });
}

module.exports = { startCommentator };
