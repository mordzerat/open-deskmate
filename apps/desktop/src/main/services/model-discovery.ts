/**
 * Live model discovery.
 *
 * Fetches the model list from:
 * - the Anthropic Models API (when an Anthropic API key is stored), and
 * - every custom OpenAI-compatible provider with a base URL (Strata, LM Studio, llama.cpp, ...).
 *
 * Results are cached on disk and merged on top of the built-in fallback lists, so the app keeps
 * working offline and picks up new models without a code change. API keys are only read from the
 * OS keychain at request time and are never written to the cache.
 */
import Store from 'electron-store';
import type { ModelConfig, ProviderConfig } from '@accomplish/shared';
import { getApiKey } from '../store/secureStorage';
import { listCustomModelProviders } from '../store/modelProviders';

const DISCOVERY_TIMEOUT_MS = 8_000;
const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models';
const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_DEFAULT_CONTEXT = 200_000;
const MAX_ANTHROPIC_PAGES = 5;

export interface DiscoveredProviderModels {
  fetchedAt: number;
  models: ModelConfig[];
  error?: string;
}

export interface ModelDiscoveryResult {
  providerId: string;
  ok: boolean;
  count: number;
  error?: string;
}

interface ModelDiscoveryStoreSchema {
  providers: Record<string, DiscoveredProviderModels>;
}

let discoveryStore: Store<ModelDiscoveryStoreSchema> | null = null;

