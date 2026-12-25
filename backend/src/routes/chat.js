// GET  /api/matches/:id/chat             the last 50 messages, oldest first
// POST /api/matches/:id/chat   { text }  -> 201 { message }
//
// Anyone can read, but writing needs a login. An abusive message gets a 422 and is never saved.
// The others are saved first and then announced on `chat`, which the live feed listens to.

const express = require('express');
const { latestMessages, saveMessage } = require('../db/chat');
const { HttpError } = require('../http/errors');
const { rateLimit } = require('../http/rateLimit');
const { readText } = require('../http/readText');

const MAX_LENGTH = 500;

function chatRoutes({ pool, auth, chat, isAbusive, rateLimits }) {
  const router = express.Router({ mergeParams: true });
  // 5 messages in 10 seconds for each fan. Refused ones count too, or someone could keep changing
  // a word until it gets through.
  const messageLimit = rateLimit({
    windowMs: 10_000,
    max: 5,
    counts: [201, 422],
    by: (req) => req.user.id,
    problem: "You're sending messages too fast.",
    ...rateLimits.chat,
  });

  router.use(async (req, res, next) => {
    const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
    if (rowCount === 0) throw new HttpError(404, 'No match with that id');
    next();
  });

  router.get('/', async (req, res) => {
    res.json({ messages: await latestMessages(pool, req.params.id) });
  });

  router.post('/', auth.requireUser, messageLimit, async (req, res) => {
    const text = readText(req.body?.text, 'message', MAX_LENGTH);
    if (await isAbusive(text)) throw new HttpError(422, "That looks abusive, so it wasn't sent. Reword it and try again.");

    const message = await saveMessage(pool, req.params.id, req.user, text);
    chat.emit('message', message);
    res.status(201).json({ message });
  });

  return router;
}

module.exports = { chatRoutes };
