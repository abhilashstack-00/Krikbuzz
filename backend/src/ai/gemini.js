// Gets an answer in a fixed JSON shape from one of Google's AI models.
// https://aistudio.google.com/docs/structured-output
//
// On the free plan every model has its own daily limit, and any of them can be too busy to answer.
// So there's a list, and the first model that answers does the job. One that fails isn't asked
// again for a minute, or every request would have to wait for it first.

const { firstAnswer } = require('./firstAnswer');

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/interactions';

// Each of these allows 500 free requests a day.
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];

// A model gets timeoutMs to answer. With a shorter hurryMs, the next model is asked as well after that
// time, and whichever answers first does the job.
function createGemini({ apiKey, url = GEMINI, models = MODELS, timeoutMs = 10_000, hurryMs = timeoutMs, restMs = 60_000 }) {
  const restUntil = new Map();

  async function askModel(model, { instructions, input, schema }) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        model,
        system_instruction: instructions,
        input,
        response_format: { type: 'text', mime_type: 'application/json', schema },
        generation_config: { thinking_level: 'minimal' }, // these are easy questions, and it's faster
        store: false, // or Google would keep the request for a day
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const { steps, error } = await res.json();
    if (error) throw new Error(`${res.status} ${error.message}`);
    const { content } = steps.findLast((step) => step.type === 'model_output');
    return JSON.parse(content.map((part) => part.text).join(''));
  }

  async function tryModel(model, request) {
    try {
      return await askModel(model, request);
    } catch (err) {
      restUntil.set(model, Date.now() + restMs);
      console.error(`[ai] ${model} gave no answer:`, err.message);
      throw err;
    }
  }

  // The parsed answer, or null when no model has one right now.
  return async function ask(request) {
    const awake = models.filter((model) => Date.now() >= (restUntil.get(model) ?? 0));
    return firstAnswer(awake.map((model) => () => tryModel(model, request)), hurryMs).catch(() => null);
  };
}

module.exports = { createGemini };
