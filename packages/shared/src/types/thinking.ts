/**
 * Thinking / reasoning level support.
 *
 * A thinking level is stored per model (by full id, e.g. "anthropic/claude-opus-5-5").
 * `default` means "send nothing and let the provider decide", which is always safe.
 *
 * Capabilities are derived from the provider and model id so newly released models work
 * without a code change. Unknown models get a best-effort mapping; if the provider rejects
 * the parameters, the runtime retries once without them (see main/services/thinking-runtime.ts).
 */

export type ThinkingLevel = 'default' | 'off' | 'low' | 'medium' | 'high' | 'max';

export const THINKING_LEVELS: readonly ThinkingLevel[] = ['default', 'off', 'low', 'medium', 'high', 'max'];

export const THINKING_LEVEL_LABELS: Record<ThinkingLevel, string> = {
  default: 'Default (provider decides)',
  off: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  max: 'Max',
};

export type ThinkingStyle =
  /** Claude 4.6+ / 5.x: adaptive thinking controlled by `effort`. */
  | 'anthropic-adaptive'
  /** Older Claude models: token-budget extended thinking. */
  | 'anthropic-budget'
  /** OpenAI reasoning models: `reasoningEffort`. */
  | 'openai-effort'
  /** OpenAI-compatible servers (Strata, llama.cpp, Ollama, LM Studio, ...). */
  | 'openai-compatible'
  | 'none';

export interface ThinkingCapabilities {
  supported: boolean;
  /** Whether thinking can be switched fully off for this model. */
  canDisable: boolean;
  /** Levels to offer in the UI (always includes `default` when supported). */
  levels: ThinkingLevel[];
  style: ThinkingStyle;
  /** Short hint shown next to the selector. */
  note?: string;
}

const UNSUPPORTED: ThinkingCapabilities = {
  supported: false,
  canDisable: false,
  levels: ['default'],
  style: 'none',
};

const OPENAI_COMPATIBLE_PROVIDERS = new Set(['ollama', 'custom']);
const BUILTIN_NON_COMPATIBLE_PROVIDERS = new Set(['anthropic', 'openai', 'google', 'xai']);

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value);
}

function stripProviderPrefix(provider: string, modelId: string): string {
  const prefix = `${provider}/`;
  return modelId.startsWith(prefix) ? modelId.slice(prefix.length) : modelId;
}

interface ParsedClaudeId {
  family: string;
  major: number;
  minor: number;
}

/** Parses ids like claude-opus-5-5, claude-sonnet-4-5-20250929, claude-3-7-sonnet-latest. */
export function parseClaudeModelId(modelId: string): ParsedClaudeId | null {
  const id = modelId.toLowerCase().replace(/^.*\//, '');
  const modern = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8}|-latest)?$/.exec(id);
  if (modern) {
    return { family: modern[1], major: Number(modern[2]), minor: modern[3] ? Number(modern[3]) : 0 };
  }
  const legacy = /^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8}|-latest)?$/.exec(id);
  if (legacy) {
    return { family: legacy[3], major: Number(legacy[1]), minor: legacy[2] ? Number(legacy[2]) : 0 };
  }
  return null;
}

function versionAtLeast(parsed: ParsedClaudeId, major: number, minor: number): boolean {
  return parsed.major > major || (parsed.major === major && parsed.minor >= minor);
}

function getClaudeCapabilities(modelId: string): ThinkingCapabilities {
  const parsed = parseClaudeModelId(modelId);
  if (!parsed) {
    // Unknown naming: assume a current adaptive model; the runtime fallback covers rejections.
    return {
      supported: true,
      canDisable: true,
      levels: ['default', 'off', 'low', 'medium', 'high', 'max'],
      style: 'anthropic-adaptive',
    };
  }

  const { family } = parsed;
  // Fable/Mythos and the 5.5 Opus/Sonnet models only run with adaptive thinking.
  const adaptiveOnly =
    family === 'fable'
    || family === 'mythos'
    || ((family === 'opus' || family === 'sonnet') && versionAtLeast(parsed, 5, 5));
  const adaptive =
    adaptiveOnly
    || ((family === 'opus' || family === 'sonnet') && versionAtLeast(parsed, 4, 6))
    || (family === 'haiku' && versionAtLeast(parsed, 5, 0));

  if (adaptive) {
    return {
      supported: true,
      canDisable: !adaptiveOnly,
      levels: adaptiveOnly
        ? ['default', 'low', 'medium', 'high', 'max']
        : ['default', 'off', 'low', 'medium', 'high', 'max'],
      style: 'anthropic-adaptive',
      note: adaptiveOnly ? 'This model always thinks; the level sets the effort.' : undefined,
    };
  }

  // Claude 3.7 and 4.x before 4.6 use a token budget.
  if (versionAtLeast(parsed, 3, 7)) {
    return {
      supported: true,
      canDisable: true,
      levels: ['default', 'off', 'low', 'medium', 'high', 'max'],
      style: 'anthropic-budget',
    };
  }

  return UNSUPPORTED;
}

