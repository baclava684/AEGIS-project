/**
 * Any local server with the common API: llama.cpp (`llama-server`), LocalAI, vLLM, LM Studio. The size of the context is chosen when that server starts:
 * LOCAL_AI_CONTEXT_TOKENS must not be larger.
 * https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md (read on 2026-12-24)
 */
const count = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

export function createOpenAiProvider({ request }) {
  return {
    kind: 'openai',

    async listModels({ timeoutMs }) {
      const { data = [] } = await request('/v1/models', { timeoutMs });
      return data.filter((m) => m?.id).map((m) => ({
        name: String(m.id), digest: null, family: null, parameter_size: count(m.meta?.n_params) === null ? null : `${(m.meta.n_params / 1e9).toFixed(1)}B`,
        quantization: null, size_bytes: count(m.meta?.size), context_length: count(m.meta?.n_ctx_train ?? m.max_model_len), capabilities: null, remote: false, loaded: null, vram_bytes: null,
      }));
    },

    async chat({ model, messages, schema, maxTokens, temperature, timeoutMs }) {
      const out = await request('/v1/chat/completions', { timeoutMs, body: {
        model, messages, stream: false, max_tokens: maxTokens, temperature, seed: 1,
        ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } } : {}),
      } });
      const choice = out?.choices?.[0];
      return { text: String(choice?.message?.content ?? ''), truncated: choice?.finish_reason === 'length', usage: { prompt: count(out?.usage?.prompt_tokens), completion: count(out?.usage?.completion_tokens) } };
    },

    async embed({ model, inputs, timeoutMs }) {
      const out = await request('/v1/embeddings', { timeoutMs, body: { model, input: inputs } });
      const rows = Array.isArray(out?.data) ? [...out.data].sort((a, b) => a.index - b.index) : [];
      return { vectors: rows.map((row) => row.embedding), usage: { prompt: count(out?.usage?.prompt_tokens), completion: null } };
    },
  };
}
