/**
 * Ollama, through its own API. Its OpenAI-compatible API cannot set the size of the context, and Ollama gives 4,096 tokens to a computer with less than
 * 24 GiB of video memory: a longer text would be cut without a word.
 * https://docs.ollama.com/api/openai-compatibility · https://docs.ollama.com/context-length (read on 2026-12-24)
 */
const count = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

/** Some models of Ollama run on its servers, behind the local address: they are listed, and never used. */
const isRemote = (model) => Boolean(model.remote_host || model.remote_model) || /[:-]cloud$/i.test(model.name || '');

function contextLength(info) {
  const key = Object.keys(info || {}).find((name) => name.endsWith('.context_length'));
  return key ? count(info[key]) : null;
}

export function createOllamaProvider({ request, contextTokens }) {
  return {
    kind: 'ollama',

    async listModels({ timeoutMs, detailsFor = [] }) {
      const { models = [] } = await request('/api/tags', { timeoutMs });
      const loaded = new Map(((await request('/api/ps', { timeoutMs }).catch(() => null))?.models || []).map((m) => [m.name, m]));
      return Promise.all(models.filter((m) => m?.name).map(async (m) => {
        const wanted = detailsFor.some((name) => sameModel(name, m.name));
        const more = wanted ? await request('/api/show', { timeoutMs, body: { model: m.name } }).catch(() => null) : null;
        return {
          name: m.name, digest: m.digest || null, family: m.details?.family || null, parameter_size: m.details?.parameter_size || null,
          quantization: m.details?.quantization_level || null, size_bytes: count(m.size), context_length: contextLength(more?.model_info),
          capabilities: Array.isArray(more?.capabilities) ? more.capabilities.map(String) : null, remote: isRemote(m),
          loaded: loaded.has(m.name), vram_bytes: count(loaded.get(m.name)?.size_vram),
        };
      }));
    },

    async chat({ model, messages, schema, maxTokens, temperature, timeoutMs }) {
      const out = await request('/api/chat', { timeoutMs, body: {
        model, messages, stream: false, think: false, ...(schema ? { format: schema } : {}),
        options: { num_ctx: contextTokens, num_predict: maxTokens, temperature, seed: 1 },
      } });
      return { text: String(out?.message?.content ?? ''), truncated: out?.done_reason === 'length', usage: { prompt: count(out?.prompt_eval_count), completion: count(out?.eval_count) } };
    },

    async embed({ model, inputs, timeoutMs }) {
      const out = await request('/api/embed', { timeoutMs, body: { model, input: inputs, truncate: true } });
      return { vectors: out?.embeddings, usage: { prompt: count(out?.prompt_eval_count), completion: null } };
    },
  };
}

/** "name" and "name:latest" are the same model for Ollama. */
export function sameModel(a, b) {
  const full = (name) => (String(name).includes(':') ? String(name) : `${name}:latest`);
  return full(a) === full(b);
}
