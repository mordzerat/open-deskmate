/**
 * Vitest setup file for tests
 * Configures testing-library matchers and global test utilities
 */

import '@testing-library/jest-dom/vitest';
import fs from 'fs';
import path from 'path';

// Each test file gets its own HOME/APPDATA/XDG folders inside the run's throwaway home (created by
// __tests__/global-setup.ts), so stores written by one file never leak into another. This runs before
// the test file imports anything, so stores created at import time already use these folders.
const testHome = process.env.OPENDESKMATE_TEST_HOME;
if (testHome && fs.existsSync(testHome)) {
  const fileHome = fs.mkdtempSync(path.join(testHome, 'file-'));
  const folders: Record<string, string> = {
    HOME: path.join(fileHome, 'home'),
    USERPROFILE: path.join(fileHome, 'home'),
    APPDATA: path.join(fileHome, 'appdata', 'Roaming'),
    LOCALAPPDATA: path.join(fileHome, 'appdata', 'Local'),
    XDG_CONFIG_HOME: path.join(fileHome, 'xdg', 'config'),
    XDG_DATA_HOME: path.join(fileHome, 'xdg', 'data'),
    XDG_STATE_HOME: path.join(fileHome, 'xdg', 'state'),
    XDG_CACHE_HOME: path.join(fileHome, 'xdg', 'cache'),
  };
  for (const [name, dir] of Object.entries(folders)) {
    fs.mkdirSync(dir, { recursive: true });
    process.env[name] = dir;
  }
}

if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Extend global types for test utilities
declare global {
  // Add any global test utilities here if needed
}

export {};
