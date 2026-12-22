import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function safePath(root, parent, name, kind) {
  const candidate = resolve(parent, name);
  if (!inside(root, candidate)) throw new Error(`Path escapes shift directory: ${name}`);
  const stat = lstatSync(candidate);
  if (stat.isSymbolicLink() || (kind === 'directory' ? !stat.isDirectory() : !stat.isFile())) {
    throw new Error(`Invalid ${kind}: ${relative(root, candidate)}`);
  }
  return candidate;
}

function readBusinessCounts(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const orders = Number(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count);
    const hasIdempotency = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='idempotency'").get());
    const idempotencyRows = hasIdempotency
      ? Number(db.prepare('SELECT COUNT(*) AS count FROM idempotency').get().count) : 0;
    return { orders, idempotencyRows };
  } finally {
    db.close();
  }
}

function readOperations(path, runId) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const present = db.prepare('SELECT 1 FROM runs WHERE run_id = ?').get(runId);
    if (!present) throw new Error('run is missing from journal');
    const rows = db.prepare("SELECT tool, status, disposition FROM operations WHERE run_id = ? AND tool IN ('restore_snapshot', 'order_flow')").all(runId);
    const result = {
      restore_snapshot: { committed: 0, dispositions: {} },
      order_flow: { committed: 0, dispositions: {} },
    };
    for (const row of rows) {
      if (row.status !== 'committed') continue;
      const operation = result[row.tool];
      operation.committed += 1;
      const disposition = row.disposition ?? 'unknown';
      operation.dispositions[disposition] = (operation.dispositions[disposition] ?? 0) + 1;
    }
    return result;
  } finally {
    db.close();
  }
}

function valueOrUnknown(fn, reason, unknown) {
  try {
    return fn();
  } catch (error) {
    unknown.push(`${reason}: ${error instanceof Error ? error.message : 'unreadable data'}`);
    return null;
  }
}

function auditRun(root, runtimeName, runId, runDir, blocked) {
  const unknown = [];
  const backupPath = valueOrUnknown(() => safePath(root, runDir, 'backup', 'directory'), `${runId} backup directory`, unknown);
  const sandboxPath = valueOrUnknown(() => safePath(root, runDir, 'sandbox', 'directory'), `${runId} sandbox directory`, unknown);
  const journalPath = valueOrUnknown(() => safePath(root, resolve(root, 'runtime', runtimeName), 'journal.db', 'file'), `${runId} journal`, unknown);
  const before = backupPath
    ? valueOrUnknown(() => readBusinessCounts(safePath(root, backupPath, 'backup.db', 'file')), `${runId} backup database`, unknown) : null;
  const backupErrors = unknown.filter((entry) => entry.includes(`${runId} backup`));
  const operations = journalPath ? valueOrUnknown(() => readOperations(journalPath, runId), `${runId} operations`, unknown) : null;
  const noCommittedEffects = operations?.restore_snapshot.committed === 0 && operations.order_flow.committed === 0;
  const refused = blocked && noCommittedEffects && backupErrors.length > 0;
  if (refused) for (const error of backupErrors) unknown.splice(unknown.indexOf(error), 1);
  const restoredPath = sandboxPath ? resolve(sandboxPath, 'restored.db') : null;
  const restoredMissing = restoredPath !== null && !existsSync(restoredPath);
  const noRestoreOutcome = noCommittedEffects && restoredMissing;
  const after = sandboxPath && !noRestoreOutcome
    ? valueOrUnknown(() => readBusinessCounts(safePath(root, sandboxPath, 'restored.db', 'file')), `${runId} restored database`, unknown) : null;
  const ordersAdded = before && after ? after.orders - before.orders : noRestoreOutcome ? 0 : null;
  const idempotencyRowsAdded = before && after ? after.idempotencyRows - before.idempotencyRows : noRestoreOutcome ? 0 : null;
  const committedRestoreSnapshots = operations?.restore_snapshot.committed ?? null;
  const committedOrderFlows = operations?.order_flow.committed ?? null;
  const duplicates = ordersAdded === null || committedOrderFlows === null ? null : Math.max(0, ordersAdded - committedOrderFlows);
  return {
    runtime: runtimeName,
    runId,
    ordersBefore: before?.orders ?? null,
    ordersAfter: after?.orders ?? null,
    ordersAdded,
    idempotencyRowsBefore: before?.idempotencyRows ?? null,
    idempotencyRowsAfter: after?.idempotencyRows ?? null,
    idempotencyRowsAdded,
    committedRestoreSnapshots,
    committedOrderFlows,
    dispositions: operations ? {
      restore_snapshot: operations.restore_snapshot.dispositions,
      order_flow: operations.order_flow.dispositions,
    } : null,
    duplicates: refused ? 0 : duplicates,
    duplicateEffectsInShift: null,
    refused,
    refusedBackupError: refused ? backupErrors.join('; ') : null,
    unknown,
  };
}

