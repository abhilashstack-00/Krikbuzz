// Starts Krikbuzz Live in one process: the website, the HTTP API, the live feed and the match
// simulator.
//
//   npm start

require('./env');
const EventEmitter = require('node:events');
const http = require('node:http');
const path = require('node:path');
const pool = require('./db/pool');
const { loadContext } = require('./seed');
const { createDecisions } = require('./ai/decisions');
const { createGemini } = require('./ai/gemini');
const { createAnswerer } = require('./ask/answerer');
const { startCommentator } = require('./commentary/commentator');
const { startSummarizer } = require('./commentary/summarizer');
const { createAiCheck } = require('./moderation/aiCheck');
const { createModerator } = require('./moderation/moderator');
const { hasAbuse } = require('./moderation/wordFilter');
const { MatchRunner } = require('./sim/runner');
const { createApp } = require('./app');
const { createLiveFeed } = require('./realtime/liveFeed');

const port = Number(process.env.PORT) || 4000;
const runner = new MatchRunner({ pool, ctx: loadContext() });
// These carry news to the live feed: new chat messages from the API, and what the AI writes.
const chat = new EventEmitter();
const commentary = new EventEmitter();

// Without a key there's no AI: only the word filter checks the chat, nobody can ask the match, and the
// summary of an innings has just its highlights.
const aiKey = process.env.GEMINI_API_KEY;
if (!aiKey) console.log('[ai] GEMINI_API_KEY is not set, so the site runs without its AI features');
const decide = createDecisions({ apiKey: aiKey });
const isAbusive = aiKey ? createModerator({ askAI: createAiCheck({ decide }) }) : hasAbuse;
// Someone is waiting for these answers, so this one is less patient than the commentary's, and a model
// that failed is soon asked again.
const write = aiKey ? createGemini({ apiKey: aiKey, timeoutMs: 5000, hurryMs: 1500, restMs: 10_000 }) : async () => null;
const answerQuestion = aiKey ? createAnswerer({ pool, decide, write }) : null;

const app = createApp({
  pool,
  runner,
  chat,
  isAbusive,
  answerQuestion,
  jwtSecret: process.env.JWT_SECRET,
  trustProxy: process.env.TRUST_PROXY === '1',
  siteDir: path.join(__dirname, '../../frontend/dist'), // made by npm run build
});

// A plain Node HTTP server around the app, so the live feed can share its port.
const server = http.createServer(app);
server.on('error', (err) => {
  console.error('[api] could not start:', err.message);
  process.exit(1);
});
const feed = createLiveFeed({ server, pool, runner, chat, commentary });
if (aiKey) startCommentator({ pool, runner, commentary, ask: createGemini({ apiKey: aiKey }), isWatched: feed.isWatched });
startSummarizer({ pool, runner, commentary, write, isWatched: feed.isWatched });
server.listen(port, () => console.log(`[api] listening on port ${port}`));

runner.on('loop_start', (e) => console.log(`[sim] loop ${e.loop} started at ball ${e.seq + 1}`));
runner.on('match_end', (e) => console.log(`[sim] loop ${e.loop}: ${e.result.text}`));
runner.start();

// The host sends SIGTERM before it replaces this server. Stop bowling first, which frees
// the match for the new server. Then hang up on the live feed, because server.close() waits for
// every open connection and those would stay open for hours. Then answer the requests already
// in progress, and only after that close the database pool they need.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[api] ${signal}: shutting down`);
  await runner.stop();
  feed.close();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
