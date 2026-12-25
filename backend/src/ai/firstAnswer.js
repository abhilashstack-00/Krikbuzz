// Now and then an AI is slow to answer, or a request gets lost on the way. When someone is waiting,
// it's quicker to start a second attempt than to sit out the first.

const { setTimeout: sleep } = require('node:timers/promises');

// attempts is a list of functions that ask an AI. They start one after the other: the next one when
// everything so far has failed, or when there's no answer after hurryMs. The first answer counts.
// Throws the last attempt's error when all of them have failed.
async function firstAnswer(attempts, hurryMs) {
  const running = [];
  for (const attempt of attempts) {
    running.push(attempt());
    const answered = Promise.any(running).then(() => true, () => false);
    if (await Promise.race([answered, sleep(hurryMs, false, { ref: false })])) break;
  }
  return Promise.any(running).catch(({ errors }) => {
    throw errors.at(-1) ?? new Error('there was no one to ask');
  });
}

module.exports = { firstAnswer };
