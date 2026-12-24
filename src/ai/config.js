/**
 * Settings of the local AI and of the knowledge index. Everything is off by default: AEGIS works the same without a model.
 * No model name is written anywhere in the code: the user gives the one installed on the computer.
 */
export const PROVIDER_KINDS = Object.freeze(['ollama', 'openai']);

const flag = (value) => ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
const text = (value) => String(value ?? '').trim();

/** Whole number within bounds; the default when it is missing or not a number. */
function whole(value, fallback, min, max) {
  const n = text(value) === '' ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** @param {Record<string, string | undefined>} env */
export function localAiConfig(env) {
  const provider = text(env.LOCAL_AI_PROVIDER).toLowerCase() || 'ollama';
  return {
    enableKnowledgeIndex: flag(env.ENABLE_KNOWLEDGE_INDEX) || flag(env.ENABLE_LOCAL_AI),
    localAi: {
      enabled: flag(env.ENABLE_LOCAL_AI),
      provider,
      baseUrl: text(env.LOCAL_AI_BASE_URL) || (provider === 'ollama' ? 'http://127.0.0.1:11434' : ''),
      apiKey: text(env.LOCAL_AI_API_KEY),
      chatModel: text(env.LOCAL_AI_CHAT_MODEL),
      embedModel: text(env.LOCAL_AI_EMBED_MODEL),
      embedQueryPrefix: String(env.LOCAL_AI_EMBED_QUERY_PREFIX ?? ''),
      embedDocumentPrefix: String(env.LOCAL_AI_EMBED_DOCUMENT_PREFIX ?? ''),
      allowPrivateNetwork: flag(env.LOCAL_AI_ALLOW_PRIVATE_NETWORK),
      contextTokens: whole(env.LOCAL_AI_CONTEXT_TOKENS, 8192, 2048, 131_072),
      timeoutMs: whole(env.LOCAL_AI_TIMEOUT_SECONDS, 180, 10, 1800) * 1000,
      maxCpuPercent: whole(env.LOCAL_AI_MAX_CPU_PERCENT, 70, 10, 100),
      minFreeMemoryMb: whole(env.LOCAL_AI_MIN_FREE_MEMORY_MB, 1024, 0, 1_048_576),
      language: text(env.LOCAL_AI_LANGUAGE) || 'English',
    },
  };
}
