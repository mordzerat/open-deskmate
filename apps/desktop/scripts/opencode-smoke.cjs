const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rootDir = path.join(__dirname, '..');
const cliPath = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'opencode.cmd' : 'opencode'
);

if (!fs.existsSync(cliPath)) {
  console.error('[smoke] OpenCode CLI not found at:', cliPath);
  process.exit(1);
}

const model = process.env.OPENCODE_MODEL;
if (!model) {
  console.error('[smoke] Set OPENCODE_MODEL (example: google/gemini-1.5-flash).');
  process.exit(1);
}

const hasKey =
  process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
  process.env.OPENAI_API_KEY ||
  process.env.ANTHROPIC_API_KEY ||
  process.env.XAI_API_KEY ||
  process.env.OLLAMA_HOST;

if (!hasKey) {
  console.error('[smoke] Set an API key env (GOOGLE_GENERATIVE_AI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / XAI_API_KEY) or OLLAMA_HOST.');
  process.exit(1);
}

const config = {
  $schema: 'https://opencode.ai/config.json',
  default_agent: 'accomplish',
  agent: {
    accomplish: {
      description: 'Smoke-test agent',
      prompt: 'You are Accomplish. Respond with a single word: ok.',
      mode: 'primary',
    },
  },
  permission: 'allow',
};

// Throwaway home for OpenCode: keeps the smoke run away from your own OpenCode config and database
// (a shared database from another OpenCode version can make `run` fail) and leaves nothing behind.
const smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-smoke-'));
const configPath = path.join(smokeDir, 'opencode.json');
fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

const env = {
  ...process.env,
  OPENCODE_CONFIG: configPath,
  XDG_CONFIG_HOME: path.join(smokeDir, 'config'),
  XDG_DATA_HOME: path.join(smokeDir, 'data'),
  XDG_STATE_HOME: path.join(smokeDir, 'state'),
  XDG_CACHE_HOME: path.join(smokeDir, 'cache'),
};

const args = [
  'run',
  'Reply with exactly: ok',
  '--format',
  'json',
  '--model',
  model,
  '--agent',
  'accomplish',
];

console.log('[smoke] Running:', cliPath, args.join(' '));

let child;
if (process.platform === 'win32') {
  const quoteCmdArg = (value) => {
    if (!/[ \t"]/g.test(value)) return value;
    return `"${value.replace(/"/g, '""')}"`;
  };
  const quotedArgs = args.map(quoteCmdArg).join(' ');
  const commandLine = `"${cliPath}" ${quotedArgs}`;
  child = spawn(commandLine, {
    env,
    stdio: 'inherit',
    shell: true,
  });
} else {
  child = spawn(cliPath, args, {
    env,
    stdio: 'inherit',
  });
}

child.on('exit', (code) => {
  try {
    fs.rmSync(smokeDir, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.warn('[smoke] Could not remove', smokeDir, error.message);
  }
  process.exit(code ?? 1);
});
