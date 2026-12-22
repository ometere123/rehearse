import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { openJournal } from '../src/journal/journal.ts';
import { LeaseHeldError } from '../src/journal/types.ts';

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

test('multiple connections can share a journal and serialize lease acquisition', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rehearse-concurrent-'));
  directories.push(directory);
  const path = join(directory, 'journal.sqlite');
  const first = openJournal(path);
  const second = openJournal(path);
  try {
    first.createRun({ runId: 'r', specHash: 's', graphVersion: 'g', mode: 'm', scenarioId: 'c', timeBudgetMs: 10, revision: 'v' });
    assert.equal(second.getRun('r')?.runId, 'r');
    first.acquireLease('r', 'first', 60_000);
    assert.throws(() => second.acquireLease('r', 'second', 60_000), LeaseHeldError);
  } finally {
    first.close();
    second.close();
  }
});
