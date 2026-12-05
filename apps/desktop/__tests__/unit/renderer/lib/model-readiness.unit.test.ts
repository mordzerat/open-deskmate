import { describe, expect, it, vi } from 'vitest';
import type { ProviderConfig, SelectedModel } from '@accomplish/shared';
import { isModelSetupReady } from '@/lib/model-readiness';

function api(options: { hasKey?: boolean; selected?: SelectedModel | null; custom?: Partial<ProviderConfig>[] }) {
  return {
    hasAnyApiKey: vi.fn(async () => options.hasKey ?? false),
    getSelectedModel: vi.fn(async () => options.selected ?? null),
    listCustomModelProviders: vi.fn(async () => (options.custom ?? []) as ProviderConfig[]),
  };
}

describe('isModelSetupReady()', () => {
  it('is ready when any API key is saved', async () => {
    expect(await isModelSetupReady(api({ hasKey: true }))).toBe(true);
  });

  it('is ready when Ollama is selected', async () => {
    expect(await isModelSetupReady(api({ selected: { provider: 'ollama', model: 'ollama/qwen3' } }))).toBe(true);
  });

  it('is ready for a selected local server that needs no key (Strata)', async () => {
    const setup = api({
      selected: { provider: 'strata', model: 'strata/iq3_s' },
      custom: [{ id: 'strata', requiresApiKey: false }],
    });
    expect(await isModelSetupReady(setup)).toBe(true);
  });

  it('is not ready for a custom provider that needs a key when none is saved', async () => {
    const setup = api({
      selected: { provider: 'work-box', model: 'work-box/qwen' },
      custom: [{ id: 'work-box', requiresApiKey: true }],
    });
    expect(await isModelSetupReady(setup)).toBe(false);
  });

  it('is not ready with nothing configured', async () => {
    const setup = api({});
    expect(await isModelSetupReady(setup)).toBe(false);
    expect(setup.listCustomModelProviders).not.toHaveBeenCalled();
  });

  it('is not ready when the selected provider no longer exists', async () => {
    expect(await isModelSetupReady(api({ selected: { provider: 'gone', model: 'gone/x' } }))).toBe(false);
  });
});
