// The service worker, with stand-ins for the phone's caches, the server and the browser's events.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');

let phone; // the caches, by release: what's in each, by address
let server; // what the server says to a request for an address

beforeEach(() => {
  phone = new Map();
  server = (address) => new Response(`${address} from the server`);
});

const noConnection = () => { throw new TypeError('Failed to fetch'); };
const addressOf = (request) => (request.url ?? request).replace('https://site', '');

// Runs the service worker of one release, up to the point where it has taken over the page.
async function takeOver(release, files) {
  const handlers = {};
  vm.runInNewContext(source.replace('__BUILD__', JSON.stringify({ release, files })), {
    URL,
    AbortSignal: { timeout: () => AbortSignal.timeout(1) }, // so no test has to wait for 3 seconds
    fetch: async (request, { signal } = {}) => server(addressOf(request), signal),
    caches: {
      open: async (name) => ({
        addAll: async (files) => phone.set(name, new Map(await Promise.all(files.map(async (file) => [file, await server(file)])))),
      }),
      keys: async () => [...phone.keys()],
      delete: async (name) => phone.delete(name),
      match: async (request) => [...phone.values()].map((cache) => cache.get(addressOf(request))).find(Boolean)?.clone(),
    },
    self: {
      location: { origin: 'https://site' },
      skipWaiting() {},
      clients: { claim: async () => {} },
      addEventListener: (type, handler) => { handlers[type] = handler; },
    },
  });
  for (const type of ['install', 'activate']) {
    let work;
    handlers[type]({ waitUntil: (promise) => { work = promise; } });
    await work;
  }

  // The text a request ends up with, or 'not its business' when the service worker stays out of it.
  return async (url, request) => {
    let answer;
    handlers.fetch({
      request: { url: new URL(url, 'https://site').href, method: 'GET', mode: 'cors', ...request },
      respondWith: (promise) => { answer = promise; },
    });
    return answer ? (await answer).text() : 'not its business';
  };
}

const page = { mode: 'navigate' };

test('without a connection, the page and its files come from the phone', async () => {
  const ask = await takeOver('one', ['/', '/assets/index-1.js']);
  server = noConnection;
  assert.equal(await ask('/', page), '/ from the server');
  assert.equal(await ask('/?from=a-friend', page), '/ from the server');
  assert.equal(await ask('/assets/index-1.js'), '/assets/index-1.js from the server');
});

test('with a connection, the page always comes from the server', async () => {
  const ask = await takeOver('one', ['/']);
  server = () => new Response('a newer page');
  assert.equal(await ask('/', page), 'a newer page');
  server = () => new Response('Cannot GET /scores', { status: 404 });
  assert.equal(await ask('/scores', page), 'Cannot GET /scores');
});

test("a server that's down or takes too long doesn't stop the page from opening", async () => {
  const ask = await takeOver('one', ['/']);
  server = () => new Response("the host's own error page", { status: 502 });
  assert.equal(await ask('/', page), '/ from the server');
  server = (address, signal) => new Promise((resolve, reject) => { // never answers
    signal?.addEventListener('abort', () => reject(signal.reason));
  });
  assert.equal(await ask('/', page), '/ from the server');
});

test('a new release takes the place of the old one', async () => {
  await takeOver('one', ['/', '/assets/index-1.js']);
  const ask = await takeOver('two', ['/', '/assets/index-2.js']);
  assert.deepEqual([...phone.keys()], ['two']);
  // The page from before is still open, and it can go on asking for its own files.
  assert.equal(await ask('/assets/index-1.js'), '/assets/index-1.js from the server');
});

test('a release that only arrived in part leaves the old one alone', async () => {
  await takeOver('one', ['/']);
  server = noConnection;
  await assert.rejects(takeOver('two', ['/', '/assets/index-2.js']));
  assert.deepEqual([...phone.keys()], ['one']);
});

test('stays out of the API, other sites and anything that is sent', async () => {
  const ask = await takeOver('one', ['/']);
  assert.equal(await ask('/api/matches'), 'not its business');
  assert.equal(await ask('https://elsewhere/'), 'not its business');
  assert.equal(await ask('/', { method: 'POST' }), 'not its business');
});
