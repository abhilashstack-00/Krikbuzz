// What the tests that talk to a real server share.

const { once } = require('node:events');

const JWT_SECRET = 'a-test-secret-that-is-longer-than-32-characters';

// Starts an app on a free port. call() sends it a request and returns the status, the headers and
// the parsed JSON body.
async function serve(app) {
  const server = app.listen(0);
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, rawBody } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined || rawBody !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)) });
    return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
  }

  return { call, stop: () => { server.close(); server.closeAllConnections(); } };
}

module.exports = { JWT_SECRET, serve };
