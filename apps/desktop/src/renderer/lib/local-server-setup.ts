/**
 * Helpers for the onboarding "Local server" tab: connect an OpenAI-compatible server (Strata,
 * LM Studio, llama.cpp or any other) the same way Settings > Custom providers does.
 */
import { LOCAL_SERVER_PRESETS, type ModelConfig, type ProviderConfig } from '@accomplish/shared';

export interface LocalServerChoice {
  /** Stable key for the picker. */
  key: string;
  label: string;
  /** Preset id, used as the provider id. Undefined for a custom server. */
  presetId?: string;
  defaultBaseUrl: string;
  defaultName: string;
  description: string;
}

export const CUSTOM_LOCAL_SERVER_KEY = 'custom';

/** The presets from Settings, plus a custom OpenAI-compatible server. */
export const LOCAL_SERVER_CHOICES: LocalServerChoice[] = [
  ...LOCAL_SERVER_PRESETS.map((preset) => ({
    key: preset.id,
    label: preset.name.replace(/\s*\(local\)\s*$/i, ''),
    presetId: preset.id,
    defaultBaseUrl: preset.baseUrl,
    defaultName: preset.name,
    description: preset.description,
  })),
  {
    key: CUSTOM_LOCAL_SERVER_KEY,
    label: 'Custom',
    defaultBaseUrl: '',
    defaultName: '',
    description: 'Any server with an OpenAI-compatible /v1/models and /v1/chat/completions API.',
  },
];

export function getLocalServerChoice(key: string): LocalServerChoice {
  return LOCAL_SERVER_CHOICES.find((choice) => choice.key === key) ?? LOCAL_SERVER_CHOICES[0];
}

/** Same rule as Settings > Custom providers (CUSTOM_PROVIDER_ID_RE). */
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Provider id: the preset id (e.g. "strata"), or a slug of the name typed for a custom server. */
export function localServerProviderId(choice: LocalServerChoice, name: string): string {
  if (choice.presetId) return choice.presetId;
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
  return PROVIDER_ID_RE.test(slug) ? slug : 'custom';
}

/** Provider config to save. Fetched models are re-keyed to the final provider id. */
export function buildLocalServerProvider(input: {
  providerId: string;
  name: string;
  baseUrl: string;
  requiresApiKey: boolean;
  models: ModelConfig[];
}): ProviderConfig {
  const { providerId } = input;
  return {
    id: providerId,
    name: input.name.trim() || providerId,
    requiresApiKey: input.requiresApiKey,
    baseUrl: input.baseUrl.trim(),
    models: input.models.map((model) => ({
      ...model,
      provider: providerId,
      fullId: `${providerId}/${model.id}`,
    })),
  };
}
