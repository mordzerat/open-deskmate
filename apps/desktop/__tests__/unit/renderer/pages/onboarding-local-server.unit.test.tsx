// @vitest-environment jsdom
/**
 * Onboarding "Connect a model" step: the Local server tab (Strata, LM Studio, llama.cpp, custom).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listModelProviders: vi.fn(),
  getAppSettings: vi.fn(),
  getSelectedModel: vi.fn(),
  getOllamaConfig: vi.fn(),
  getSkillsStatus: vi.fn(),
  probeModelProvider: vi.fn(),
  upsertCustomModelProvider: vi.fn(),
  addApiKey: vi.fn(),
  setSelectedModel: vi.fn(),
}));

vi.mock('@/lib/accomplish', () => ({ getAccomplish: () => api }));

import OnboardingPage from '@/pages/Onboarding';

const STRATA_MODEL = { id: 'iq3_s', displayName: 'Qwen IQ3_S', provider: 'strata', fullId: 'strata/iq3_s' };

async function openLocalServerTab() {
  render(<OnboardingPage onComplete={() => {}} />);
  await waitFor(() => expect(api.getSkillsStatus).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByTestId('onboarding-tab-local-server'));
}

describe('Onboarding: Local server tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listModelProviders.mockResolvedValue([]);
    api.getAppSettings.mockResolvedValue({});
    api.getSelectedModel.mockResolvedValue(null);
    api.getOllamaConfig.mockResolvedValue(null);
    api.getSkillsStatus.mockResolvedValue([]);
    api.probeModelProvider.mockResolvedValue({ ok: true, models: [STRATA_MODEL] });
    api.upsertCustomModelProvider.mockImplementation(async (provider) => provider);
    api.addApiKey.mockResolvedValue({});
    api.setSelectedModel.mockResolvedValue(undefined);
  });

  it('starts on Strata with its default URL', async () => {
    await openLocalServerTab();

    expect(screen.getByTestId('onboarding-server-url')).toHaveValue('http://127.0.0.1:47831/v1');
    expect(screen.getByTestId('onboarding-server-save')).toBeDisabled();
  });

  it('fetches models, saves Strata as a provider without a key and selects the model', async () => {
    await openLocalServerTab();

    fireEvent.click(screen.getByTestId('onboarding-server-fetch'));
    expect(await screen.findByTestId('onboarding-server-model')).toHaveValue('iq3_s');
    expect(api.probeModelProvider).toHaveBeenCalledWith({ providerId: 'strata', baseUrl: 'http://127.0.0.1:47831/v1' });

    fireEvent.click(screen.getByTestId('onboarding-server-save'));
    await screen.findByText(/Using Qwen IQ3_S/);

    expect(api.addApiKey).not.toHaveBeenCalled();
    expect(api.upsertCustomModelProvider).toHaveBeenCalledWith({
      id: 'strata',
      name: 'Strata (local)',
      requiresApiKey: false,
      baseUrl: 'http://127.0.0.1:47831/v1',
      models: [STRATA_MODEL],
    });
    expect(api.setSelectedModel).toHaveBeenCalledWith({ provider: 'strata', model: 'strata/iq3_s' });
  });

  it('switches presets and uses the edited URL', async () => {
    await openLocalServerTab();

    fireEvent.click(screen.getByTestId('onboarding-server-lmstudio'));
    expect(screen.getByTestId('onboarding-server-url')).toHaveValue('http://127.0.0.1:1234/v1');

    fireEvent.change(screen.getByTestId('onboarding-server-url'), { target: { value: 'http://192.168.1.20:1234/v1' } });
    fireEvent.click(screen.getByTestId('onboarding-server-fetch'));

    await waitFor(() =>
      expect(api.probeModelProvider).toHaveBeenCalledWith({ providerId: 'lmstudio', baseUrl: 'http://192.168.1.20:1234/v1' })
    );
  });

  it('saves a custom server under its name and stores the optional key in the keychain', async () => {
    await openLocalServerTab();

    fireEvent.click(screen.getByTestId('onboarding-server-custom'));
    fireEvent.change(screen.getByPlaceholderText('My server'), { target: { value: 'Work box' } });
    fireEvent.change(screen.getByTestId('onboarding-server-url'), { target: { value: 'http://10.0.0.5:8000/v1' } });
    fireEvent.click(screen.getByTestId('onboarding-server-fetch'));
    await screen.findByTestId('onboarding-server-model');

    fireEvent.change(screen.getByPlaceholderText('Only if your server needs one'), { target: { value: 'fake-local-key' } });
    fireEvent.click(screen.getByTestId('onboarding-server-save'));
    await screen.findByText(/Using Qwen IQ3_S on Work box/);

    expect(api.addApiKey).toHaveBeenCalledWith('work-box', 'fake-local-key');
    expect(api.upsertCustomModelProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'work-box',
        requiresApiKey: true,
        models: [expect.objectContaining({ provider: 'work-box', fullId: 'work-box/iq3_s' })],
      })
    );
    expect(api.setSelectedModel).toHaveBeenCalledWith({ provider: 'work-box', model: 'work-box/iq3_s' });
  });

  it('explains when the server cannot be reached', async () => {
    api.probeModelProvider.mockResolvedValue({ ok: false, models: [], error: 'ECONNREFUSED' });
    await openLocalServerTab();

    fireEvent.click(screen.getByTestId('onboarding-server-fetch'));

    expect(await screen.findByText(/ECONNREFUSED\. Is the server running\?/)).toBeInTheDocument();
    expect(api.upsertCustomModelProvider).not.toHaveBeenCalled();
  });
});
