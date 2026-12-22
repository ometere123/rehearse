import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../domain/canonical.ts';
import { resolveInside } from '../sandbox/paths.ts';

export class BackupError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.name = 'BackupError'; this.code = code; }
}

let temporaryCounter = 0;
function fileDigest(path: string): string {
  return sha256(readFileSync(path));
}

export function validateBackup(backupPath: string, expectedDigest: string): { valid: true; digest: string } {
  if (!existsSync(backupPath)) throw new BackupError('missing', 'Backup file is missing');
  let actual: string;
  try { actual = fileDigest(backupPath); } catch (error) { throw new BackupError('unreadable', String(error)); }
  if (actual !== expectedDigest) throw new BackupError('digest_mismatch', 'Backup digest does not match');
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(backupPath, { readOnly: true });
    database.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  } catch (error) { throw new BackupError('invalid_database', `Backup database is invalid: ${String(error)}`); }
  finally { database?.close(); }
  return { valid: true, digest: actual };
}

export function restoreSnapshot(input: { backupPath: string; expectedDigest: string; targetDir: string }): { path: string; reused: boolean; digest: string } {
  validateBackup(input.backupPath, input.expectedDigest);
  mkdirSync(input.targetDir, { recursive: true });
  const targetPath = resolveInside(input.targetDir, 'restored.db');
  if (existsSync(targetPath)) {
    if (fileDigest(targetPath) !== input.expectedDigest) throw new BackupError('target_conflict', 'A different restored database already exists');
    return { path: targetPath, reused: true, digest: input.expectedDigest };
  }
  temporaryCounter += 1;
  const tempPath = resolveInside(input.targetDir, `.restore-${process.pid}-${temporaryCounter}.tmp`);
  try {
    copyFileSync(input.backupPath, tempPath);
    if (fileDigest(tempPath) !== input.expectedDigest) throw new BackupError('copy_mismatch', 'Copied backup digest differs');
    renameSync(tempPath, targetPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
  return { path: targetPath, reused: false, digest: input.expectedDigest };
}

export function inspectRestore(targetDir: string): { exists: boolean; path: string; digest?: string } {
  const path = resolveInside(targetDir, 'restored.db');
  if (!existsSync(path)) return { exists: false, path };
  return { exists: true, path, digest: fileDigest(path) };
}
