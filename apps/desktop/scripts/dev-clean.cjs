// Runs `pnpm dev` with CLEAN_START=1 on every platform (the old `CLEAN_START=1 vite` only worked in POSIX shells).
// CLEAN_START wipes the dev data folder (<repo>/.dev-data, see src/main/portable-data.ts) on launch.
// API keys live in the OS keychain and are not affected.
const { spawn } = require('child_process');
const path = require('path');

const child = spawn('pnpm', ['run', 'dev'], {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, CLEAN_START: '1' },
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
