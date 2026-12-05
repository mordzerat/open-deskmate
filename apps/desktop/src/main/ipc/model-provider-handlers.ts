import type { ModelConfig, ProviderConfig } from "@accomplish/shared";
import { getThinkingCapabilities, isThinkingLevel } from "@accomplish/shared";
import { getModelThinkingLevels, setModelThinkingLevel } from "../store/appSettings";
import { clearThinkingSuppression, listSuppressedThinkingModels } from "../services/thinking-runtime";
import type { IpcMainInvokeEvent } from "electron";
import { listModelProviders } from "../services/model-providers";
import { clearDiscoveredModels, listDiscoveredModels, probeOpenAICompatibleModels, refreshDiscoveredModels } from "../services/model-discovery";
import { sanitizeToolsetIds } from "../services/toolsets";
import { deleteBuiltinProviderModel, deleteCustomModelProvider, listBuiltinProviderModelOverrides, listCustomModelProviders, upsertBuiltinProviderModel, upsertCustomModelProvider } from "../store/modelProviders";
import { handle } from "./register-handler";
import { sanitizeProviderId, sanitizeString } from './sanitizers';

/**
 * Register provider catalog and custom model configuration handlers
 */
export function registerModelProviderHandlers(): void {

  // Model providers: merged list (built-ins + user custom)
  handle('model-providers:list', async () => {
    return listModelProviders();
  });


  // Model providers: custom providers only
  handle('model-providers:custom:list', async () => {
    return listCustomModelProviders();
  });


  // Model providers: user-added models for built-in providers such as Google/OpenAI/Anthropic/xAI.
  handle('model-providers:builtin-models:list', async () => {
    return listBuiltinProviderModelOverrides();
  });


  handle('model-providers:builtin-models:upsert', async (
    _event: IpcMainInvokeEvent,
    payload: { providerId: string; model: ModelConfig }
  ) => {
    const providerId = sanitizeProviderId(payload?.providerId, 'providerId');
    const model = payload?.model;
    if (!model || typeof model !== 'object') {
      throw new Error('model is required');
    }
    const modelId = sanitizeString(model.id, 'model.id', 128);
    const displayName = sanitizeString(model.displayName || modelId, 'model.displayName', 128);
    const contextWindow = typeof model.contextWindow === 'number' && Number.isFinite(model.contextWindow)
      ? Math.max(1, Math.floor(model.contextWindow))
      : undefined;
    const maxOutputTokens = typeof model.maxOutputTokens === 'number' && Number.isFinite(model.maxOutputTokens)
      ? Math.max(1, Math.floor(model.maxOutputTokens))
      : undefined;
    const toolsetIds = model.toolsetIds !== undefined
      ? sanitizeToolsetIds(model.toolsetIds, 'model.toolsetIds')
      : undefined;
    return upsertBuiltinProviderModel(providerId, {
      id: modelId,
      displayName,
      provider: providerId,
      fullId: `${providerId}/${modelId}`,
      contextWindow,
      maxOutputTokens,
      supportsVision: model.supportsVision === true ? true : undefined,
      toolsetIds,
    });
  });


  handle('model-providers:builtin-models:delete', async (
    _event: IpcMainInvokeEvent,
    payload: { providerId: string; modelId: string }
  ) => {
    const providerId = sanitizeProviderId(payload?.providerId, 'providerId');
    const modelId = sanitizeString(payload?.modelId, 'modelId', 256);
    return { ok: deleteBuiltinProviderModel(providerId, modelId) };
  });


  // Model providers: create/update custom provider
  handle('model-providers:upsert', async (_event: IpcMainInvokeEvent, config: ProviderConfig) => {
    if (!config || typeof config !== 'object') {
      throw new Error('Invalid provider configuration');
    }

    const providerId = sanitizeProviderId(config.id, 'provider.id');
    const name = sanitizeString(config.name || providerId, 'provider.name', 128);
    const requiresApiKey = config.requiresApiKey !== false;
    const baseUrl = config.baseUrl ? sanitizeString(config.baseUrl, 'provider.baseUrl', 1024) : undefined;
    const apiKeyEnvVar = config.apiKeyEnvVar ? sanitizeString(config.apiKeyEnvVar, 'provider.apiKeyEnvVar', 128) : undefined;

    const models = Array.isArray(config.models) ? config.models : [];
    if (models.length === 0) {
      throw new Error('Provider must include at least one model');
    }

    const sanitizedModels: ModelConfig[] = models.map((model, index) => {
      const modelId = sanitizeString(model?.id, `models[${index}].id`, 128);
      const displayName = sanitizeString(model?.displayName || modelId, `models[${index}].displayName`, 128);
      const fullId = model?.fullId
        ? sanitizeString(model.fullId, `models[${index}].fullId`, 256)
        : `${providerId}/${modelId}`;
      const contextWindow = typeof model?.contextWindow === 'number' && Number.isFinite(model.contextWindow)
        ? Math.max(1, Math.floor(model.contextWindow))
        : undefined;
      const maxOutputTokens = typeof model?.maxOutputTokens === 'number' && Number.isFinite(model.maxOutputTokens)
        ? Math.max(1, Math.floor(model.maxOutputTokens))
        : undefined;
      const toolsetIds = model?.toolsetIds !== undefined
        ? sanitizeToolsetIds(model.toolsetIds, `models[${index}].toolsetIds`)
        : undefined;
      return {
        id: modelId,
        displayName,
        provider: providerId,
        fullId,
        contextWindow,
        maxOutputTokens,
        supportsVision: model?.supportsVision === true ? true : undefined,
        toolsetIds,
      };
    });

    const saved = upsertCustomModelProvider({
      id: providerId,
      name,
      requiresApiKey,
      baseUrl,
      apiKeyEnvVar,
      models: sanitizedModels,
    });
    // Pick up any extra models the server exposes; failures only affect the cached live list.
    if (saved.baseUrl) {
      void refreshDiscoveredModels({ providerIds: [providerId] }).catch(() => undefined);
    }
    return saved;
  });


  // Model providers: delete custom provider
  handle('model-providers:delete', async (_event: IpcMainInvokeEvent, providerId: string) => {
    const id = sanitizeProviderId(providerId, 'providerId');
    const ok = deleteCustomModelProvider(id);
    if (ok) clearDiscoveredModels(id);
    return { ok };
  });


  // Live model lists: refresh from Anthropic (if a key is stored) and from custom provider base URLs.
  handle('model-providers:refresh', async (_event: IpcMainInvokeEvent, payload?: { providerIds?: string[] }) => {
    const providerIds = Array.isArray(payload?.providerIds)
      ? payload.providerIds.map((id, index) => sanitizeProviderId(id, `providerIds[${index}]`))
      : undefined;
    return refreshDiscoveredModels({ providerIds });
  });


  handle('model-providers:discovery:status', async () => {
    const status: Record<string, { fetchedAt: number; count: number; error?: string }> = {};
    for (const [providerId, entry] of Object.entries(listDiscoveredModels())) {
      status[providerId] = {
        fetchedAt: entry.fetchedAt,
        count: Array.isArray(entry.models) ? entry.models.length : 0,
        ...(entry.error ? { error: entry.error } : {}),
      };
    }
    return status;
  });


  // Probe an OpenAI-compatible base URL (e.g. Strata) for its models before saving the provider.
  handle('model-providers:probe', async (
    _event: IpcMainInvokeEvent,
    payload: { providerId: string; baseUrl: string }
  ) => {
    const providerId = sanitizeProviderId(payload?.providerId, 'providerId');
    const baseUrl = sanitizeString(payload?.baseUrl, 'baseUrl', 1024);
    return probeOpenAICompatibleModels(providerId, baseUrl);
  });


  // Thinking levels: per-model selection plus models whose thinking was auto-disabled this session.
  handle('model:thinking:get', async () => {
    return {
      levels: getModelThinkingLevels(),
      suppressed: listSuppressedThinkingModels(),
    };
  });


  handle('model:thinking:set', async (
    _event: IpcMainInvokeEvent,
    payload: { fullId: string; level: string }
  ) => {
    const fullId = sanitizeString(payload?.fullId, 'fullId', 256);
    const level = payload?.level;
    if (!isThinkingLevel(level)) {
      throw new Error('level must be one of default, off, low, medium, high, max');
    }
    const slash = fullId.indexOf('/');
    if (slash <= 0) {
      throw new Error('fullId must look like provider/model');
    }
    const caps = getThinkingCapabilities(fullId.slice(0, slash), fullId.slice(slash + 1));
    if (level !== 'default' && !caps.levels.includes(level)) {
      throw new Error(`Thinking level "${level}" is not available for ${fullId}`);
    }
    setModelThinkingLevel(fullId, level);
    // A deliberate change means the user wants to try again.
    clearThinkingSuppression(fullId);
    return { fullId, level };
  });
}
