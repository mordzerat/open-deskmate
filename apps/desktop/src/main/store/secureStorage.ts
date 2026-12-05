import { app } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Secret storage (API keys, bot tokens, connector secrets) backed only by the OS keychain:
 * macOS Keychain, Windows Credential Manager or Linux Secret Service, via `keytar`.
 *
 * Secrets are never written to the app's data folder. That folder can be the portable install directory
 * or the repo's `.dev-data` (see portable-data.ts), so a file fallback would put secrets next to the app.
 * When the keychain is unavailable, saving throws KeychainUnavailableError and reading returns null.
 *
 * Earlier versions fell back to an AES-encrypted electron-store file (`secure-storage*.json`). On first
 * keychain access those values are moved into the keychain and the file is deleted (see migrateLegacySecretFiles).
 *
 * Tests (VITEST / NODE_ENV=test) use an in-memory store and never touch the real keychain.
 */

const KEYCHAIN_SERVICE = 'ai.accomplish.desktop';

export class KeychainUnavailableError extends Error {
  readonly code = 'KEYCHAIN_UNAVAILABLE';

  constructor() {
    super(
      'OS keychain unavailable: the secret was not saved. OpenDeskmate stores API keys and tokens only in the ' +
        'OS keychain (Windows Credential Manager, macOS Keychain or Linux Secret Service).'
    );
    this.name = 'KeychainUnavailableError';
  }
}

export interface StoredCredential {
  account: string;
  password: string;
}

export interface SecretBackend {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<boolean>;
  list(): Promise<StoredCredential[]>;
}

function isTestEnv(): boolean {
  return Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test';
}

// Kept on globalThis so test values survive vi.resetModules(), like a real keychain survives a restart.
const TEST_SECRETS_KEY = Symbol.for('opendeskmate.secureStorage.testSecrets');

function createMemoryBackend(): SecretBackend {
  const globalStore = globalThis as unknown as Record<symbol, Map<string, string> | undefined>;
  const secrets = (globalStore[TEST_SECRETS_KEY] ??= new Map<string, string>());
  return {
    get: async (account) => secrets.get(account) ?? null,
    set: async (account, value) => {
      secrets.set(account, value);
    },
    delete: async (account) => secrets.delete(account),
    list: async () => [...secrets.entries()].map(([account, password]) => ({ account, password })),
  };
}

async function loadKeytarBackend(): Promise<SecretBackend | null> {
  try {
    const module = await import('keytar');
    const keytar = ((module as unknown as { default?: typeof import('keytar') }).default || module) as typeof import('keytar');
    return {
      get: (account) => keytar.getPassword(KEYCHAIN_SERVICE, account),
      set: (account, value) => keytar.setPassword(KEYCHAIN_SERVICE, account, value),
      delete: (account) => keytar.deletePassword(KEYCHAIN_SERVICE, account),
      list: async () =>
        (await keytar.findCredentials(KEYCHAIN_SERVICE)).map((cred) => ({ account: cred.account, password: cred.password })),
    };
  } catch (error) {
    console.error('[SecureStorage] OS keychain unavailable (keytar failed to load):', error);
    return null;
  }
}

let backendPromise: Promise<SecretBackend | null> | null = null;
let backendOverride: SecretBackend | null | undefined;

async function getBackend(): Promise<SecretBackend | null> {
  if (backendOverride !== undefined) return backendOverride;
  if (!backendPromise) {
    backendPromise = (async () => {
      if (isTestEnv()) return createMemoryBackend();
      const backend = await loadKeytarBackend();
      if (backend) {
        try {
          await migrateLegacySecretFiles(backend, getLegacySecretFileCandidates());
        } catch (error) {
          console.error('[SecureStorage] Legacy secret migration failed:', error);
        }
      }
      return backend;
    })();
  }
  return backendPromise;
}

/** Test hook: force a backend (null simulates an unavailable keychain); pass undefined to restore. */
export function __setSecretBackendForTests(backend: SecretBackend | null | undefined): void {
  backendOverride = backend;
  backendPromise = null;
}

/** Whether secrets can be saved on this machine. */
export async function isKeychainAvailable(): Promise<boolean> {
  return (await getBackend()) !== null;
}

async function setSecret(account: string, value: string): Promise<void> {
  if (value === '') {
    await deleteSecret(account);
    return;
  }
  const backend = await getBackend();
  if (!backend) throw new KeychainUnavailableError();
  await backend.set(account, value);
}

async function getSecret(account: string): Promise<string | null> {
  const backend = await getBackend();
  if (!backend) return null;
  return (await backend.get(account)) || null;
}

async function deleteSecret(account: string): Promise<boolean> {
  const backend = await getBackend();
  if (!backend) return false;
  return backend.delete(account);
}

// ---------------------------------------------------------------------------------------------------------
// Legacy encrypted-file migration
// ---------------------------------------------------------------------------------------------------------

