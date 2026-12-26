// The HTTP API and the website's files. createApp() is handed everything it needs (the database
// pool, the match runner, the JWT secret), so the tests can build one against a test database
// without starting the simulator or using the real port.

const EventEmitter = require('node:events');
const path = require('node:path');
const express = require('express');
const { createAuth } = require('./http/auth');
const { HttpError } = require('./http/errors');
const { hasAbuse } = require('./moderation/wordFilter');
const { askRoutes } = require('./routes/ask');
const { authRoutes } = require('./routes/auth');
const { chatRoutes } = require('./routes/chat');
const { matchRoutes } = require('./routes/matches');
const { predictionRoutes } = require('./routes/predictions');
const { leaderboardRoutes } = require('./routes/leaderboard');
const { simulateRoutes } = require('./routes/simulate');

// `chat` announces each new chat message, and isAbusive(text) decides which ones are refused.
// answerQuestion comes from ask/answerer.js, and is null on a server without an AI.
function createApp({
  pool, runner = null, chat = new EventEmitter(), isAbusive = hasAbuse, answerQuestion = null, jwtSecret, trustProxy = false,
  rateLimits = {}, siteDir = null,
}) {
  const auth = createAuth({ pool, jwtSecret });
  const app = express();
  app.disable('x-powered-by');
  // Behind a host's proxies, req.ip would be the address of one of them. The rate limits need the
  // visitor's own, which is the first one in X-Forwarded-For. Only turn this on if the host throws away
  // what visitors write in that header themselves, as Railway does. Otherwise they can fake an address.
  if (trustProxy) app.set('trust proxy', true);
  app.use(express.json({ limit: '10kb' }));

  // For uptime monitors: can we reach the database, is this server bowling, and how long
  // ago was the last ball saved?
  app.get('/api/health', async (req, res) => {
    let lastBallAt;
    try {
      const { rows } = await pool.query('SELECT max(created_at) AS last_ball_at FROM balls');
      lastBallAt = rows[0].last_ball_at;
    } catch (err) {
      console.error('[api] health check could not reach the database:', err.message);
      return res.status(503).json({ status: 'down', database: 'down' });
    }
    res.json({
      status: 'ok',
      database: 'up',
      // 'waiting' means another server holds the match and this one is ready to take over.
      simulator: runner?.snapshot() ? 'running' : runner?.running ? 'waiting' : 'off',
      lastBallAt,
      secondsSinceLastBall: lastBallAt ? Math.round((Date.now() - lastBallAt.getTime()) / 1000) : null,
      time: new Date(), // the load test needs it, to compare its own clock with this one
    });
  });

  app.use('/api/auth', authRoutes({ pool, auth, rateLimits }));
  app.use('/api/matches', matchRoutes({ pool }));
  app.use('/api/matches/:id/chat', chatRoutes({ pool, auth, chat, isAbusive, rateLimits }));
  app.use('/api/matches/:id/ask', askRoutes({ answerQuestion, rateLimits }));
  app.use('/api/matches/:id/predictions', predictionRoutes({ pool, auth }));
  app.use('/api/matches/:id/leaderboard', leaderboardRoutes({ pool, auth }));
  app.use('/api/matches/:id/simulate', simulateRoutes({ runner, auth }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  if (siteDir) {
    // The build puts a hash of each file's content in its name, so a browser can keep anything
    // in assets/ for good. It checks index.html every time, and that names the newest files.
    app.use('/assets', express.static(path.join(siteDir, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(siteDir));
  }
  app.use(sendError);
  return app;
}

// Postgres's error code for text it can't store, which here means text with a null byte in it.
const UNSTORABLE_TEXT = '22021';

// Turns a thrown error into a JSON reply. Only HttpError messages reach the client. Anything
// unexpected is logged, and the client just gets a 500. Express treats this as the error
// handler because it takes four arguments.
function sendError(err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).set(err.headers).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request body is too large' });
  // Express puts a 4xx status on other requests it can't read, such as a badly encoded URL.
  const status = err.code === UNSTORABLE_TEXT ? 400 : err.status;
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'The request is not valid' });
  console.error(`[api] ${req.method} ${req.originalUrl} failed:`, err);
  return res.status(500).json({ error: 'Something went wrong on our side' });
}

module.exports = { createApp };
