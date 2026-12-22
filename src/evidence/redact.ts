import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const TOKEN_PATTERNS = [
  /\b(?:sk[-_]|ghp_|gho_|sqp_)[A-Za-z0-9_-]{8,}\b/g,
  /\b(Bearer\s+|token\s+)[A-Fa-f0-9]{40}\b/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
];

export function redact(text: string): string {
  let result = text;
  for (const [name, value] of Object.entries(process.env)) {
    if (/(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(name) && value && value.length >= 4) {
      result = result.split(value).join('[REDACTED]');
    }
  }
  return TOKEN_PATTERNS.reduce((value, pattern) => value.replace(pattern, (_match, prefix: string | undefined) => `${prefix ?? ''}[REDACTED]`), result);
}

export function scanForSecrets(dir: string): string[] {
  const found: string[] = [];
  function visit(path: string): void {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      found.push(relative(dir, path));
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of readdirSync(path)) visit(join(path, entry));
      return;
    }
    if (!stat.isFile()) return;
    const contents = readFileSync(path, 'utf8');
    if (redact(contents) !== contents) found.push(relative(dir, path));
  }
  visit(dir);
  return found.sort();
}
