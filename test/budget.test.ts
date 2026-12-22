import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, test } from 'node:test';
import { BudgetError, BudgetMeter } from '../src/budget/meter.ts';
import { openJournal } from '../src/journal/journal.ts';

const folders: string[] = [];
afterEach(() => { for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true }); });
function journal() {
  const home = mkdtempSync(join(tmpdir(), 'rehearse-budget-'));
  folders.push(home);
  const store = openJournal(join(home, 'journal.db'));
  store.createRun({ runId: 'budget-run', specHash: 'hash', graphVersion: 'v1', mode: 'test', scenarioId: 'S0', timeBudgetMs: 1000, revision: 'test' });
  return store;
}

test('budget estimates are priced and capped across the journal', () => {
  const store = journal();
  try {
    const meter = new BudgetMeter(store, { capUsd: 0.000001 });
    assert.equal(meter.estimate({ model: 'gpt-6-luna', inputTokens: 100, outputTokens: 10 }), 15);
    meter.ensureCanSpend({ model: 'gpt-6-luna', inputTokens: 1, outputTokens: 1 });
    store.recordSpend({ runId: 'budget-run', source: 'test', model: 'gpt-6-luna', inputTokens: 20, outputTokens: 0, costUsdMicros: 5 });
    assert.throws(() => meter.ensureCanSpend({ model: 'gpt-6-luna', inputTokens: 20, outputTokens: 0 }), /journal-wide model spend cap/);
    assert.throws(() => meter.estimate({ model: 'unknown-model', inputTokens: 1, outputTokens: 1 }), BudgetError);
  } finally { store.close(); }
});

test('meter provider records conservative spend when usage is missing', async () => {
  const store = journal();
  try {
    const meter = new BudgetMeter(store, { capUsd: 5 });
    meter.recordActual('budget-run', 'test', 'gpt-6-luna');
    const conservativeSpend = store.totalSpendUsdMicros();
    assert.ok(conservativeSpend > 0);
    meter.recordActual('budget-run', 'test', 'gpt-6-luna', { inputTokens: 1, outputTokens: 10, reasoningTokens: 20 });
    assert.equal(store.totalSpendUsdMicros() - conservativeSpend,
      meter.estimate({ model: 'gpt-6-luna', inputTokens: 1, outputTokens: 10 }));
  } finally { store.close(); }
});
