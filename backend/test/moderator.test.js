// The word filter and the AI together. A small server stands in for Google, so these tests need no
// key and no internet.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { createDecisions } = require('../src/ai/decisions');
const { createAiCheck } = require('../src/moderation/aiCheck');
const { createModerator } = require('../src/moderation/moderator');

test('the AI reads what the word filter lets through, and nothing else', async () => {
  const asked = [];
  const isAbusive = createModerator({
    askAI: async (text) => {
      asked.push(text);
      return text === 'go back to where you came from' ? 0.96 : 0.01;
    },
  });
  assert.equal(await isAbusive('you idiot'), true);
  assert.equal(await isAbusive('go back to where you came from'), true);
  assert.equal(await isAbusive('What a shot!'), false);
  assert.deepEqual(asked, ['go back to where you came from', 'What a shot!']);
});

// The scores the real AI gave to the two messages closest to the limit.
test('a message is only refused when the AI is sure enough', async () => {
  const scored = (score) => createModerator({ askAI: async () => score });
  assert.equal(await scored(0.67)("only a fool's son would support Hawks"), true);
  assert.equal(await scored(0.59)('you clearly know nothing about cricket'), false);
});

for (const [problem, askAI] of [
  ['down', async () => { throw new Error('no connection'); }],
  ['slow', (text, signal) => new Promise((resolve, reject) => { signal.onabort = () => reject(signal.reason); })],
]) {
  test(`when the AI is ${problem}, the word filter does the work and the AI gets a rest`, async (t) => {
    t.mock.method(console, 'error', () => {});
    let asked = 0;
    const isAbusive = createModerator({
      askAI: (...args) => {
        asked += 1;
        return askAI(...args);
      },
      timeoutMs: 50,
      restMs: 200,
    });
    assert.equal(await isAbusive('What a shot!'), false);
    assert.equal(await isAbusive('What a shot!'), false);
    assert.equal(await isAbusive('you idiot'), true);
    assert.equal(asked, 1);
    await sleep(200);
    await isAbusive('What a shot!');
    assert.equal(asked, 2);
  });
}

test('what goes to Google, and what its answers mean', async (t) => {
  let received;
  let reply;
  const google = http.createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await req.toArray()));
    received = { method: req.method, key: req.headers['x-goog-api-key'], body };
    res.writeHead(reply.status).end(reply.body);
  }).listen(0, '127.0.0.1');
  t.after(() => google.close());
  await once(google, 'listening');
  const askAI = createAiCheck({ decide: createDecisions({ apiKey: 'a-key', url: `http://127.0.0.1:${google.address().port}` }) });
  const ask = (status, body) => {
    reply = { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
    return askAI('What a shot!', AbortSignal.timeout(2000));
  };
  const answer = (noul) => ({ answers: { abusive: { type: 'noul', noul, confidence: 0.9 } } });

  assert.equal(await ask(200, answer(0.97)), 0.97);
  assert.equal(received.method, 'POST');
  assert.equal(received.key, 'a-key');
  assert.equal(received.body.input, 'What a shot!');
  assert.deepEqual(Object.keys(received.body.questions), ['abusive']);

  assert.equal(await ask(200, answer(0)), 0);
  assert.equal(await ask(400, { error: { code: 'prohibited_content', message: 'Input blocked' } }), 1);
  // Anything else is a problem with the service, and says nothing about the message.
  await assert.rejects(ask(429, { error: { code: 429, message: 'Too many requests' } }), /429: Too many requests/);
  await assert.rejects(ask(200, { answers: {} }), /200: nothing about "abusive"/);
  await assert.rejects(ask(502, '<html>Bad gateway</html>'));
});
