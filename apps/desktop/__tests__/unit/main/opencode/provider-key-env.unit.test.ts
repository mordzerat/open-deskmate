import { describe, it, expect, vi } from 'vitest';

vi.mock('@main/store/modelProviders', () => ({
  listCustomModelProviders: () => [
    { id: 'strata', name: 'Strata (local)', baseUrl: 'http://127.0.0.1:47831/v1', models: [] },
    { id: 'lm-studio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', models: [] },
  ],
}));

vi.mock('@main/store/secureStorage', () => ({
  getApiKey: async (provider: string) => (provider === 'strata' ? 'fake-strata-key' : null),
}));

describe('provider-key-env', () => {
  it('derives a valid, provider-specific env var name', async () => {
    const { customProviderApiKeyEnvName } = await import('@main/opencode/provider-key-env');
    expect(customProviderApiKeyEnvName('strata')).toBe('OPENDESKMATE_PROVIDER_KEY_STRATA');
    expect(customProviderApiKeyEnvName('lm-studio')).toBe('OPENDESKMATE_PROVIDER_KEY_LM_STUDIO');
    expect(customProviderApiKeyEnvName('my.provider/1')).toBe('OPENDESKMATE_PROVIDER_KEY_MY_PROVIDER_1');
  });

  it('exports keys only for providers that have one', async () => {
    const { buildCustomProviderKeyEnv } = await import('@main/opencode/provider-key-env');
    expect(await buildCustomProviderKeyEnv()).toEqual({ OPENDESKMATE_PROVIDER_KEY_STRATA: 'fake-strata-key' });
  });
});
