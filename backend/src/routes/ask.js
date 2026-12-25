// POST /api/matches/:id/ask   { question }  -> { answer, basedOn, score }
//
// Anyone can ask. Nothing is saved, and only the fan who asked sees the answer. basedOn has the facts
// behind the AI's sentence, and score what the score was at that moment (see src/ask/answerer.js).

const express = require('express');
const { HttpError } = require('../http/errors');
const { rateLimit } = require('../http/rateLimit');
const { readText } = require('../http/readText');

const MAX_LENGTH = 200;

function askRoutes({ answerQuestion, rateLimits }) {
  const router = express.Router({ mergeParams: true });
  // Every question takes one or two of the AI's free requests, and there are only so many a day.
  const questionLimit = rateLimit({ windowMs: 60_000, max: 10, counts: [200, 503], problem: "You're asking too fast.", ...rateLimits.ask });

  router.post('/', questionLimit, async (req, res) => {
    const question = readText(req.body?.question, 'question', MAX_LENGTH);
    if (!answerQuestion) throw new HttpError(503, 'Questions need an AI, and this server has no key for one');
    res.json(await answerQuestion(req.params.id, question));
  });

  return router;
}

module.exports = { askRoutes };
