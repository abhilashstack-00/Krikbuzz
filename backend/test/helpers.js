// What the tests that talk to a real server share.

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const jwt = require('jsonwebtoken');
const { WebSocket } = require('ws');

const JWT_SECRET = 'a-test-secret-that-is-longer-than-32-characters';

// Starts an app on a free port. call() sends it a request and returns the status, the headers and
// the parsed JSON body.
async function serve(app) {
  const server = app.listen(0);
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, rawBody, headers: extra } = {}) {
    const headers = { ...extra };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined || rawBody !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)) });
    return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
  }

  return { call, server, stop: () => { server.close(); server.closeAllConnections(); } };
}

// Straight into the database, because hashing a password for each fan would be slow. `at` is the
// end of the email address, so that each test file can clear up its own fans.
let fansMade = 0;
async function newFan(pool, at) {
  fansMade += 1;
  const name = `Fan ${fansMade}`;
  const { rows: [{ id }] } = await pool.query(
    "INSERT INTO users (email, password_hash, name) VALUES ($1, 'none', $2) RETURNING id",
    [`fan${fansMade}@${at}`, name]
  );
  return { id: Number(id), name, token: jwt.sign({ sub: id }, JWT_SECRET) };
}

async function waitFor(condition, what) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(5);
  }
}

// Connects to the live feed and keeps everything it's sent.
async function watchFeed(url, options) {
  const socket = new WebSocket(url, options);
  const messages = [];
  socket.on('message', (data) => messages.push(JSON.parse(data)));
  await waitFor(() => messages.length > 0, 'the first message');
  return { socket, messages };
}

module.exports = { JWT_SECRET, serve, newFan, waitFor, watchFeed };
