import { beforeEach, describe, expect, it, vi } from 'vitest';

const storeData: Record<string, unknown> = {};

vi.mock('electron-store', () => ({
  default: class MockStore {
    constructor(options?: { defaults?: Record<string, unknown> }) {
      for (const [key, value] of Object.entries(options?.defaults ?? {})) {
        if (!(key in storeData)) storeData[key] = value;
      }
    }
    get(key: string) {
      return storeData[key];
    }
    set(key: string, value: unknown) {
      storeData[key] = value;
    }
  },
}));

vi.mock('@main/store/secureStorage', () => ({
  getApiKey: vi.fn(async () => null),
}));

vi.mock('@main/store/modelProviders', () => ({
  listCustomModelProviders: vi.fn(() => []),
}));

import {
  buildOpenAICompatibleModelsUrl,
  mergeDiscoveredModels,
  parseAnthropicModels,
  parseOpenAICompatibleModels,
} from '@main/services/model-discovery';

describe('buildOpenAICompatibleModelsUrl', () => {
  it('normalizes base URLs to /v1/models', () => {
    expect(buildOpenAICompatibleModelsUrl('http://127.0.0.1:47831/v1')).toBe('http://127.0.0.1:47831/v1/models');
    expect(buildOpenAICompatibleModelsUrl('http://127.0.0.1:47831/')).toBe('http://127.0.0.1:47831/v1/models');
    expect(buildOpenAICompatibleModelsUrl('http://127.0.0.1:47831/v1/chat/completions')).toBe('http://127.0.0.1:47831/v1/models');
  });

  it('rejects non-http URLs', () => {
    expect(() => buildOpenAICompatibleModelsUrl('file:///etc/passwd')).toThrow();
    expect(() => buildOpenAICompatibleModelsUrl('')).toThrow();
  });
});

describe('parseOpenAICompatibleModels', () => {
  it('reads a Strata /v1/models payload, including the label and context length', () => {
    const models = parseOpenAICompatibleModels('strata', {
      object: 'list',
      data: [
        {
          id: 'iq3_s',
          object: 'model',
          owned_by: 'strata',
          context_length: 524288,
          meta: { label: 'Qwen3.8-Flash-Next IQ3_S', aliases: ['iq3_s'], n_ctx: 524288 },
        },
        { id: 'iq3_s' },
        { object: 'model' },
      ],
    });
    expect(models).toEqual([
      {
        id: 'iq3_s',
        displayName: 'Qwen3.8-Flash-Next IQ3_S (iq3_s)',
        provider: 'strata',
        fullId: 'strata/iq3_s',
        contextWindow: 524288,
      },
    ]);
  });

  it('returns an empty list for unexpected payloads', () => {
    expect(parseOpenAICompatibleModels('strata', null)).toEqual([]);
    expect(parseOpenAICompatibleModels('strata', { data: 'nope' })).toEqual([]);
  });
});

describe('parseAnthropicModels', () => {
  it('maps the Models API response', () => {
    const models = parseAnthropicModels({
      data: [
        { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', max_input_tokens: 1000000, max_tokens: 128000 },
        { id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5' },
      ],
    });
    expect(models[0]).toMatchObject({
      id: 'claude-opus-5-5',
      displayName: 'Claude Opus 5.5',
      fullId: 'anthropic/claude-opus-5-5',
      contextWindow: 1000000,
      maxOutputTokens: 128000,
    });
    expect(models[1].contextWindow).toBe(200000);
  });
});

describe('mergeDiscoveredModels', () => {
  beforeEach(() => {
    storeData.providers = {};
  });

  it('keeps static entries and appends live-only models', () => {
    storeData.providers = {
      anthropic: {
        fetchedAt: 1,
        models: parseAnthropicModels({
          data: [
            { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5 (live)' },
            { id: 'claude-mythos-6', display_name: 'Claude Mythos 6' },
          ],
        }),
      },
    };
    const merged = mergeDiscoveredModels({
      id: 'anthropic',
      name: 'Anthropic',
      requiresApiKey: true,
      models: [
        { id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', provider: 'anthropic', fullId: 'anthropic/claude-opus-5-5', contextWindow: 1000000 },
      ],
    });
    expect(merged.models.map((model) => model.id)).toEqual(['claude-opus-5-5', 'claude-mythos-6']);
    expect(merged.models[0].displayName).toBe('Claude Opus 5.5');
    expect(merged.models[0].contextWindow).toBe(1000000);
  });

  it('returns the provider unchanged when nothing was discovered', () => {
    const provider = { id: 'strata', name: 'Strata (local)', requiresApiKey: false, models: [] };
    expect(mergeDiscoveredModels(provider)).toBe(provider);
  });
});
