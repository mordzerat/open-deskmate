/**
 * Integration tests for the OpenCode config generator (src/main/opencode/config-generator.ts).
 *
 * Uses the real filesystem (temporary folders), the real settings/provider stores and the in-memory
 * secret backend used under test. Only Electron and the permission API port are mocked.
 * Stores write into the per-file throwaway home set up by __tests__/setup.ts.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildThinkingProviderOptions } from '@accomplish/shared';

let tempUserDataDir = '';
let tempAppDir = '';

const mockApp = vi.hoisted(() => ({
  isPackaged: false,
  getAppPath: () => '',
  getPath: (_name: string) => '',
}));

vi.mock('electron', () => ({ app: mockApp }));
vi.mock('@main/permission-api', () => ({ PERMISSION_API_PORT: 9999 }));

const CONFIG_MODULE = '@main/opencode/config-generator';
const FAKE_PROVIDER_KEY = 'fake-provider-key-for-config-test';
const ENV_KEYS = ['OPENCODE_CONFIG', 'OPENDESKMATE_LOG_OPENCODE_CONFIG'] as const;
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath');

type GeneratedConfig = {
  $schema: string;
  default_agent: string;
  enabled_providers?: unknown;
  permission: Record<string, unknown>;
  agent: Record<string, { description: string; mode: string; prompt: string }>;
  mcp: Record<string, { type: string; enabled: boolean; command: string[]; environment: Record<string, string> }>;
  provider?: Record<string, { options?: Record<string, unknown>; models?: Record<string, { options?: unknown }> }>;
};

async function generate(): Promise<{ configPath: string; text: string; config: GeneratedConfig }> {
  const { generateOpenCodeConfig } = await import(CONFIG_MODULE);
  const configPath: string = await generateOpenCodeConfig();
  const text = fs.readFileSync(configPath, 'utf-8');
  return { configPath, text, config: JSON.parse(text) as GeneratedConfig };
}

async function addCustomProvider(id: string, requiresApiKey: boolean, baseUrl = 'http://127.0.0.1:47831/v1') {
  const { upsertCustomModelProvider } = await import('@main/store/modelProviders');
  upsertCustomModelProvider({
    id,
    name: id,
    requiresApiKey,
    baseUrl,
    models: [{ id: 'local-model', displayName: 'Local model', provider: id, fullId: `${id}/local-model` }],
  });
}

const expectedConfigPath = () => path.join(tempUserDataDir, 'opencode', 'agents', 'main', 'opencode.json');

describe('OpenCode config generator (integration)', () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    // The module graph is large; load it once so the first test does not pay the cold-start cost
    // (which used to push it past the default 5 s timeout on a busy machine).
    await import(CONFIG_MODULE);
  }, 60_000);

  beforeEach(async () => {
    vi.resetModules();
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];

    tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-config-test-userData-'));
    tempAppDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-config-test-app-'));
    fs.mkdirSync(path.join(tempAppDir, 'skills', 'file-permission', 'src'), { recursive: true });
    fs.writeFileSync(path.join(tempAppDir, 'skills', 'file-permission', 'src', 'index.ts'), '// fixture');

    mockApp.isPackaged = false;
    mockApp.getAppPath = () => tempAppDir;
    mockApp.getPath = (name: string) => (name === 'userData' ? tempUserDataDir : path.join(tempUserDataDir, name));

    // Start every test from empty stores.
    const { clearAppSettings } = await import('@main/store/appSettings');
    const { replaceCustomModelProviders } = await import('@main/store/modelProviders');
    const { clearThinkingSuppression } = await import('@main/services/thinking-runtime');
    clearAppSettings();
    replaceCustomModelProviders([]);
    clearThinkingSuppression();
  });

  afterEach(async () => {
    const { deleteApiKey } = await import('@main/store/secureStorage');
    await deleteApiKey('keyed');

    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    if (originalResourcesPath) Object.defineProperty(process, 'resourcesPath', originalResourcesPath);
    else delete (process as { resourcesPath?: string }).resourcesPath;

    fs.rmSync(tempUserDataDir, { recursive: true, force: true, maxRetries: 3 });
    fs.rmSync(tempAppDir, { recursive: true, force: true, maxRetries: 3 });
  });

  describe('getSkillsPath()', () => {
    it('uses <app path>/skills in dev mode', async () => {
      const { getSkillsPath } = await import(CONFIG_MODULE);
      expect(getSkillsPath()).toBe(path.join(tempAppDir, 'skills'));
    });

    it('uses <resources>/skills when packaged', async () => {
      mockApp.isPackaged = true;
      const resourcesPath = path.join(tempAppDir, 'Resources');
      Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true, writable: true });

      const { getSkillsPath } = await import(CONFIG_MODULE);
      expect(getSkillsPath()).toBe(path.join(resourcesPath, 'skills'));
    });
  });

  describe('config file', () => {
    it('is written to <userData>/opencode/agents/main/opencode.json and exported via OPENCODE_CONFIG', async () => {
      const { getOpenCodeConfigPath } = await import(CONFIG_MODULE);
      const { configPath, text } = await generate();

      expect(configPath).toBe(expectedConfigPath());
      expect(getOpenCodeConfigPath()).toBe(expectedConfigPath());
      expect(process.env.OPENCODE_CONFIG).toBe(configPath);
      expect(text).toContain('\n'); // pretty-printed for people reading it
    });

    it('replaces an existing (even corrupt) config on regeneration', async () => {
      fs.mkdirSync(path.dirname(expectedConfigPath()), { recursive: true });
      fs.writeFileSync(expectedConfigPath(), '{ not json');

      const { config } = await generate();
      expect(config.$schema).toBe('https://opencode.ai/config.json');
    });

    it('has the expected top-level structure', async () => {
      const { ACCOMPLISH_AGENT_NAME } = await import(CONFIG_MODULE);
      const { config } = await generate();

      expect(ACCOMPLISH_AGENT_NAME).toBe('accomplish');
      expect(config.$schema).toBe('https://opencode.ai/config.json');
      expect(config.default_agent).toBe('accomplish');
      expect(config.permission).toMatchObject({ '*': 'allow' });
      // Forcing enabled_providers can leave OpenCode with "no providers found" and no NDJSON output.
      expect(config.enabled_providers).toBeUndefined();
    });

    it('defines the primary accomplish agent with the real skills path in its prompt', async () => {
      const { config } = await generate();
      const agent = config.agent.accomplish;

      expect(agent.mode).toBe('primary');
      expect(agent.prompt).toContain(path.join(tempAppDir, 'skills'));
      expect(agent.prompt).not.toContain('{{SKILLS_PATH}}');
    });

    it('registers the file-permission MCP server with the permission API port', async () => {
      const { config } = await generate();
      const server = config.mcp['file-permission'];

      expect(server).toMatchObject({ type: 'local', enabled: true });
      expect(server.command.slice(0, 2)).toEqual(['npx', 'tsx']);
      expect(server.environment.PERMISSION_API_PORT).toBe('9999');
    });
  });

  describe('custom providers', () => {
    it('never writes a provider API key into the file; it references an env variable instead', async () => {
      const { storeApiKey } = await import('@main/store/secureStorage');
      const { customProviderApiKeyEnvName } = await import('@main/opencode/provider-key-env');
      await addCustomProvider('keyed', true);
      await storeApiKey('keyed', FAKE_PROVIDER_KEY);

      const { text, config } = await generate();

      expect(text).not.toContain(FAKE_PROVIDER_KEY);
      expect(config.provider?.keyed?.options).toMatchObject({
        baseURL: 'http://127.0.0.1:47831/v1',
        apiKey: `{env:${customProviderApiKeyEnvName('keyed')}}`,
      });
    });

    it('omits apiKey for providers without a saved key', async () => {
      await addCustomProvider('keyless', false);

      const { config } = await generate();

      expect(config.provider?.keyless?.options?.baseURL).toBe('http://127.0.0.1:47831/v1');
      expect(config.provider?.keyless?.options).not.toHaveProperty('apiKey');
      expect(config.provider?.keyless?.models).toHaveProperty('local-model');
    });

    it('normalizes a MiniMax base URL ending in /v to /v1', async () => {
      await addCustomProvider('minimax', true, 'https://api.minimax.io/v');

      const { config } = await generate();
      expect(config.provider?.minimax?.options?.baseURL).toBe('https://api.minimax.io/v1');
    });
  });

  describe('thinking levels', () => {
    const fullId = 'anthropic/claude-opus-5-5';

    it('adds the per-model provider options for a chosen level', async () => {
      const { setModelThinkingLevel } = await import('@main/store/appSettings');
      setModelThinkingLevel(fullId, 'high');

      const { config } = await generate();

      const expected = buildThinkingProviderOptions('anthropic', 'claude-opus-5-5', 'high');
      expect(expected).toBeTruthy();
      expect(config.provider?.anthropic?.models?.['claude-opus-5-5']?.options).toEqual(expected);
    });

    it('sends nothing for Default', async () => {
      const { config } = await generate();
      expect(config.provider?.anthropic).toBeUndefined();
    });

    it('sends nothing for a model whose provider rejected the options this session', async () => {
      const { setModelThinkingLevel } = await import('@main/store/appSettings');
      const { suppressThinkingForModel } = await import('@main/services/thinking-runtime');
      setModelThinkingLevel(fullId, 'high');
      suppressThinkingForModel(fullId);

      const { config } = await generate();
      expect(config.provider?.anthropic).toBeUndefined();
    });
  });

  describe('system prompt', () => {
    it('covers browser automation, file permissions and user confirmations', async () => {
      const { config } = await generate();
      const prompt = config.agent.accomplish.prompt;

      expect(prompt.toLowerCase()).toContain('playwright');
      expect(prompt).toContain('request_file_permission');
      expect(prompt).toContain('AskUserQuestion');
    });

    it('changes the file-permission guidance when workspace writes need approval', async () => {
      const { buildOpenCodeSystemPrompt } = await import(CONFIG_MODULE);
      const build = (allowWorkspaceWritesWithoutPrompt: boolean): string =>
        buildOpenCodeSystemPrompt({
          skillsPath: path.join(tempAppDir, 'skills'),
          customMcpRegistryPath: path.join(tempUserDataDir, 'opencode', 'custom-mcp-servers.json'),
          permissionSettings: {
            file: { allowWorkspaceWritesWithoutPrompt, allowTaskScopedAllowAll: true, defaultDecision: 'prompt' },
            runtime: {
              defaultToolDecision: 'prompt',
              defaultQuestionDecision: 'prompt',
              allowedToolNames: [],
              blockedToolNames: [],
            },
            audit: { maxEntries: 200 },
          },
        });

      const autoAllowed = build(true);
      const needsApproval = build(false);

      expect(autoAllowed).not.toContain('NOT auto-allowed');
      expect(needsApproval).toContain('NOT auto-allowed');
    });
  });
});
