import { describe, expect, it } from 'vitest';
import {
  buildThinkingProviderOptions,
  getThinkingCapabilities,
  isThinkingRejectionError,
  parseClaudeModelId,
  resolveThinkingLevel,
} from '@accomplish/shared';

describe('parseClaudeModelId', () => {
  it('parses modern, dated and legacy ids', () => {
    expect(parseClaudeModelId('claude-opus-5-5')).toEqual({ family: 'opus', major: 5, minor: 5 });
    expect(parseClaudeModelId('anthropic/claude-sonnet-4-5-20250929')).toEqual({ family: 'sonnet', major: 4, minor: 5 });
    expect(parseClaudeModelId('claude-opus-5')).toEqual({ family: 'opus', major: 5, minor: 0 });
    expect(parseClaudeModelId('claude-3-7-sonnet-latest')).toEqual({ family: 'sonnet', major: 3, minor: 7 });
    expect(parseClaudeModelId('gpt-5')).toBeNull();
  });
});

describe('getThinkingCapabilities', () => {
  it('treats Opus 5.5, Sonnet 5.5 and Fable as adaptive-only (no Off)', () => {
    for (const id of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']) {
      const caps = getThinkingCapabilities('anthropic', id);
      expect(caps.style).toBe('anthropic-adaptive');
      expect(caps.canDisable).toBe(false);
      expect(caps.levels).not.toContain('off');
      expect(caps.levels).toContain('max');
    }
  });

  it('allows Off for Haiku 5.5 and Opus 4.6', () => {
    expect(getThinkingCapabilities('anthropic', 'claude-haiku-5-5').canDisable).toBe(true);
    expect(getThinkingCapabilities('anthropic', 'anthropic/claude-opus-4-6').style).toBe('anthropic-adaptive');
  });

  it('uses token budgets for older Claude models', () => {
    expect(getThinkingCapabilities('anthropic', 'claude-sonnet-4-5').style).toBe('anthropic-budget');
    expect(getThinkingCapabilities('anthropic', 'claude-opus-4-5').style).toBe('anthropic-budget');
  });

  it('supports local OpenAI-compatible providers such as Strata and Ollama', () => {
    const strata = getThinkingCapabilities('strata', 'strata/iq3_s');
    expect(strata.supported).toBe(true);
    expect(strata.style).toBe('openai-compatible');
    expect(getThinkingCapabilities('ollama', 'qwen3:latest').canDisable).toBe(true);
  });

  it('hides the selector for providers without known support', () => {
    expect(getThinkingCapabilities('google', 'gemini-3-pro-preview').supported).toBe(false);
    expect(getThinkingCapabilities('xai', 'grok-4').supported).toBe(false);
    expect(getThinkingCapabilities('openai', 'gpt-4o').supported).toBe(false);
  });
});

describe('buildThinkingProviderOptions', () => {
  it('sends nothing for the default level', () => {
    expect(buildThinkingProviderOptions('anthropic', 'claude-opus-5-5', 'default')).toBeNull();
    expect(buildThinkingProviderOptions('anthropic', 'claude-opus-5-5', undefined)).toBeNull();
  });

  it('maps adaptive Claude models to effort', () => {
    expect(buildThinkingProviderOptions('anthropic', 'claude-opus-5-5', 'high')).toEqual({
      thinking: { type: 'adaptive' },
      effort: 'high',
    });
    expect(buildThinkingProviderOptions('anthropic', 'claude-haiku-5-5', 'off')).toEqual({
      thinking: { type: 'disabled' },
    });
  });

  it('ignores Off for adaptive-only models instead of sending a rejected value', () => {
    expect(resolveThinkingLevel('anthropic', 'claude-sonnet-5-5', 'off')).toBe('default');
    expect(buildThinkingProviderOptions('anthropic', 'claude-sonnet-5-5', 'off')).toBeNull();
  });

  it('maps older Claude models to a token budget', () => {
    expect(buildThinkingProviderOptions('anthropic', 'claude-sonnet-4-5', 'medium')).toEqual({
      thinking: { type: 'enabled', budgetTokens: 10000 },
    });
  });

  it('maps OpenAI-compatible servers to reasoning effort and the chat-template switch', () => {
    expect(buildThinkingProviderOptions('strata', 'iq3_s', 'off')).toEqual({
      chat_template_kwargs: { enable_thinking: false },
    });
    expect(buildThinkingProviderOptions('strata', 'iq3_s', 'max')).toEqual({
      reasoningEffort: 'high',
      chat_template_kwargs: { enable_thinking: true },
    });
  });

  it('maps OpenAI reasoning models to reasoningEffort', () => {
    expect(buildThinkingProviderOptions('openai', 'gpt-5-codex', 'low')).toEqual({ reasoningEffort: 'low' });
  });
});

describe('isThinkingRejectionError', () => {
  it('detects provider rejections of thinking parameters', () => {
    expect(isThinkingRejectionError('400 Bad Request: thinking.type "disabled" is not supported for this model')).toBe(true);
    expect(isThinkingRejectionError(new Error('Unrecognized request argument supplied: reasoning_effort'))).toBe(true);
    expect(isThinkingRejectionError({ message: 'invalid value for effort' })).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isThinkingRejectionError('401 Unauthorized: invalid x-api-key')).toBe(false);
    expect(isThinkingRejectionError('Model is thinking...')).toBe(false);
    expect(isThinkingRejectionError('')).toBe(false);
  });
});
