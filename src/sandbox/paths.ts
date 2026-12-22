import { lstatSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
}

function realPathWithMissing(candidate: string): string {
  let current = candidate;
  const suffix: string[] = [];
  for (;;) {
    try { return resolve(realpathSync(current), ...suffix.reverse()); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw new PathError('Unable to resolve path ancestor');
      const parent = dirname(current);
      if (parent === current) throw new PathError('Unable to resolve path ancestor');
      suffix.push(current.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      current = parent;
    }
  }
}

function isWithin(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(root + sep) || root === sep && candidate.startsWith(root);
}

export function confinePath(userPath: string, label: string): string {
  if (userPath.length === 0 || userPath.includes('\0')) throw new PathError(`${label} must be a non-empty path without NUL bytes`);
  const candidate = resolve(userPath);
  const configuredRoots = [process.cwd(), tmpdir(), ...(process.env.REHEARSE_ALLOWED_ROOT ? [process.env.REHEARSE_ALLOWED_ROOT] : [])]
    .map((root) => resolve(root));
  const canonicalRoots = configuredRoots.map((root) => realPathWithMissing(root));
  if (![...configuredRoots, ...canonicalRoots].some((root) => isWithin(candidate, root))) throw new PathError(`${label} is outside the allowed roots`);
  const canonicalCandidate = realPathWithMissing(candidate);
  if (!canonicalRoots.some((root) => isWithin(canonicalCandidate, root))) throw new PathError(`${label} resolves outside the allowed roots`);
  return canonicalCandidate;
}

export function resolveInside(root: string, ...parts: string[]): string {
  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(root);
  } catch {
    throw new PathError('Sandbox root must exist');
  }
  let candidate = canonicalRoot;
  for (const part of parts) {
    if (isAbsolute(part) || part.split(/[\\/]+/).includes('..')) throw new PathError('Path escapes sandbox');
    candidate = resolve(candidate, part);
    const rel = relative(canonicalRoot, candidate);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new PathError('Path escapes sandbox');
    let current = canonicalRoot;
    for (const segment of rel.split(sep).filter(Boolean)) {
      current = resolve(current, segment);
      try {
        if (lstatSync(current).isSymbolicLink()) throw new PathError('Symlinks are not allowed in sandbox paths');
      } catch (error) {
        if (error instanceof PathError) throw error;
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new PathError('Unable to inspect sandbox path');
        break;
      }
    }
  }
  return candidate;
}
