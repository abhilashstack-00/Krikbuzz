// The words a fan sees when a request fails, with a stand-in for the browser's fetch.

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from '../src/fan/api.js';

const answerWith = (answer) => mock.method(globalThis, 'fetch', async () => answer());
afterEach(() => mock.restoreAll());

test('sends the login and the body, and returns the JSON', async () => {
  const fetched = answerWith(() => Response.json({ prediction: 'saved' }, { status: 201 }));
  assert.deepEqual(await request('/matches/demo/predictions', { method: 'POST', token: 'abc', body: { over: 3 } }), { prediction: 'saved' });
  const [url, options] = fetched.mock.calls[0].arguments;
  assert.equal(url, '/api/matches/demo/predictions');
  assert.deepEqual(options, {
    method: 'POST', headers: { authorization: 'Bearer abc', 'content-type': 'application/json' }, body: '{"over":3}',
  });
});

test("passes on the server's own explanation", async () => {
  answerWith(() => Response.json({ error: 'Wrong email or password' }, { status: 401 }));
  await assert.rejects(request('/auth/login'), { message: 'Wrong email or password', status: 401 });
});

test('says so when there is no connection', async () => {
  answerWith(() => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(request('/matches'), { message: "Can't reach the server. Check your connection and try again." });
});

test("explains the host's own error page, which isn't JSON", async () => {
  answerWith(() => new Response('<h1>Bad gateway</h1>', { status: 502 }));
  await assert.rejects(request('/matches'), { message: 'The server is busy. Try again in a moment.', status: 502 });
});
