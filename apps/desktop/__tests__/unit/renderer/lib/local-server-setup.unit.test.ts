import { describe, expect, it } from 'vitest';
import { LOCAL_SERVER_PRESETS } from '@accomplish/shared';
import {
  CUSTOM_LOCAL_SERVER_KEY,
  LOCAL_SERVER_CHOICES,
  buildLocalServerProvider,
  getLocalServerChoice,
  localServerProviderId,
} from '@/lib/local-server-setup';

describe('local-server-setup', () => {
  it('offers every Settings preset plus a custom server, with short labels', () => {
    expect(LOCAL_SERVER_CHOICES.map((choice) => choice.key)).toEqual([
      ...LOCAL_SERVER_PRESETS.map((preset) => preset.id),
      CUSTOM_LOCAL_SERVER_KEY,
    ]);
    expect(getLocalServerChoice('strata')).toMatchObject({
      label: 'Strata',
      defaultBaseUrl: 'http://127.0.0.1:47831/v1',
    });
    expect(LOCAL_SERVER_CHOICES.every((choice) => !/\(local\)/.test(choice.label))).toBe(true);
  });

  it('falls back to the first choice for an unknown key', () => {
    expect(getLocalServerChoice('nope')).toBe(LOCAL_SERVER_CHOICES[0]);
  });

  it('uses the preset id for presets and a slug of the name for custom servers', () => {
    expect(localServerProviderId(getLocalServerChoice('lmstudio'), 'ignored')).toBe('lmstudio');

    const custom = getLocalServerChoice(CUSTOM_LOCAL_SERVER_KEY);
    expect(localServerProviderId(custom, '  My vLLM Box! ')).toBe('my-vllm-box');
    expect(localServerProviderId(custom, '***')).toBe('custom');
    expect(localServerProviderId(custom, '')).toBe('custom');
  });

  it('builds the provider config with models re-keyed to the provider id', () => {
    const provider = buildLocalServerProvider({
      providerId: 'my-box',
      name: '  My box ',
      baseUrl: ' http://10.0.0.5:8000/v1 ',
      requiresApiKey: false,
      models: [{ id: 'qwen', displayName: 'Qwen', provider: 'custom-probe', fullId: 'custom-probe/qwen' }],
    });

    expect(provider).toEqual({
      id: 'my-box',
      name: 'My box',
      requiresApiKey: false,
      baseUrl: 'http://10.0.0.5:8000/v1',
      models: [{ id: 'qwen', displayName: 'Qwen', provider: 'my-box', fullId: 'my-box/qwen' }],
    });
  });
});