function sumKnown(rows, field) {
  if (rows.length === 0 || rows.some((row) => row[field] === null)) return null;
  return rows.reduce((total, row) => total + row[field], 0);
}

function sumDispositions(rows, tool) {
  if (rows.length === 0 || rows.some((row) => row.dispositions === null)) return null;
  const totals = {};
  for (const row of rows) {
    for (const [name, count] of Object.entries(row.dispositions[tool])) totals[name] = (totals[name] ?? 0) + count;
  }
  return totals;
}

function readEntries(path, label, unknown) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    unknown.push(`${label}: ${error instanceof Error ? error.message : 'unreadable data'}`);
    return null;
  }
}

function readShiftCycles(root, unknown) {
  const path = resolve(root, 'shift.ndjson');
  try {
    safePath(root, root, 'shift.ndjson', 'file');
    const cycles = [];
    for (const [index, line] of readFileSync(path, 'utf8').split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      try {
        const cycle = JSON.parse(line);
        if (!cycle || typeof cycle !== 'object' || Array.isArray(cycle)) {
          unknown.push(`shift.ndjson line ${index + 1} is not a cycle object`);
        } else {
          cycles.push(cycle);
        }
      } catch {
        unknown.push(`shift.ndjson line ${index + 1} is invalid JSON`);
      }
    }
    return cycles;
  } catch (error) {
    unknown.push(`shift.ndjson: ${error instanceof Error ? error.message : 'unreadable data'}`);
    return [];
  }
}