const LEGACY_FILE_NAMES = ['secure-storage.json', 'secure-storage-dev.json'];
const LEGACY_DATA_DIR_NAMES = ['OpenDeskmate', 'Open Deskmate', 'opendeskmate', path.join('@accomplish', 'desktop'), 'Accomplish'];

/** Folders where earlier versions may have left `secure-storage*.json`. */
export function getLegacySecretFileCandidates(): string[] {
  const dirs = new Set<string>();
  try {
    dirs.add(app.getPath('userData'));
  } catch {
    // ignore
  }
  try {
    const appData = app.getPath('appData');
    for (const name of LEGACY_DATA_DIR_NAMES) dirs.add(path.join(appData, name));
  } catch {
    // ignore
  }
  return [...dirs].flatMap((dir) => LEGACY_FILE_NAMES.map((file) => path.join(dir, file)));
}

/**
 * Decrypts a value written by the old file fallback. Its key was derived from machine values plus the
 * userData folder the file lived in, so `dataDir` must be the file's own folder.
 */
function decryptLegacyValue(encrypted: string, saltBase64: string, dataDir: string): string | null {
  try {
    const [ivBase64, authTagBase64, ciphertext] = encrypted.split(':');
    if (!ivBase64 || !authTagBase64 || ciphertext === undefined) return null;
    const machineData = [os.platform(), os.homedir(), os.userInfo().username, dataDir, KEYCHAIN_SERVICE].join(':');
    const key = crypto.pbkdf2Sync(machineData, Buffer.from(saltBase64, 'base64'), 100000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivBase64, 'base64'));
    decipher.setAuthTag(Buffer.from(authTagBase64, 'base64'));
    return decipher.update(ciphertext, 'base64', 'utf8') + decipher.final('utf8');
  } catch {
    return null;
  }
}

export interface LegacyMigrationResult {
  migrated: number;
  skippedExisting: number;
  unreadable: number;
  filesDeleted: string[];
}

/**
 * Moves secrets from legacy `secure-storage*.json` files into the keychain. A value already in the keychain
 * wins. A file is deleted once every value in it is in the keychain; files with undecryptable values are kept.
 */
