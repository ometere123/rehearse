import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetStatus, changedFiles, parseResult, parseResultIfValid, redactText } from '../scripts/tirion-task.mjs';

test('budget checks existing spend and the proposed cap', () => {
  assert.deepEqual(budgetStatus('{"costUsd":0.4}\n', 0.3, 1), {
    allowed: true, spent: 0.4, reason: '',
  });
  assert.equal(budgetStatus('{"costUsd":0.8}', 0.3, 1).allowed, false);
  assert.equal(budgetStatus('{"costUsd":null}', 0.1, 1).allowed, false);
});

test('changed file reporting compares content hashes, including previously untracked files', () => {
  const before = new Map([['tracked.ts', 'old-hash'], ['new.ts', 'same-hash']]);
  const after = new Map([['tracked.ts', 'new-hash'], ['new.ts', 'same-hash'], ['added.ts', 'hash']]);
  assert.deepEqual(changedFiles(before, after), ['tracked.ts', 'added.ts']);
});

test('redaction preserves short settings and removes long secrets and token prefixes', () => {
  const input = 'short=1 secret=abcdefghijklmno sk-123456789012 ghp_123456789012';
  assert.equal(redactText(input, { FOO_KEY: '1', API_TOKEN: 'abcdefghijklmno' }),
    'short=1 secret=[REDACTED] [REDACTED] [REDACTED]');
});

test('result parsing extracts session outcome, token counts and cost', () => {
  const parsed = parseResult(JSON.stringify({
    session_id: 'session-1', outcome: { status: 'completed' },
    usage: { turn: { input_tokens: 12, cached_input_tokens: 3, output_tokens: 4, estimated_usd_micros: 250000 } },
  }));
  assert.deepEqual({
    sessionId: parsed.sessionId, outcome: parsed.outcome, inputTokens: parsed.inputTokens,
    cachedInputTokens: parsed.cachedInputTokens, outputTokens: parsed.outputTokens, costUsd: parsed.costUsd,
  }, {
    sessionId: 'session-1', outcome: 'completed', inputTokens: 12,
    cachedInputTokens: 3, outputTokens: 4, costUsd: 0.25,
  });
});

test('parseResultIfValid preserves incomplete outcomes and marks invalid output unknown', () => {
  assert.equal(parseResultIfValid(JSON.stringify({
    session_id: 'session-2', outcome: { status: 'incomplete' },
  }))?.outcome, 'incomplete');
  assert.equal(parseResultIfValid('not JSON'), null);
  assert.equal(parseResultIfValid('{}'), null);
});
