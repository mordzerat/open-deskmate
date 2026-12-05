/**
 * Can a task run with the current model setup? Used before starting a task, to send people to
 * Settings only when nothing usable is configured.
 *
 * Ready when: an API key is saved, Ollama is selected, or the selected model belongs to a custom
 * provider that needs no key (Strata, LM Studio, llama.cpp and other local servers).
 */
import type { ProviderConfig, SelectedModel } from '@accomplish/shared';

export interface ModelReadinessApi {
  hasAnyApiKey(): Promise<boolean>;
  getSelectedModel(): Promise<SelectedModel | null>;
  listCustomModelProviders(): Promise<ProviderConfig[]>;
}

export async function isModelSetupReady(api: ModelReadinessApi): Promise<boolean> {
  const [hasKey, selected] = await Promise.all([api.hasAnyApiKey(), api.getSelectedModel()]);
  if (hasKey || selected?.provider === 'ollama') {
    return true;
  }
  if (!selected?.provider) {
    return false;
  }
  const customProviders = await api.listCustomModelProviders();
  const provider = customProviders.find((entry) => entry.id === selected.provider);
  return Boolean(provider && provider.requiresApiKey === false);
}
