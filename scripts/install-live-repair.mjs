// Prepares the free public server to run S1 for real: a pinned Tirion and a warm SonarQube scanner.
// It does nothing on a developer's machine, and never blocks the deploy: without it S1 stays recorded.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

// Archive digest from Tirion's official release; its SonarSource signature was checked before pinning.
export const TIRION = {
  version: '0.6.0.998',
  url: 'https://github.com/tirioncode/tirion/releases/download/v0.6.0.998/tirion-x86_64-unknown-linux-musl.tar.gz',
  sha256: '969034cf976495e94c11c7002a63bd29dd73b06be72c6cf5c3603996d15c5943',
};

export function skipReason(env, platform = process.platform, arch = process.arch) {
  if (env.RENDER !== 'true') return 'not the hosted server';
  if (!env.SONAR_TOKEN) return 'SONAR_TOKEN is not set';
  if (platform !== 'linux' || arch !== 'x64') return 'only linux x64 is pinned';
  return undefined;
}
export async function sha256File(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}
export async function installTirion(home, release = TIRION, request = globalThis.fetch) {
  const bin = join(home, 'bin');
  await mkdir(bin, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(home, 'install-'));
  try {
    const archive = join(work, 'tirion.tar.gz');
    const response = await request(release.url);
    if (!response.ok || !response.body) throw new Error(`Tirion download returned HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive, { mode: 0o600 }));
    const actual = await sha256File(archive);
    if (actual !== release.sha256) throw new Error(`Tirion archive digest is ${actual}, not the pinned one`);
    const unpacked = spawnSync('/usr/bin/tar', ['-xzf', archive, '-C', work, 'tirion'], { stdio: 'ignore' });
    if (unpacked.status !== 0) throw new Error('Tirion archive could not be unpacked');
    await chmod(join(work, 'tirion'), 0o700);
    await rename(join(work, 'tirion'), join(bin, 'tirion'));
    return join(bin, 'tirion');
  } finally { await rm(work, { recursive: true, force: true }); }
}
/** One real scan of the corrected reference recipe downloads the scanner's Java runtime and plugins. */
async function warmScanner(home, root) {
  const { createSonarQuality } = await import('../src/quality/sonar.ts');
  const runDir = join(home, 'runs', 'scanner-warm-up');
  await mkdir(join(runDir, 'artifacts'), { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(runDir, 'artifacts', 'candidate.diff'), 'scanner warm-up\n');
    const port = createSonarQuality({ token: process.env.SONAR_TOKEN, projectKey: process.env.SONAR_PROJECT_KEY ?? 'ometere123_rehearse',
      organization: process.env.SONAR_ORGANIZATION ?? 'ometere123', scannerScript: join(root, 'node_modules/@sonar/scan/bin/sonar-scanner.js') });
    const result = await port.quality('-- Scanner warm-up; not a repair candidate.\nSELECT 1;\n', { runDir });
    return result.reason ? `${result.state}: ${result.reason}` : result.state;
  } finally { await rm(runDir, { recursive: true, force: true }); }
}
async function main() {
  const reason = skipReason(process.env);
  if (reason) { console.error(`Live repair setup skipped: ${reason}.`); return; }
  const root = resolve(join(fileURLToPath(import.meta.url), '..', '..'));
  const home = join(root, '.rehearse');
  try {
    await installTirion(home);
    console.log(`Tirion ${TIRION.version} installed and verified.`);
    console.log(`SonarQube scanner warm-up: ${await warmScanner(home, root)}.`);
  } catch (error) {
    console.error(`Live repair setup failed, S1 stays recorded: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
