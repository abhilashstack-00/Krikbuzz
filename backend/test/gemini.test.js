// Asking Google's models for an answer. A small server stands in for Google, so these tests need no
// key and no internet.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { createGemini } = require('../src/ai/gemini');

const REQUEST = { instructions: 'Be brief.', input: 'Rao to Iyer, FOUR', schema: { type: 'object' } };

let google;
let received; // every request, in order
let replies; // what each model says: { status, body, afterMs }, or nothing at all for a model that hangs

const answer = (value) => ({
  status: 200,
  body: JSON.stringify({
    steps: [
      { type: 'thought', signature: 'abc' },
      { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(value) }] },
    ],
  }),
});
const refusal = (status, message) => ({ status, body: JSON.stringify({ error: { code: 'some_code', message } }) });

const gemini = (options) => createGemini({ apiKey: 'a-key', url: `http://127.0.0.1:${google.address().port}`, models: ['first', 'second'], ...options });
const askedModels = () => received.map((r) => r.body.model);

before(async () => {
  google = http.createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await req.toArray()));
    received.push({ method: req.method, key: req.headers['x-goog-api-key'], body });
    const reply = replies[body.model];
    if (reply?.afterMs) await sleep(reply.afterMs);
    if (reply) res.writeHead(reply.status).end(reply.body);
  }).listen(0, '127.0.0.1');
  await once(google, 'listening');
});

beforeEach((t) => {
  received = [];
  t.mock.method(console, 'error', () => {});
});

after(() => {
  google.close();
  google.closeAllConnections();
});

test('what goes to Google, and what comes back', async () => {
  replies = { first: answer({ sentences: ['Short and wide.'] }) };
  assert.deepEqual(await gemini()(REQUEST), { sentences: ['Short and wide.'] });

  const [{ method, key, body }] = received;
  assert.deepEqual([method, key], ['POST', 'a-key']);
  assert.deepEqual([body.model, body.system_instruction, body.input], ['first', REQUEST.instructions, REQUEST.input]);
  assert.deepEqual(body.response_format.schema, REQUEST.schema);
  assert.equal(body.store, false);
});

test('when a model has no answer the next one is asked, and the first gets a rest', async () => {
  replies = { first: refusal(503, 'high demand'), second: answer('from the second') };
  const ask = gemini({ restMs: 200 });
  assert.equal(await ask(REQUEST), 'from the second');
  assert.equal(await ask(REQUEST), 'from the second');
  assert.deepEqual(askedModels(), ['first', 'second', 'second']);
  assert.match(console.error.mock.calls[0].arguments.join(' '), /first.*503 high demand/);

  await sleep(300);
  replies.first = answer('from the first');
  assert.equal(await ask(REQUEST), 'from the first');
});

test('when someone is waiting, a slow model gets company, and the first answer counts', async () => {
  const ask = gemini({ hurryMs: 50 });
  replies = { first: { ...answer('from the first'), afterMs: 300 }, second: answer('from the second') };
  assert.equal(await ask(REQUEST), 'from the second');
  assert.deepEqual(askedModels(), ['first', 'second']);

  // The first model was only slow, so it's still the first to be asked. Here the second one hangs.
  replies = { first: { ...answer('from the first'), afterMs: 300 } };
  assert.equal(await ask(REQUEST), 'from the first');
  assert.deepEqual(askedModels(), ['first', 'second', 'first', 'second']);

  // Nobody else is asked when it's quick.
  replies = { first: answer('from the first') };
  assert.equal(await ask(REQUEST), 'from the first');
  assert.equal(received.length, 5);
});

for (const [problem, reply] of [
  ['is over its limit', refusal(429, 'quota exceeded')],
  ['hangs', undefined],
  ['breaks off halfway', { status: 200, body: JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"sentences": ["Short and' }] }] }) }],
  ['sends a web page', { status: 502, body: '<html>Bad gateway</html>' }],
]) {
  test(`when every model ${problem}, there is no answer, and no more requests for a while`, async () => {
    replies = { first: reply, second: reply };
    const ask = gemini({ timeoutMs: 100 });
    assert.equal(await ask(REQUEST), null);
    assert.equal(await ask(REQUEST), null);
    assert.deepEqual(askedModels(), ['first', 'second']);
  });
}
