import http from 'node:http';

/** Direction of a text in a space of 64 words: two texts that share words are close. Enough to test the search by meaning without a model. */
export function fakeVector(text) {
  const v = new Array(64).fill(0.001);
  for (const word of String(text).toLowerCase().match(/[a-zà-ÿ]{4,}/g) || []) v[[...word.slice(0, 5)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 64, 7)] += 1;
  return v;
}

/**
 * Local server that answers like Ollama and like a server with the OpenAI API, on a port given by the system.
 * `answer(messages, body)` gives the text of the model; `behave(req)` may return a status or 'hang'.
 */
export async function startFakeModelServer({ models = [{ name: 'small:latest', digest: 'd1', size: 2e9 }, { name: 'vec:latest', digest: 'e1', size: 3e8 }] } = {}) {
  const state = { models, calls: [], answer: () => '{}', behave: () => null, embedSuffix: '' };
  const routes = {
    '/api/tags': () => ({ models: state.models.map((m) => ({ details: { family: 'test', parameter_size: '3B', quantization_level: 'Q4_K_M' }, ...m })) }),
    '/api/ps': () => ({ models: state.models.slice(0, 1).map((m) => ({ name: m.name, size_vram: 0 })) }),
    '/api/show': () => ({ capabilities: ['completion'], model_info: { 'general.architecture': 'test', 'test.context_length': 32768 } }),
    '/api/chat': (body) => ({ message: { role: 'assistant', content: state.answer(body.messages, body) }, done_reason: state.doneReason || 'stop', prompt_eval_count: 100, eval_count: 20 }),
    '/api/embed': (body) => ({ embeddings: body.input.map(fakeVector), prompt_eval_count: 5 }),
    '/v1/models': () => ({ data: state.models.map((m) => ({ id: m.name, meta: { n_ctx_train: 32768, n_params: 3e9, size: m.size } })) }),
    '/v1/chat/completions': (body) => ({ choices: [{ message: { content: state.answer(body.messages, body) }, finish_reason: state.doneReason || 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }),
    '/v1/embeddings': (body) => ({ data: body.input.map((text, index) => ({ index, embedding: fakeVector(text) })).reverse(), usage: { prompt_tokens: 5 } }),
  };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    state.calls.push({ path: req.url, body, headers: req.headers });
    const special = state.behave(req);
    if (special === 'hang') return;
    if (typeof special === 'number') { res.writeHead(special, special >= 300 && special < 400 ? { Location: 'http://127.0.0.1:1/' } : {}); res.end('{}'); return; }
    if (typeof special === 'string') { res.end(special); return; }
    const route = routes[req.url];
    res.writeHead(route ? 200 : 404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(route ? route(body) : {}));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return Object.assign(state, {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  });
}

/** Configuration of the local AI pointing to that server. */
export const localAiSettings = (url, more = {}) => ({
  enabled: true, provider: 'ollama', baseUrl: url, apiKey: '', chatModel: 'small', embedModel: 'vec', embedQueryPrefix: '', embedDocumentPrefix: '', allowPrivateNetwork: false,
  contextTokens: 8192, timeoutMs: 5000, maxCpuPercent: 70, minFreeMemoryMb: 0, language: 'English', ...more,
});
