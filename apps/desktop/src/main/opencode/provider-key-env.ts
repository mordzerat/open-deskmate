import { getApiKey } from '../store/secureStorage';
import { listCustomModelProviders } from '../store/modelProviders';

/**
 * Environment variable that carries a custom provider's API key to the OpenCode CLI.
 *
 * The generated opencode.json references it as `{env:NAME}` so the key is never written to disk;
 * the adapter sets the variable on the CLI process only (see buildCustomProviderKeyEnv).
 */
export function customProviderApiKeyEnvName(providerId: string): string {
  const suffix = providerId.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'PROVIDER';
  return `OPENDESKMATE_PROVIDER_KEY_${suffix}`;
}

/** Env vars holding the keychain-stored API key of every custom provider that has one. */
export async function buildCustomProviderKeyEnv(): Promise<Record<string, string>> {
  const env: Record<string, string> = {};
  for (const provider of listCustomModelProviders()) {
    const key = await getApiKey(provider.id);
    if (key) env[customProviderApiKeyEnvName(provider.id)] = key;
  }
  return env;
}
