/**
 * Runtime state for thinking levels.
 *
 * When a provider rejects the thinking/reasoning parameters for a model, the adapter retries the
 * task once without them and marks the model as "suppressed" for the rest of this app session, so
 * later tasks do not fail the same way. Changing the model's thinking level clears the suppression.
 */
import {
  buildThinkingProviderOptions,
  resolveThinkingLevel,
  type ThinkingLevel,
} from '@accomplish/shared';
import { getModelThinkingLevel, getModelThinkingLevels } from '../store/appSettings';

const suppressedModels = new Set<string>();

function splitFullId(fullId: string): { provider: string; modelId: string } | null {
  const index = fullId.indexOf('/');
  if (index <= 0 || index === fullId.length - 1) return null;
  return { provider: fullId.slice(0, index), modelId: fullId.slice(index + 1) };
}

export function suppressThinkingForModel(fullId: string): void {
  suppressedModels.add(fullId);
}

export function clearThinkingSuppression(fullId?: string): void {
  if (fullId) suppressedModels.delete(fullId);
  else suppressedModels.clear();
}

export function isThinkingSuppressed(fullId: string): boolean {
  return suppressedModels.has(fullId);
}

export function listSuppressedThinkingModels(): string[] {
  return [...suppressedModels];
}

/** Effective level for a model after capability checks and session suppression. */
export function getEffectiveThinkingLevel(fullId: string): ThinkingLevel {
  if (suppressedModels.has(fullId)) return 'default';
  const parts = splitFullId(fullId);
  if (!parts) return 'default';
  return resolveThinkingLevel(parts.provider, parts.modelId, getModelThinkingLevel(fullId));
}

/** Provider options to send for a model, or null when nothing should be sent. */
export function getThinkingOptionsForModel(fullId: string): Record<string, unknown> | null {
  const level = getEffectiveThinkingLevel(fullId);
  if (level === 'default') return null;
  const parts = splitFullId(fullId);
  return parts ? buildThinkingProviderOptions(parts.provider, parts.modelId, level) : null;
}

/**
 * Thinking options for every model with a stored, non-suppressed level, grouped by provider id
 * and keyed by model id (without the provider prefix).
 */
export function collectThinkingOptionsByProvider(): Record<string, Record<string, Record<string, unknown>>> {
  const result: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const fullId of Object.keys(getModelThinkingLevels())) {
    const parts = splitFullId(fullId);
    if (!parts) continue;
    const options = getThinkingOptionsForModel(fullId);
    if (!options) continue;
    (result[parts.provider] ??= {})[parts.modelId] = options;
  }
  return result;
}