function getOpenAICapabilities(modelId: string): ThinkingCapabilities {
  const id = modelId.toLowerCase();
  if (/^(gpt-5|o\d)/.test(id)) {
    return {
      supported: true,
      canDisable: false,
      levels: ['default', 'low', 'medium', 'high'],
      style: 'openai-effort',
    };
  }
  return UNSUPPORTED;
}

/**
 * Thinking capabilities for a model.
 * @param provider provider id (anthropic, openai, ollama, strata, any custom id, ...)
 * @param modelId model id with or without the provider prefix
 */
export function getThinkingCapabilities(provider: string, modelId: string): ThinkingCapabilities {
  const providerId = String(provider || '').trim().toLowerCase();
  const id = stripProviderPrefix(providerId, String(modelId || '').trim());
  if (!providerId || !id) return UNSUPPORTED;

  if (providerId === 'anthropic') return getClaudeCapabilities(id);
  if (providerId === 'openai') return getOpenAICapabilities(id);
  if (providerId === 'google' || providerId === 'xai') return UNSUPPORTED;

  if (OPENAI_COMPATIBLE_PROVIDERS.has(providerId) || !BUILTIN_NON_COMPATIBLE_PROVIDERS.has(providerId)) {
    // OpenAI-compatible local/custom servers. Most current open models (Qwen, DeepSeek, gpt-oss)
    // honor `reasoning_effort` and/or the `enable_thinking` chat-template switch; servers ignore
    // what they do not understand, and the runtime fallback handles servers that reject them.
    return {
      supported: true,
      canDisable: true,
      levels: ['default', 'off', 'low', 'medium', 'high', 'max'],
      style: 'openai-compatible',
    };
  }

  return UNSUPPORTED;
}

const ANTHROPIC_BUDGET_TOKENS: Record<Exclude<ThinkingLevel, 'default' | 'off'>, number> = {
  low: 4_000,
  medium: 10_000,
  high: 24_000,
  max: 32_000,
};

/**
 * Normalizes a requested level to one the model supports. Returns `default` when the
 * level is not offered for this model.
 */
export function resolveThinkingLevel(provider: string, modelId: string, level: ThinkingLevel | undefined | null): ThinkingLevel {
  if (!level || level === 'default') return 'default';
  const caps = getThinkingCapabilities(provider, modelId);
  if (!caps.supported) return 'default';
  return caps.levels.includes(level) ? level : 'default';
}

/**
 * Per-model provider options (AI SDK `providerOptions` shape, as used by OpenCode's
 * `provider.<id>.models.<model>.options`). Returns null when nothing should be sent.
 */
export function buildThinkingProviderOptions(
  provider: string,
  modelId: string,
  requested: ThinkingLevel | undefined | null
): Record<string, unknown> | null {
  const level = resolveThinkingLevel(provider, modelId, requested);
  if (level === 'default') return null;
  const caps = getThinkingCapabilities(provider, modelId);

  switch (caps.style) {
    case 'anthropic-adaptive':
      if (level === 'off') return { thinking: { type: 'disabled' } };
      return { thinking: { type: 'adaptive' }, effort: level };
    case 'anthropic-budget':
      if (level === 'off') return { thinking: { type: 'disabled' } };
      return { thinking: { type: 'enabled', budgetTokens: ANTHROPIC_BUDGET_TOKENS[level] } };
    case 'openai-effort':
      if (level === 'off') return null;
      return { reasoningEffort: level === 'max' ? 'high' : level };
    case 'openai-compatible':
      if (level === 'off') {
        return { chat_template_kwargs: { enable_thinking: false } };
      }
      return {
        reasoningEffort: level === 'max' ? 'high' : level,
        chat_template_kwargs: { enable_thinking: true },
      };
    default:
      return null;
  }
}

/**
 * Heuristic: does an error message look like the provider rejected thinking/reasoning params?
 */
export function isThinkingRejectionError(message: unknown): boolean {
  const text = typeof message === 'string'
    ? message
    : message instanceof Error
      ? message.message
      : (() => {
          try {
            return JSON.stringify(message ?? '');
          } catch {
            return String(message ?? '');
          }
        })();
  if (!text) return false;
  return /\b(thinking|budget_tokens|budgetTokens|reasoning_effort|reasoningEffort|reasoning|effort|enable_thinking|chat_template_kwargs)\b/i.test(text)
    && /\b(invalid|unsupported|not supported|unknown|unrecognized|not allowed|not permitted|does not support|extra inputs|bad request|400|422)\b/i.test(text);
}
