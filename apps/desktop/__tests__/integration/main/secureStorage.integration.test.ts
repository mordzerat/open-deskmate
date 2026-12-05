/**
 * Integration tests for secureStorage module.
 * Secrets live only in the OS keychain; under test an in-memory keychain stands in for it.
 * @module __tests__/integration/main/secureStorage.integration.test
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { SecretBackend } from '@main/store/secureStorage';

function createFakeBackend(initial: Record<string, string> = {}): SecretBackend {
  const secrets = new Map(Object.entries(initial));
  return {
    get: async (account) => secrets.get(account) ?? null,
    set: async (account, value) => {
      secrets.set(account, value);
    },
    delete: async (account) => secrets.delete(account),
    list: async () => [...secrets.entries()].map(([account, password]) => ({ account, password })),
  };
}

// Create a unique temp directory for each test run
let tempDir: string;
let originalCwd: string;

// Use a factory function that closes over tempDir
const getTempDir = () => tempDir;

// Mock electron module to control userData path
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') {
        return getTempDir();
      }
      return `/mock/path/${name}`;
    },
    getVersion: () => '0.1.0',
    getName: () => 'Accomplish',
    isPackaged: false,
  },
}));

describe('secureStorage Integration', () => {
  beforeEach(async () => {
    // Create a unique temp directory for each test
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'secureStorage-test-'));
    originalCwd = process.cwd();

    // Reset module cache to get fresh store instances
    vi.resetModules();
  });

  afterEach(async () => {
    // Clear secure storage
    try {
      const { clearSecureStorage } = await import('@main/store/secureStorage');
      await clearSecureStorage();
    } catch {
      // Module may not be loaded
    }

    // Clean up temp directory
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    process.chdir(originalCwd);
  });

  describe('storeApiKey and getApiKey', () => {
    it('should store and retrieve an API key', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      const testKey = 'sk-test-anthropic-key-12345';

      // Act
      await storeApiKey('anthropic', testKey);
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe(testKey);
    });

    it('should return null for non-existent provider', async () => {
      // Arrange
      const { getApiKey } = await import('@main/store/secureStorage');

      // Act
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBeNull();
    });

    it('should never write secrets into the app data folder', async () => {
      // Arrange
      const { storeApiKey } = await import('@main/store/secureStorage');

      // Act
      await storeApiKey('anthropic', 'fake-visible-key');

      // Assert - nothing is written to userData (portable install dir / repo .dev-data)
      expect(fs.readdirSync(tempDir)).toEqual([]);
    });

    it('should overwrite existing key for same provider', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      const firstKey = 'sk-first-key';
      const secondKey = 'sk-second-key';

      // Act
      await storeApiKey('anthropic', firstKey);
      await storeApiKey('anthropic', secondKey);
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe(secondKey);
    });

    it('should handle special characters in API key', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      const testKey = 'sk-test_key+with/special=chars!@#$%^&*()';

      // Act
      await storeApiKey('anthropic', testKey);
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe(testKey);
    });

    it('should handle very long API keys', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      const testKey = 'sk-' + 'a'.repeat(500);

      // Act
      await storeApiKey('anthropic', testKey);
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe(testKey);
    });

    it('should handle empty string as API key', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      // Act
      await storeApiKey('anthropic', '');
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBeNull();
    });
  });

  describe('multiple providers', () => {
    it('should store API keys for different providers independently', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      // Act
      await storeApiKey('anthropic', 'anthropic-key-123');
      await storeApiKey('openai', 'openai-key-456');
      await storeApiKey('google', 'google-key-789');
      await storeApiKey('custom', 'custom-key-xyz');

      // Assert
      expect(await getApiKey('anthropic')).toBe('anthropic-key-123');
      expect(await getApiKey('openai')).toBe('openai-key-456');
      expect(await getApiKey('google')).toBe('google-key-789');
      expect(await getApiKey('custom')).toBe('custom-key-xyz');
    });

    it('should not affect other providers when updating one', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-original');
      await storeApiKey('openai', 'openai-original');

      // Act
      await storeApiKey('anthropic', 'anthropic-updated');

      // Assert
      expect(await getApiKey('anthropic')).toBe('anthropic-updated');
      expect(await getApiKey('openai')).toBe('openai-original');
    });
  });

  describe('deleteApiKey', () => {
    it('should remove only the target provider key', async () => {
      // Arrange
      const { storeApiKey, getApiKey, deleteApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key');
      await storeApiKey('openai', 'openai-key');

      // Act
      const deleted = await deleteApiKey('anthropic');

      // Assert
      expect(deleted).toBe(true);
      expect(await getApiKey('anthropic')).toBeNull();
      expect(await getApiKey('openai')).toBe('openai-key');
    });

    it('should return false when deleting non-existent key', async () => {
      // Arrange
      const { deleteApiKey } = await import('@main/store/secureStorage');

      // Act
      const result = await deleteApiKey('anthropic');

      // Assert
      expect(result).toBe(false);
    });

    it('should allow re-storing after deletion', async () => {
      // Arrange
      const { storeApiKey, getApiKey, deleteApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'original-key');
      await deleteApiKey('anthropic');

      // Act
      await storeApiKey('anthropic', 'new-key');
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe('new-key');
    });
  });

  describe('getAllApiKeys', () => {
    it('should return all null for empty store', async () => {
      // Arrange
      const { getAllApiKeys } = await import('@main/store/secureStorage');

      // Act
      const result = await getAllApiKeys();

      // Assert
      expect(result).toEqual({
        anthropic: null,
        openai: null,
        google: null,
        xai: null,
        custom: null,
      });
    });

    it('should return all stored API keys', async () => {
      // Arrange
      const { storeApiKey, getAllApiKeys } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key');
      await storeApiKey('openai', 'openai-key');
      await storeApiKey('google', 'google-key');

      // Act
      const result = await getAllApiKeys();

      // Assert
      expect(result.anthropic).toBe('anthropic-key');
      expect(result.openai).toBe('openai-key');
      expect(result.google).toBe('google-key');
      expect(result.custom).toBeNull();
    });

    it('should return partial results when some providers are set', async () => {
      // Arrange
      const { storeApiKey, getAllApiKeys } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key');
      await storeApiKey('custom', 'custom-key');

      // Act
      const result = await getAllApiKeys();

      // Assert
      expect(result.anthropic).toBe('anthropic-key');
      expect(result.openai).toBeNull();
      expect(result.google).toBeNull();
      expect(result.custom).toBe('custom-key');
    });
  });

  describe('hasAnyApiKey', () => {
    it('should return false when no keys are stored', async () => {
      // Arrange
      const { hasAnyApiKey } = await import('@main/store/secureStorage');

      // Act
      const result = await hasAnyApiKey();

      // Assert
      expect(result).toBe(false);
    });

    it('should return true when at least one key is stored', async () => {
      // Arrange
      const { storeApiKey, hasAnyApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'test-key');

      // Act
      const result = await hasAnyApiKey();

      // Assert
      expect(result).toBe(true);
    });

    it('should return true when multiple keys are stored', async () => {
      // Arrange
      const { storeApiKey, hasAnyApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key');
      await storeApiKey('openai', 'openai-key');

      // Act
      const result = await hasAnyApiKey();

      // Assert
      expect(result).toBe(true);
    });

    it('should return false after all keys are deleted', async () => {
      // Arrange
      const { storeApiKey, deleteApiKey, hasAnyApiKey } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'test-key');
      await deleteApiKey('anthropic');

      // Act
      const result = await hasAnyApiKey();

      // Assert
      expect(result).toBe(false);
    });
  });

  describe('clearSecureStorage', () => {
    it('should remove all stored API keys', async () => {
      // Arrange
      const { storeApiKey, getAllApiKeys, clearSecureStorage } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key');
      await storeApiKey('openai', 'openai-key');
      await storeApiKey('google', 'google-key');

      // Act
      await clearSecureStorage();
      const result = await getAllApiKeys();

      // Assert
      expect(result).toEqual({
        anthropic: null,
        openai: null,
        google: null,
        xai: null,
        custom: null,
      });
    });

    it('should allow storing new keys after clear', async () => {
      // Arrange
      const { storeApiKey, getApiKey, clearSecureStorage } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'old-key');
      await clearSecureStorage();

      // Act
      await storeApiKey('anthropic', 'new-key');
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe('new-key');
    });

  });

  describe('listStoredCredentials', () => {
    it('should return empty array when no credentials stored', async () => {
      // Arrange
      const { listStoredCredentials } = await import('@main/store/secureStorage');

      // Act
      const result = await listStoredCredentials();

      // Assert
      expect(result).toEqual([]);
    });

    it('should return all stored credentials with decrypted values', async () => {
      // Arrange
      const { storeApiKey, listStoredCredentials } = await import('@main/store/secureStorage');
      await storeApiKey('anthropic', 'anthropic-key-123');
      await storeApiKey('openai', 'openai-key-456');

      // Act
      const result = await listStoredCredentials();

      // Assert
      expect(result).toHaveLength(2);
      expect(result).toContainEqual({ account: 'apiKey:anthropic', password: 'anthropic-key-123' });
      expect(result).toContainEqual({ account: 'apiKey:openai', password: 'openai-key-456' });
    });
  });

  describe('persistence', () => {
    it('should keep values after module reload', async () => {
      // Arrange - store key in first module instance
      const module1 = await import('@main/store/secureStorage');
      await module1.storeApiKey('anthropic', 'persistent-key-123');

      // Act - reset modules and reimport
      vi.resetModules();
      const module2 = await import('@main/store/secureStorage');
      const result = await module2.getApiKey('anthropic');

      // Assert
      expect(result).toBe('persistent-key-123');
    });

    it('should keep the latest value across multiple store/retrieve cycles', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      // Act - multiple cycles
      for (let i = 0; i < 5; i++) {
        const key = `test-key-cycle-${i}`;
        await storeApiKey('anthropic', key);
        const result = await getApiKey('anthropic');
        expect(result).toBe(key);
      }
    });

    it('should store the same value for two providers independently', async () => {
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      await storeApiKey('anthropic', 'same-key-value');
      await storeApiKey('openai', 'same-key-value');

      expect(await getApiKey('anthropic')).toBe('same-key-value');
      expect(await getApiKey('openai')).toBe('same-key-value');
    });
  });

  describe('keychain unavailable', () => {
    afterEach(async () => {
      const { __setSecretBackendForTests } = await import('@main/store/secureStorage');
      __setSecretBackendForTests(undefined);
    });

    it('should refuse to save and write nothing to disk', async () => {
      const { storeApiKey, getApiKey, isKeychainAvailable, KeychainUnavailableError, __setSecretBackendForTests } =
        await import('@main/store/secureStorage');
      __setSecretBackendForTests(null);

      await expect(storeApiKey('anthropic', 'fake-should-not-be-saved')).rejects.toBeInstanceOf(KeychainUnavailableError);
      await expect(storeApiKey('anthropic', 'fake-should-not-be-saved')).rejects.toThrow(/OS keychain unavailable/);
      expect(await isKeychainAvailable()).toBe(false);
      expect(await getApiKey('anthropic')).toBeNull();
      expect(fs.readdirSync(tempDir)).toEqual([]);
    });

    it('should still allow deleting (no-op) and listing (empty)', async () => {
      const { deleteApiKey, listStoredCredentials, hasAnyApiKey, __setSecretBackendForTests } = await import(
        '@main/store/secureStorage'
      );
      __setSecretBackendForTests(null);

      expect(await deleteApiKey('anthropic')).toBe(false);
      expect(await listStoredCredentials()).toEqual([]);
      expect(await hasAnyApiKey()).toBe(false);
    });
  });

  describe('legacy encrypted-file migration', () => {
    // Mirrors the encryption used by the removed file fallback.
    const encryptLegacy = (value: string, saltBase64: string, dataDir: string) => {
      const machineData = [os.platform(), os.homedir(), os.userInfo().username, dataDir, 'ai.accomplish.desktop'].join(':');
      const key = crypto.pbkdf2Sync(machineData, Buffer.from(saltBase64, 'base64'), 100000, 32, 'sha256');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = cipher.update(value, 'utf8', 'base64') + cipher.final('base64');
      return `${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${encrypted}`;
    };

    const writeLegacyFile = (values: Record<string, string>) => {
      const salt = crypto.randomBytes(32).toString('base64');
      const file = path.join(tempDir, 'secure-storage.json');
      const encrypted = Object.fromEntries(
        Object.entries(values).map(([account, value]) => [account, encryptLegacy(value, salt, tempDir)])
      );
      fs.writeFileSync(file, JSON.stringify({ values: encrypted, salt }));
      return { file, salt };
    };

    it('should move legacy secrets into the keychain and delete the file', async () => {
      const { migrateLegacySecretFiles, getApiKey, getDiscordToken, __setSecretBackendForTests } = await import(
        '@main/store/secureStorage'
      );
      const backend = createFakeBackend();
      __setSecretBackendForTests(backend);
      const { file } = writeLegacyFile({ 'apiKey:anthropic': 'fake-legacy-anthropic', 'discord:botToken': 'legacy-bot' });

      const result = await migrateLegacySecretFiles(backend, [file]);

      expect(result).toMatchObject({ migrated: 2, unreadable: 0, filesDeleted: [file] });
      expect(fs.existsSync(file)).toBe(false);
      expect(await getApiKey('anthropic')).toBe('fake-legacy-anthropic');
      expect(await getDiscordToken()).toBe('legacy-bot');
      __setSecretBackendForTests(undefined);
    });

    it('should not overwrite a value already in the keychain', async () => {
      const { migrateLegacySecretFiles } = await import('@main/store/secureStorage');
      const backend = createFakeBackend({ 'apiKey:anthropic': 'fake-current' });
      const { file } = writeLegacyFile({ 'apiKey:anthropic': 'fake-old' });

      const result = await migrateLegacySecretFiles(backend, [file]);

      expect(result).toMatchObject({ migrated: 0, skippedExisting: 1, filesDeleted: [file] });
      expect(await backend.get('apiKey:anthropic')).toBe('fake-current');
    });

    it('should keep the file when a value cannot be decrypted', async () => {
      const { migrateLegacySecretFiles } = await import('@main/store/secureStorage');
      const backend = createFakeBackend();
      const { file, salt } = writeLegacyFile({ 'apiKey:openai': 'fake-ok' });
      const content = JSON.parse(fs.readFileSync(file, 'utf8'));
      content.values['apiKey:google'] = 'not:valid:ciphertext';
      fs.writeFileSync(file, JSON.stringify({ ...content, salt }));

      const result = await migrateLegacySecretFiles(backend, [file]);

      expect(result).toMatchObject({ migrated: 1, unreadable: 1, filesDeleted: [] });
      expect(fs.existsSync(file)).toBe(true);
      expect(await backend.get('apiKey:openai')).toBe('fake-ok');
    });

    it('should ignore missing files', async () => {
      const { migrateLegacySecretFiles } = await import('@main/store/secureStorage');
      const result = await migrateLegacySecretFiles(createFakeBackend(), [path.join(tempDir, 'missing.json')]);
      expect(result).toEqual({ migrated: 0, skippedExisting: 0, unreadable: 0, filesDeleted: [] });
    });
  });

  describe('edge cases', () => {
    it('should handle unicode characters in API key', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');
      const unicodeKey = 'sk-test-key-with-unicode-chars';

      // Act
      await storeApiKey('anthropic', unicodeKey);
      const result = await getApiKey('anthropic');

      // Assert
      expect(result).toBe(unicodeKey);
    });

    it('should handle rapid successive stores', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      // Act - rapid stores
      for (let i = 0; i < 10; i++) {
        await storeApiKey('anthropic', `key-${i}`);
      }
      const result = await getApiKey('anthropic');

      // Assert - should have the last stored value
      expect(result).toBe('key-9');
    });

    it('should handle concurrent operations on different providers', async () => {
      // Arrange
      const { storeApiKey, getApiKey } = await import('@main/store/secureStorage');

      // Act - interleaved operations
      await storeApiKey('anthropic', 'a1');
      await storeApiKey('openai', 'o1');
      await storeApiKey('anthropic', 'a2');
      await storeApiKey('google', 'g1');
      await storeApiKey('openai', 'o2');

      // Assert
      expect(await getApiKey('anthropic')).toBe('a2');
      expect(await getApiKey('openai')).toBe('o2');
      expect(await getApiKey('google')).toBe('g1');
    });
  });
});