function getStore(): Store<ModelDiscoveryStoreSchema> {
  if (!discoveryStore) {
    discoveryStore = new Store<ModelDiscoveryStoreSchema>({
      name: 'model-discovery',
      defaults: { providers: {} },
    });
  }
  return discoveryStore;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Timed out after ${DISCOVERY_TIMEOUT_MS / 1000}s`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/**
 * Build the `/models` URL for an OpenAI-compatible server from a base URL such as
 * http://127.0.0.1:47831, http://127.0.0.1:47831/v1 or .../v1/chat/completions.
 */
export function buildOpenAICompatibleModelsUrl(baseUrl: string): string {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Provider base URL is empty');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }
  let pathname = parsed.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
  if (!/\/v\d+$/i.test(pathname)) pathname = `${pathname}/v1`;
  parsed.pathname = `${pathname}/models`;
  parsed.search = '';
  return parsed.toString();
}

interface OpenAICompatibleModelEntry {
  id?: unknown;
  context_length?: unknown;
  max_model_len?: unknown;
  meta?: { label?: unknown; n_ctx?: unknown; n_ctx_train?: unknown } | null;
}

export function parseOpenAICompatibleModels(providerId: string, payload: unknown): ModelConfig[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const models: ModelConfig[] = [];
  for (const raw of data as OpenAICompatibleModelEntry[]) {
    const id = typeof raw?.id === 'string' ? raw.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof raw.meta?.label === 'string' && raw.meta.label.trim() ? raw.meta.label.trim() : undefined;
    const contextWindow =
      positiveInt(raw.context_length)
      ?? positiveInt(raw.max_model_len)
      ?? positiveInt(raw.meta?.n_ctx)
      ?? positiveInt(raw.meta?.n_ctx_train);
    models.push({
      id,
      displayName: label && label !== id ? `${label} (${id})` : id,
      provider: providerId,
      fullId: `${providerId}/${id}`,
      contextWindow,
    });
  }
  return models;
}

interface AnthropicModelEntry {
  id?: unknown;
  display_name?: unknown;
  max_input_tokens?: unknown;
  max_tokens?: unknown;
}

export function parseAnthropicModels(payload: unknown): ModelConfig[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const models: ModelConfig[] = [];
  for (const raw of data as AnthropicModelEntry[]) {
    const id = typeof raw?.id === 'string' ? raw.id.trim() : '';
    if (!id) continue;
    models.push({
      id,
      displayName: typeof raw.display_name === 'string' && raw.display_name.trim() ? raw.display_name.trim() : id,
      provider: 'anthropic',
      fullId: `anthropic/${id}`,
      contextWindow: positiveInt(raw.max_input_tokens) ?? ANTHROPIC_DEFAULT_CONTEXT,
      maxOutputTokens: positiveInt(raw.max_tokens),
      supportsVision: true,
    });
  }
  return models;
}

export async function fetchOpenAICompatibleModels(
  providerId: string,
  baseUrl: string,
  apiKey?: string | null
): Promise<ModelConfig[]> {
  const url = buildOpenAICompatibleModelsUrl(baseUrl);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const payload = await fetchJsonWithTimeout(url, { method: 'GET', headers });
  return parseOpenAICompatibleModels(providerId, payload);
}

export async function fetchAnthropicModels(apiKey: string): Promise<ModelConfig[]> {
  const models: ModelConfig[] = [];
  let afterId: string | null = null;
  for (let page = 0; page < MAX_ANTHROPIC_PAGES; page += 1) {
    const url = new URL(ANTHROPIC_MODELS_URL);
    url.searchParams.set('limit', '100');
    if (afterId) url.searchParams.set('after_id', afterId);
    const payload = await fetchJsonWithTimeout(url.toString(), {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        accept: 'application/json',
      },
    }) as { has_more?: unknown; last_id?: unknown };
    models.push(...parseAnthropicModels(payload));
    if (payload?.has_more !== true || typeof payload.last_id !== 'string') break;
    afterId = payload.last_id;
  }
  return models;
}

export function getDiscoveredModels(providerId: string): DiscoveredProviderModels | null {
  const entry = getStore().get('providers')?.[providerId.trim().toLowerCase()];
  return entry && Array.isArray(entry.models) ? entry : null;
}

export function listDiscoveredModels(): Record<string, DiscoveredProviderModels> {
  return getStore().get('providers') ?? {};
}

function saveDiscovery(providerId: string, entry: DiscoveredProviderModels): void {
  const providers = { ...(getStore().get('providers') ?? {}) };
  const previous = providers[providerId];
  // Keep the last good list when a refresh fails (e.g. Strata not running right now).
  providers[providerId] = entry.error && previous?.models?.length
    ? { ...previous, error: entry.error }
    : entry;
  getStore().set('providers', providers);
}

export function clearDiscoveredModels(providerId: string): void {
  const providers = { ...(getStore().get('providers') ?? {}) };
  delete providers[providerId.trim().toLowerCase()];
  getStore().set('providers', providers);
}

/**
 * Merge discovered models into a provider's static list. Static entries keep their metadata
 * (context limits, toolsets) unless the live list supplies a value; live-only models are appended.
 */
export function mergeDiscoveredModels(provider: ProviderConfig): ProviderConfig {
  const discovered = getDiscoveredModels(provider.id)?.models ?? [];
  if (discovered.length === 0) return provider;
  const models = [...provider.models];
  for (const live of discovered) {
    const index = models.findIndex((entry) => entry.id === live.id || entry.fullId === live.fullId);
    if (index >= 0) {
      const existing = models[index];
      models[index] = {
        ...existing,
        displayName: existing.displayName || live.displayName,
        contextWindow: existing.contextWindow ?? live.contextWindow,
        maxOutputTokens: existing.maxOutputTokens ?? live.maxOutputTokens,
      };
    } else {
      models.push({ ...live, provider: provider.id, fullId: live.fullId || `${provider.id}/${live.id}` });
    }
  }
  return { ...provider, models };
}

async function refreshProvider(providerId: string, run: () => Promise<ModelConfig[]>): Promise<ModelDiscoveryResult> {
  try {
    const models = await run();
    saveDiscovery(providerId, { fetchedAt: Date.now(), models });
    return { providerId, ok: true, count: models.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    saveDiscovery(providerId, { fetchedAt: Date.now(), models: [], error: message });
    console.warn(`[Model Discovery] ${providerId}: ${message}`);
    return { providerId, ok: false, count: 0, error: message };
  }
}

/**
 * Refresh live model lists. Providers without credentials (Anthropic with no key) are skipped.
 */
export async function refreshDiscoveredModels(options?: { providerIds?: string[] }): Promise<ModelDiscoveryResult[]> {
  const only = options?.providerIds?.map((id) => id.trim().toLowerCase());
  const wants = (id: string) => !only || only.includes(id);
  const jobs: Array<Promise<ModelDiscoveryResult>> = [];

  if (wants('anthropic')) {
    const anthropicKey = await getApiKey('anthropic');
    if (anthropicKey) {
      jobs.push(refreshProvider('anthropic', () => fetchAnthropicModels(anthropicKey)));
    }
  }

  for (const provider of listCustomModelProviders()) {
    if (!provider.baseUrl || !wants(provider.id)) continue;
    jobs.push(refreshProvider(provider.id, async () => {
      const apiKey = await getApiKey(provider.id);
      return fetchOpenAICompatibleModels(provider.id, provider.baseUrl as string, apiKey);
    }));
  }

  return Promise.all(jobs);
}

/**
 * One-off probe used by the Settings form before a provider is saved. Not cached.
 */
export async function probeOpenAICompatibleModels(
  providerId: string,
  baseUrl: string,
  apiKey?: string | null
): Promise<{ ok: boolean; models: ModelConfig[]; error?: string }> {
  try {
    const models = await fetchOpenAICompatibleModels(providerId, baseUrl, apiKey ?? (await getApiKey(providerId)));
    return { ok: true, models };
  } catch (error) {
    return { ok: false, models: [], error: error instanceof Error ? error.message : String(error) };
  }
}
