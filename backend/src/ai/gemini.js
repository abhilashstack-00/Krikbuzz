// Gets an answer in a fixed JSON shape from one of Google's AI models.
// https://aistudio.google.com/docs/structured-output
//
// On the free plan every model has its own daily limit, and any of them can be too busy to answer.
// So there's a list, and the first model that answers does the job. One that fails isn't asked
// again for a minute, or every request would have to wait for it first.

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/interactions';

// Each of these allows 500 free requests a day.
const MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];

function createGemini({ apiKey, url = GEMINI, models = MODELS, timeoutMs = 10_000, restMs = 60_000 }) {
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

  // The parsed answer, or null when no model has one right now.
  return async function ask(request) {
    for (const model of models) {
      if (Date.now() < (restUntil.get(model) ?? 0)) continue;
      try {
        return await askModel(model, request);
      } catch (err) {
        restUntil.set(model, Date.now() + restMs);
        console.error(`[ai] ${model} gave no answer:`, err.message);
      }
    }
    return null;
  };
}

module.exports = { createGemini };
