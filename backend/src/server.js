// Starts Krikbuzz Live: the HTTP API and the match simulator, in one process.
//
//   npm start

require('./env');
const http = require('node:http');
const pool = require('./db/pool');
const { loadContext } = require('./seed');
const { MatchRunner } = require('./sim/runner');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 4000;
const runner = new MatchRunner({ pool, ctx: loadContext() });
const app = createApp({ pool, runner, jwtSecret: process.env.JWT_SECRET, trustProxy: process.env.TRUST_PROXY === '1' });

// A plain Node HTTP server around the app, so a WebSocket server can share the port later.
const server = http.createServer(app);
server.on('error', (err) => {
  console.error('[api] could not start:', err.message);
  process.exit(1);
});
server.listen(port, () => console.log(`[api] listening on port ${port}`));

runner.on('loop_start', (e) => console.log(`[sim] loop ${e.loop} started at ball ${e.seq + 1}`));
runner.on('match_end', (e) => console.log(`[sim] loop ${e.loop}: ${e.result.text}`));
runner.start().catch((err) => {
  console.error('[sim] could not start:', err.message);
  process.exit(1);
});

// The host sends SIGTERM before it replaces this server. Stop bowling first, which frees
// the match for the new server. Then answer the requests already in progress, and only after
// that close the database pool they need.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[api] ${signal}: shutting down`);
  await runner.stop();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
