import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compareCodeUnits } from '../domain/canonical.ts';
import { confinePath } from '../sandbox/paths.ts';

const TOKEN_PATTERNS = [
  /\b(?:sk[-_]|ghp_|gho_|sqp_)[A-Za-z0-9_-]{8,}\b/g,
  /\b(Bearer\s+|token\s+)[A-Fa-f0-9]{40}\b/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
];

export function redactEnvironmentValues(text: string, environment: NodeJS.ProcessEnv = process.env): string {
  let result = text;
  for (const [name, value] of Object.entries(environment)) {
    const secretName = /_(?:KEY|TOKEN|SECRET|PASSWORD)$/i.test(name) && !/_PROJECT_KEY$/i.test(name);
    if (secretName && value && value.length >= 12) result = result.split(value).join('[REDACTED]');
  }
  return result;
}

export function redact(text: string): string {
  const environmentRedacted = redactEnvironmentValues(text);
  return TOKEN_PATTERNS.reduce((value, pattern) => value.replace(pattern, (_match, prefix: string | undefined) => `${prefix ?? ''}[REDACTED]`), environmentRedacted);
}

export function scanForSecrets(dir: string): string[] {
  dir = confinePath(dir, 'secret scan directory');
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
  return found.sort(compareCodeUnits);
}
