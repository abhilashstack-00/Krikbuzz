// The AI's half of the commentary. Every ball already has a plain line that says what happened,
// "Bhutia to Menon, FOUR", and a line from the simulator on how it happened, "short and wide, cut past
// point". The AI turns that second line into commentary. It isn't allowed to add anything to it.
//
// It writes about a whole over at once, right after the over's last ball. Asking after every ball
// would take 28,800 requests a day, and the best models allow 500 for free. Overs that nobody is
// watching are left out for the same reason.
//
// Nothing waits for the AI. The ball and its own two lines are out long before, and when there's no
// answer, those are what fans see.

const { describeBall } = require('../cricket/format');
const { saveCommentary } = require('../db/balls');

const INSTRUCTIONS = `You write the live text commentary of a T20 cricket match. You get one over: who bowls it, and the match data on each ball, which is the result and then how it happened. Write one sentence for each ball that tells a fan how it happened.

Say it in your own words and never copy the data, but don't add anything to it. Keep the place where the ball went. Never mention another place or shot, a fielder, a dropped catch, an appeal, the umpire or the crowd. Leave out the runs, because the fan has just seen them. No names, no numbers, and say batter, never he, she or batsman.

Write like someone who types along with a live match: plain, quick and varied, 5 to 14 words, with no grand adjectives. Leave out "the delivery" and "the batter" where you can, never start with a word that ends in -ing, and start every sentence of an over differently.

For example:
"Rao to Iyer, FOUR: short and wide, cut past point" could become "Too much width, and it's cut away past point."
"Rao to Iyer, no run: good length outside off, left alone" could become "Nothing to play at outside off, so it's left alone."
"Rao to Iyer, 1 run: full and straight, pushed down to long-on" could become "Right up to the bat, and eased down to long-on."
"Rao to Iyer, 2 runs: short at the ribs, pulled into the gap at deep midwicket" could become "Dug in at the ribs, but the pull finds the gap at deep midwicket."
"Rao to Iyer, wide: down the leg side" could become "Strays too far down leg."
"Rao to Iyer, OUT! Dev Iyer caught: slower ball on off stump, chipped to mid-off" could become "The slower ball does the trick, chipped gently to mid-off."`;

// The things an AI likes to add: places on the field, kinds of ball, and what goes on around them.
const CLAIMS = new RegExp(`\\b(${[
  'slip', 'gully', 'point', 'backward', 'cover', 'extra', 'mid[- ]?off', 'mid[- ]?on', 'mid[- ]?wicket',
  'square', 'fine', 'third', 'long[- ]off', 'long[- ]on', 'long leg', 'deep', 'middle', 'keeper',
  'bouncer', 'yorker', 'full toss', 'slower', 'quicker', 'swing', 'seam',
  'drop', 'div', 'appeal', 'umpire', 'crowd',
].join('|')})`, 'gi');
// Mid off, mid-off and midoff are the same place.
const claimsIn = (text) => (text.match(CLAIMS) ?? []).map((claim) => claim.toLowerCase().replace(/[- ]/g, ''));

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

  // What the AI gets to see: both lines of each ball, and what the last ball did to the match. Showing
  // it its earlier sentences too, so that it wouldn't repeat itself, made it copy most of them.
  function facts(balls, match) {
    const { over: number, innings, bowler } = balls[0];
    const { name, bowl } = ctx.players[bowler];
    return [
      `Over ${number + 1} of ${ctx.oversPerInnings}, bowled by ${name} (${bowl.type}).`,
      ...balls.map((ball, i) => `${i + 1}. ${describeBall(ctx, ball)}: ${ball.how}`),
      match.result && `The last ball ends the match: ${match.result.text}.`,
      match.innings > innings && 'The last ball ends the innings.',
    ].filter(Boolean).join('\n');
  }

  // The AI doesn't always do as it's told. A name or a number could be wrong, and a place or an event
  // that isn't in the ball's own line is made up.
  function isUsable(sentence, ball) {
    if (sentence.length === 0 || sentence.length > 160) return false;
    if (/\d/.test(sentence) || names.test(sentence)) return false;
    const known = claimsIn(ball.how);
    return claimsIn(sentence).every((claim) => known.includes(claim));
  }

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
        .filter((ball) => isUsable(ball.ai, ball));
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