export async function migrateLegacySecretFiles(backend: SecretBackend, files: string[]): Promise<LegacyMigrationResult> {
  const result: LegacyMigrationResult = { migrated: 0, skippedExisting: 0, unreadable: 0, filesDeleted: [] };

  for (const file of files) {
    let parsed: { values?: Record<string, string>; salt?: string };
    try {
      if (!fs.existsSync(file)) continue;
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      console.warn('[SecureStorage] Could not read legacy secret file:', file);
      continue;
    }

    const values = parsed.values ?? {};
    let unreadableInFile = 0;
    for (const [account, encrypted] of Object.entries(values)) {
      if (await backend.get(account)) {
        result.skippedExisting += 1;
        continue;
      }
      const decrypted = parsed.salt ? decryptLegacyValue(encrypted, parsed.salt, path.dirname(file)) : null;
      if (!decrypted) {
        unreadableInFile += 1;
        continue;
      }
      await backend.set(account, decrypted);
      result.migrated += 1;
    }

    result.unreadable += unreadableInFile;
    if (unreadableInFile === 0) {
      fs.rmSync(file, { force: true });
      result.filesDeleted.push(file);
    } else {
      console.warn(`[SecureStorage] ${unreadableInFile} legacy secret(s) in ${file} could not be decrypted; file kept.`);
    }
  }

  if (result.migrated > 0 || result.filesDeleted.length > 0) {
    console.log(
      `[SecureStorage] Moved ${result.migrated} legacy secret(s) into the OS keychain; removed ${result.filesDeleted.length} file(s).`
    );
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------
// Public API (account names are unchanged from earlier versions, so existing keychain entries keep working)
// ---------------------------------------------------------------------------------------------------------

const apiKeyAccount = (provider: string) => `apiKey:${provider}`;
const DISCORD_TOKEN_ACCOUNT = 'discord:botToken';
const TELEGRAM_TOKEN_ACCOUNT = 'telegram:botToken';
const VOICEWAKE_ACCESS_KEY_ACCOUNT = 'voicewake:accessKey';
const GATEWAY_TOKEN_ACCOUNT = 'gateway:token';
const GATEWAY_PASSWORD_ACCOUNT = 'gateway:password';
const gatewayConnectorSecretAccount = (connectorId: string) => `gateway-connector:${connectorId}:secret`;
const appConnectorSecretAccount = (connectorId: string) => `app-connector:${connectorId}:secret`;
const appConnectorOAuthClientSecretAccount = (connectorId: string) => `app-connector-oauth-client:${connectorId}:client-secret`;

const hasValue = (value: string | null) => Boolean(value && value.trim().length > 0);

/** Store an API key securely. An empty string deletes it. */
export const storeApiKey = (provider: string, apiKey: string) => setSecret(apiKeyAccount(provider), apiKey);
/** Retrieve an API key. */
export const getApiKey = (provider: string) => getSecret(apiKeyAccount(provider));
/** Delete an API key. */
export const deleteApiKey = (provider: string) => deleteSecret(apiKeyAccount(provider));

export const storeDiscordToken = (token: string) => setSecret(DISCORD_TOKEN_ACCOUNT, token);
export const getDiscordToken = () => getSecret(DISCORD_TOKEN_ACCOUNT);
export const deleteDiscordToken = () => deleteSecret(DISCORD_TOKEN_ACCOUNT);

export const storeTelegramToken = (token: string) => setSecret(TELEGRAM_TOKEN_ACCOUNT, token);
export const getTelegramToken = () => getSecret(TELEGRAM_TOKEN_ACCOUNT);
export const deleteTelegramToken = () => deleteSecret(TELEGRAM_TOKEN_ACCOUNT);

export const storeVoiceWakeAccessKey = (accessKey: string) => setSecret(VOICEWAKE_ACCESS_KEY_ACCOUNT, accessKey);
export const getVoiceWakeAccessKey = () => getSecret(VOICEWAKE_ACCESS_KEY_ACCOUNT);
export const deleteVoiceWakeAccessKey = () => deleteSecret(VOICEWAKE_ACCESS_KEY_ACCOUNT);

export const storeGatewayToken = (token: string) => setSecret(GATEWAY_TOKEN_ACCOUNT, token);
export const getGatewayToken = () => getSecret(GATEWAY_TOKEN_ACCOUNT);
export const deleteGatewayToken = () => deleteSecret(GATEWAY_TOKEN_ACCOUNT);

export const storeGatewayPassword = (password: string) => setSecret(GATEWAY_PASSWORD_ACCOUNT, password);
export const getGatewayPassword = () => getSecret(GATEWAY_PASSWORD_ACCOUNT);
export const deleteGatewayPassword = () => deleteSecret(GATEWAY_PASSWORD_ACCOUNT);

export const storeGatewayConnectorSecret = (connectorId: string, secret: string) =>
  setSecret(gatewayConnectorSecretAccount(connectorId), secret);
export const getGatewayConnectorSecret = (connectorId: string) => getSecret(gatewayConnectorSecretAccount(connectorId));
export const deleteGatewayConnectorSecret = (connectorId: string) => deleteSecret(gatewayConnectorSecretAccount(connectorId));
export const hasGatewayConnectorSecret = async (connectorId: string) => hasValue(await getGatewayConnectorSecret(connectorId));

export const storeAppConnectorSecret = (connectorId: string, secret: string) =>
  setSecret(appConnectorSecretAccount(connectorId), secret);
export const getAppConnectorSecret = (connectorId: string) => getSecret(appConnectorSecretAccount(connectorId));
export const deleteAppConnectorSecret = (connectorId: string) => deleteSecret(appConnectorSecretAccount(connectorId));
export const hasAppConnectorSecret = async (connectorId: string) => hasValue(await getAppConnectorSecret(connectorId));

export const storeAppConnectorOAuthClientSecret = (connectorId: string, clientSecret: string) =>
  setSecret(appConnectorOAuthClientSecretAccount(connectorId), clientSecret);
export const getAppConnectorOAuthClientSecret = (connectorId: string) =>
  getSecret(appConnectorOAuthClientSecretAccount(connectorId));
export const deleteAppConnectorOAuthClientSecret = (connectorId: string) =>
  deleteSecret(appConnectorOAuthClientSecretAccount(connectorId));
export const hasAppConnectorOAuthClientSecret = async (connectorId: string) =>
  hasValue(await getAppConnectorOAuthClientSecret(connectorId));

/** Supported API key providers */
export type ApiKeyProvider = 'anthropic' | 'openai' | 'google' | 'xai' | 'custom';

/** Get all API keys for all providers */
export async function getAllApiKeys(): Promise<Record<ApiKeyProvider, string | null>> {
  const [anthropic, openai, google, xai, custom] = await Promise.all([
    getApiKey('anthropic'),
    getApiKey('openai'),
    getApiKey('google'),
    getApiKey('xai'),
    getApiKey('custom'),
  ]);
  return { anthropic, openai, google, xai, custom };
}

/** Check if any API key is stored */
export async function hasAnyApiKey(): Promise<boolean> {
  const credentials = await listStoredCredentials();
  return credentials.some((credential) => credential.account.startsWith('apiKey:') && hasValue(credential.password));
}

/** List all stored credentials for this app (account names with their values). */
export async function listStoredCredentials(): Promise<StoredCredential[]> {
  const backend = await getBackend();
  if (!backend) return [];
  return backend.list();
}

/** Remove every secret this app stored (used by fresh-install cleanup). */
export async function clearSecureStorage(): Promise<void> {
  const backend = await getBackend();
  if (!backend) return;
  const credentials = await backend.list();
  await Promise.all(credentials.map((credential) => backend.delete(credential.account)));
}