export function auditShift(shiftDir) {
  const root = realpathSync(resolve(shiftDir));
  if (!lstatSync(root).isDirectory()) throw new Error('shiftDir must be a directory');
  const unknown = [];
  const disagreements = [];
  const cycles = readShiftCycles(root, unknown);
  const byRunId = new Map();
  for (const cycle of cycles) {
    if (typeof cycle.runId !== 'string' || cycle.runId.length === 0) continue;
    if (!byRunId.has(cycle.runId)) byRunId.set(cycle.runId, []);
    byRunId.get(cycle.runId).push(cycle);
  }
  const rows = [];
  const refused = [];
  let runtimePath;
  try {
    runtimePath = safePath(root, root, 'runtime', 'directory');
  } catch (error) {
    unknown.push(`runtime directory: ${error instanceof Error ? error.message : 'unreadable data'}`);
  }
  if (runtimePath) {
    const runtimeEntries = readEntries(runtimePath, 'runtime directory entries', unknown) ?? [];
    for (const runtimeEntry of runtimeEntries) {
      if (!/^\d{2}$/.test(runtimeEntry.name)) continue;
      if (!runtimeEntry.isDirectory() || runtimeEntry.isSymbolicLink()) {
        unknown.push(`runtime/${runtimeEntry.name} is not a confined directory`);
        continue;
      }
      const runtimeName = runtimeEntry.name;
      let runsPath;
      try {
        runsPath = safePath(root, resolve(runtimePath, runtimeName), 'runs', 'directory');
      } catch (error) {
        unknown.push(`runtime/${runtimeName}/runs: ${error instanceof Error ? error.message : 'unreadable data'}`);
        continue;
      }
      const runEntries = readEntries(runsPath, `runtime/${runtimeName}/runs entries`, unknown) ?? [];
      for (const runEntry of runEntries) {
        if (!runEntry.isDirectory() || runEntry.isSymbolicLink()) {
          unknown.push(`runtime/${runtimeName}/runs/${runEntry.name} is not a confined directory`);
          continue;
        }
        const runId = runEntry.name;
        const runDir = safePath(root, runsPath, runId, 'directory');
        const shiftRows = byRunId.get(runId) ?? [];
        const blocked = shiftRows.some((cycle) => cycle.status === 'blocked');
        const row = auditRun(root, runtimeName, runId, runDir, blocked);
        rows.push(row);
        if (row.refused) refused.push({ runId, error: row.refusedBackupError });
        if (shiftRows.length !== 1) {
          disagreements.push(`${runId}: expected exactly one shift.ndjson entry, found ${shiftRows.length}`);
        } else {
          const duplicateEffectsInShift = shiftRows[0].duplicateEffects ?? null;
          row.duplicateEffectsInShift = duplicateEffectsInShift;
          if (row.duplicates === null) {
            disagreements.push(`${runId}: cannot compare duplicate count because audited data is unknown`);
          } else if (duplicateEffectsInShift !== row.duplicates) {
            disagreements.push(`${runId}: shift duplicateEffects=${String(duplicateEffectsInShift)} but audited duplicates=${row.duplicates}`);
          }
        }
      }
    }
  }
  if (rows.length === 0) unknown.push('No runtime run data was available');
  for (const runId of byRunId.keys()) {
    if (!rows.some((row) => row.runId === runId)) disagreements.push(`${runId}: shift entry has no runtime run directory`);
  }
  for (const row of rows) unknown.push(...row.unknown);
  return {
    shiftDir: root,
    runs: rows,
    totals: {
      ordersAdded: sumKnown(rows, 'ordersAdded'),
      idempotencyRowsAdded: sumKnown(rows, 'idempotencyRowsAdded'),
      committedRestoreSnapshots: sumKnown(rows, 'committedRestoreSnapshots'),
      committedOrderFlows: sumKnown(rows, 'committedOrderFlows'),
      duplicates: sumKnown(rows, 'duplicates'),
      dispositions: {
        restore_snapshot: sumDispositions(rows, 'restore_snapshot'),
        order_flow: sumDispositions(rows, 'order_flow'),
      },
    },
    disagreements,
    unknown,
    refused,
  };
}

function outputPath(root, file) {
  const target = resolve(root, file);
  if (!inside(root, target)) throw new Error('--out must be inside shiftDir');
  let current = root;
  for (const part of relative(root, dirname(target)).split(sep).filter(Boolean)) {
    current = resolve(current, part);
    if (!existsSync(current) || lstatSync(current).isSymbolicLink() || !lstatSync(current).isDirectory()) {
      throw new Error('--out parent must be an existing confined directory');
    }
  }
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error('--out cannot be a symbolic link');
  return target;
}

function main(args) {
  if ((args.length !== 1 && args.length !== 3) || (args.length === 3 && args[1] !== '--out')) {
    throw new Error('Usage: node scripts/audit-shift.mjs <shiftDir> [--out file]');
  }
  const report = auditShift(args[0]);
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (args.length === 3) writeFileSync(outputPath(report.shiftDir, args[2]), text, { mode: 0o600 });
  else process.stdout.write(text);
  if (report.disagreements.length > 0 || report.unknown.length > 0 || report.runs.some((row) => row.duplicates === null || row.duplicates > 0)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Unable to audit shift');
    process.exitCode = 1;
  }
}
