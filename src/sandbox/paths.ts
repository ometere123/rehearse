import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathError';
  }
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
