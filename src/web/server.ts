import { accessSync, appendFileSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { CSS as REDESIGNED_CSS, JS as REDESIGNED_JS, TIMELINE_JS as REDESIGNED_TIMELINE_JS, PREVIEW_JS as REDESIGNED_PREVIEW_JS } from './assets.ts';
import { json, htmlError } from './views/shared.ts';
import { timeline, operationLedger, heartbeat } from './views/run-extras.ts';
import { homeView, workspaceView, runsView, runView, type HomeFigures, type HomeStory, type RunDetail } from './views/pages.ts';
import { findBundleDirectories, readHistory } from './data.ts';
import { recordedSourceLabel, sourceLabel } from './source.ts';
import { shiftView } from './views/shift.ts';
import { evidenceView } from './views/evidence.ts';
import { reportView } from './views/report.ts';
import { judgeView, type JudgeBundle } from './views/judge.ts';
import { DOCS_CSS, DOCS_JS, docsView } from './views/docs.ts';
import { LIVE_JS } from './live-client.ts';
import { executePublicLiveRun, LIVE_SCENARIOS, publicLiveRunStatus, type LiveScenario } from './live.ts';
import { priceDiscrepancy } from '../report/discrepancy.ts';
import { liveRepairReady, REPAIR_UNAVAILABLE } from './live-repair.ts';
import { killShiftChildren } from '../shift/shift.ts';
import { DAILY_RUN_LIMIT, DAILY_SPEND_CAP_MICROS, LIFETIME_SPEND_CAP_MICROS, LIVE_RUN_CAP_MICROS, PublicQuota, QuotaRefusal, type QuotaStatus } from './quota.ts';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { generateFixture } from '../reference/fixtures.ts';
import { compareCodeUnits, digestJson } from '../domain/canonical.ts';
import { specHash as hashSpec } from '../domain/spec.ts';
import type { startRun } from '../runner/run.ts';
import { verifyBundle, type VerifyResult } from '../evidence/verify.ts';
import { redact, scanForSecrets } from '../evidence/redact.ts';
import { createRunReport, renderRunReport, type ReportDocument } from '../report/report.ts';
import type { EventRecord, OperationRecord, RunRecord } from '../journal/types.ts';
import type { CheckResult } from '../verify/oracle.ts';

const RUN_ID = /^[a-z0-9-]{6,64}$/;
const SCENARIOS = new Set(['S0', 'S1', 'S2', 'S3']);
const REFERENCE_CLOCK = '2025-02-01T12:00:00.000Z';
const BODY_LIMIT = 4096;
const TERMINAL = new Set(['passed', 'failed', 'blocked', 'unknown']);
const CSS = `:root{color-scheme:light dark;--bg:#f5f6f4;--panel:#fff;--ink:#17211d;--muted:#53645c;--line:#cbd5ce;--accent:#175b45;--focus:#9b4c00;font:16px/1.55 system-ui,sans-serif} @media(prefers-color-scheme:dark){:root{--bg:#111713;--panel:#1c2520;--ink:#edf4ef;--muted:#b0c0b6;--line:#435249;--accent:#82d4ad;--focus:#ffd08b}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);overflow-wrap:anywhere}a{color:var(--accent)}a:focus,button:focus,input:focus,select:focus{outline:3px solid var(--focus);outline-offset:2px}.skip{position:absolute;left:-10000px}.skip:focus{left:1rem;top:1rem;background:var(--panel);padding:.5rem;z-index:2}header,main,footer{max-width:72rem;margin:auto;padding:1rem}header{border-bottom:1px solid var(--line)}header nav{display:flex;gap:1rem;flex-wrap:wrap}main{min-height:70vh}.panel,article,details{background:var(--panel);border:1px solid var(--line);border-radius:.65rem;padding:1rem;margin:1rem 0}.source{font-weight:750;letter-spacing:.035em}.synthetic{font-size:.9rem;color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem}.status{display:inline-block;border:2px solid currentColor;border-radius:.45rem;padding:.05rem .45rem;font-weight:700}.timeline{list-style:none;padding:0}.timeline li{border-left:3px solid var(--line);margin:.7rem 0;padding:.25rem .8rem}.timeline li:before{content:attr(data-marker) ' ';font-weight:800}label{display:block;margin:.75rem 0 .2rem}input,select,button{font:inherit;padding:.55rem;border:1px solid var(--line);border-radius:.35rem;background:var(--panel);color:var(--ink)}button{cursor:pointer;background:var(--accent);color:var(--panel);font-weight:700}button:disabled{opacity:.6;cursor:not-allowed}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);padding:.8rem;border-radius:.35rem}table{border-collapse:collapse;width:100%}th,td{text-align:left;border:1px solid var(--line);padding:.4rem;overflow-wrap:anywhere}.error{border:2px solid #a22;padding:.5rem}.actions{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}@media(max-width:40rem){header,main,footer{padding:.7rem}details{padding:.7rem}table{font-size:.88rem}}`;
const JS = `document.addEventListener('DOMContentLoaded',()=>{const status=document.querySelector('[data-live-status]');const form=document.querySelector('[data-live-form]');if(form){const token=form.querySelector('[name=operatorToken]');const button=form.querySelector('button');const allowed=form.dataset.ready==='true';const update=()=>{button.disabled=!allowed||!token.value};token.addEventListener('input',update);update();form.addEventListener('submit',async event=>{event.preventDefault();button.disabled=true;try{const values=new FormData(form);const response=await fetch('/api/runs',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+values.get('operatorToken')},body:JSON.stringify({mode:'live',scenario:values.get('scenario'),seed:Number(values.get('seed')),rtoMs:Number(values.get('rtoMs')),rpoSeconds:Number(values.get('rpoSeconds'))})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');if(status)status.textContent='Run accepted; loading journal events…';await watch(data.runId)}catch(error){if(status)status.textContent=error.message}finally{update()}})}document.querySelectorAll('[data-action]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{const response=await fetch(button.dataset.endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(JSON.parse(button.dataset.payload||'{}'))});const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');if(button.dataset.action==='run'){if(status)status.textContent='Run accepted; loading journal events…';await watch(data.runId)}else if(status)status.textContent=JSON.stringify(data)}catch(error){if(status)status.textContent=error.message}finally{button.disabled=false}}));async function watch(id){while(true){const response=await fetch('/api/runs/'+encodeURIComponent(id));if(response.status===404){if(status)status.textContent='Run accepted; waiting for journal events…';await new Promise(resolve=>setTimeout(resolve,500));continue}if(!response.ok)throw new Error('Run status unavailable ('+response.status+')');const data=await response.json();if(data.error){if(status)status.textContent=data.error;return}const state=data.run.status;if(status)status.textContent='Run '+state+'; '+data.eventCount+' recorded events. Synthetic data.';if(['passed','failed','blocked','unknown'].includes(state))return;await new Promise(resolve=>setTimeout(resolve,1000))}}});`;
const TIMELINE_JS = `document.addEventListener('DOMContentLoaded',()=>{const list=document.querySelector('[data-run-events][data-run-id]');if(!list)return;const id=list.dataset.runId;let after=Number(list.dataset.after||0);const states={ 'run.created':['planned','□'],'run.resumed':['resumed','↻'],'run.finished':['terminal','■'],'run.failed':['failed','×'],'workflow.step.failed':['failed','×'],'workflow.step.retrying':['retry','↻'],'workflow.step.started':['active','●'],'workflow.step.finished':['checkpointed','⬡']};async function poll(){try{const response=await fetch('/api/runs/'+encodeURIComponent(id)+'/events?after='+after);if(!response.ok)return;const data=await response.json();for(const event of data.events){after=event.seq;const item=document.createElement('li');const active=states[event.kind];const verifying=event.kind==='workflow.step.started'&&event.data.nodeId==='verify';const result=verifying?['verifying','◇']:active||[event.kind,'◇'];item.dataset.state=result[0];item.dataset.marker=result[1];const label=document.createElement('strong');label.textContent=result[0];item.append(label,document.createTextNode(' · '+event.kind+' · '+(event.data.actor||event.data.nodeId||'workflow')+' · '+event.ts));list.append(item)}list.dataset.after=String(after)}catch{}}void poll();window.setInterval(()=>void poll(),1000)});`;
const PREVIEW_JS = `document.addEventListener('DOMContentLoaded',()=>{const form=document.querySelector('[data-live-form]');const preview=document.querySelector('[data-preview]');if(!form||!preview)return;let timer;async function update(){const values=new FormData(form);try{const response=await fetch('/api/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:values.get('scenario'),seed:Number(values.get('seed')),rtoMs:Number(values.get('rtoMs')),rpoSeconds:Number(values.get('rpoSeconds'))})});const data=await response.json();preview.textContent=response.ok?JSON.stringify(data,null,2):'Preview unavailable: '+data.error}catch{preview.textContent='Preview unavailable; server validation failed.'}}form.addEventListener('input',()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>void update(),250)});form.addEventListener('change',()=>void update())});`;

export interface WebOptions { port?: number; host?: string; home?: string; evidence?: string; env?: NodeJS.ProcessEnv; public?: boolean; localLiveTestMode?: boolean }
export interface WebServer { server: Server; url: string; port: number; close(): Promise<void> }
type Row = Record<string, string | number | null>;
interface Bundle { path: string; manifest: Record<string, unknown>; verify: VerifyResult; report?: ReportDocument }
interface RunFacts { run: RunRecord; runDir: string; events: EventRecord[]; operations: OperationRecord[]; checkpoints: unknown[]; report: ReportDocument; leaseExpiresAt?: string }
interface RunRequest { mode: 'local' | 'live'; scenario: string; seed: number; rtoMs: number; rpoSeconds: number }

function html(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); response.end(body);
}
function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); response.end(redact(JSON.stringify(value)));
}
function errorJson(response: ServerResponse, status: number, message: string): void { sendJson(response, status, { ok: false, error: message }); }
function validRunId(value: string): boolean { return RUN_ID.test(value); }
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function loadTrustedReceipts(): Map<string, string> {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '../../evidence/recorded/trusted-receipts.json');
  try {
    const value = asRecord(JSON.parse(readFileSync(path, 'utf8')) as unknown);
    if (!value) return new Map();
    const entries = Object.entries(value);
    if (entries.some(([runId, digest]) => !validRunId(runId) || typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest))) return new Map();
    return new Map(entries as Array<[string, string]>);
  } catch { return new Map(); }
}
function bearer(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization;
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined;
}
function matchesSecret(actual: string | undefined, expected: string): boolean {
  if (actual === undefined) return false;
  const left = Buffer.from(actual); const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
function readKeyParts(value: string): { secret: string; valid: boolean } {
  const split = value.lastIndexOf('@');
  if (split < 0) return { secret: value, valid: true };
  const secret = value.slice(0, split);
  const expires = Date.parse(value.slice(split + 1));
  return { secret, valid: secret.length > 0 && Number.isFinite(expires) && expires > Date.now() };
}
function readAuthorized(request: IncomingMessage, environment: NodeJS.ProcessEnv): boolean {
  const configured = environment.REHEARSE_READ_KEY;
  if (!configured) return true;
  const candidate = bearer(request);
  if (!candidate) return false;
  const expectedParts = readKeyParts(configured);
  const candidateParts = readKeyParts(candidate);
  return expectedParts.valid && candidateParts.valid && matchesSecret(candidateParts.secret, expectedParts.secret);
}
function sameOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  const site = request.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  if (typeof origin !== 'string') return site === 'same-origin';
  try {
    const parsed = new URL(origin);
    return parsed.host === request.headers.host && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
  } catch { return false; }
}
async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += data.byteLength;
    if (bytes > BODY_LIMIT) throw new RangeError('Request body exceeds 4 kB');
    chunks.push(data);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new SyntaxError('Request body must be valid JSON'); }
}
function database(path: string): DatabaseSync {
  const safePath = confinePath(path, 'journal database path');
  if (!existsSync(safePath)) throw new Error('journal unavailable');
  return new DatabaseSync(safePath, { readOnly: true });
}
function runFromRow(row: Row): RunRecord {
  return {
    runId: String(row.run_id), specHash: String(row.spec_hash), graphVersion: String(row.graph_version), mode: String(row.mode),
    scenarioId: String(row.scenario_id), timeBudgetMs: Number(row.time_budget_ms), revision: String(row.revision),
    status: String(row.status) as RunRecord['status'], verdict: row.verdict === null ? null : String(row.verdict),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at), endedAt: row.ended_at === null ? null : String(row.ended_at),
  };
}
function removeStaleWebInputs(home: string): void {
  const inputs = join(home, 'inputs');
  try {
    const rootStat = lstatSync(inputs);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return;
    for (const name of readdirSync(inputs)) {
      if (!name.startsWith('web-')) continue;
      const path = join(inputs, name);
      try {
        const stat = lstatSync(path);
        if (!stat.isSymbolicLink() && stat.isDirectory() && Date.now() - stat.mtimeMs > 3_600_000) {
          rmSync(path, { recursive: true, force: true });
        }
      } catch { continue; }
    }
  } catch { return; }
}
function sandboxRunCount(home: string): number | undefined {
  const root = join(home, 'runs');
  if (!existsSync(root)) return 0;
  try {
    const rootStat = lstatSync(root);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return undefined;
    let count = 0;
    let liveIds = new Set<string>();
    try {
      const db = database(join(home, 'journal.db'));
      try { liveIds = new Set((db.prepare("SELECT run_id FROM runs WHERE mode='live'").all() as { run_id: string }[]).map((row) => row.run_id)); }
      finally { db.close(); }
    } catch { /* A missing journal means no known live runs. */ }
    for (const name of readdirSync(root)) {
      if (liveIds.has(name)) continue;
      if (!validRunId(name)) continue;
      const path = join(root, name);
      try {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) return undefined;
        if (stat.isDirectory()) count += 1;
      } catch { return undefined; }
    }
    return count;
  } catch { return undefined; }
}
function liveRunDirectories(home: string): Map<string, string> {
  const map = new Map<string, string>();
  const root = confinePath(join(home, 'runs'), 'runs directory');
  try {
    for (const name of readdirSync(root)) {
      if (!validRunId(name)) continue;
      const path = join(root, name);
      try {
        if (lstatSync(path).isDirectory() && !lstatSync(path).isSymbolicLink()) map.set(name, confinePath(path, 'run directory'));
      } catch { continue; }
    }
  } catch { return map; }
  return map;
}
function getRunFacts(home: string, runId: string): RunFacts | undefined {
  const runDir = liveRunDirectories(home).get(runId);
  if (!runDir) return undefined;
  const specPath = join(runDir, 'spec.json');
  try {
    if (lstatSync(runDir).isSymbolicLink() || !lstatSync(runDir).isDirectory() || lstatSync(specPath).isSymbolicLink() || !lstatSync(specPath).isFile()) return undefined;
  } catch { return undefined; }
  const db = database(join(home, 'journal.db'));
  try {
    const row = db.prepare('SELECT run_id,spec_hash,graph_version,mode,scenario_id,time_budget_ms,revision,status,verdict,created_at,updated_at,ended_at FROM runs WHERE run_id=?').get(runId) as Row | undefined;
    if (!row) return undefined;
    const run = runFromRow(row);
    const events = (db.prepare('SELECT seq,run_id,ts,kind,data FROM events WHERE run_id=? ORDER BY seq').all(runId) as Row[]).map((item) => ({
      seq: Number(item.seq), runId, ts: String(item.ts), kind: String(item.kind), data: JSON.parse(String(item.data)) as object,
    }));
    const operations = (db.prepare('SELECT operation_id,run_id,logical_step_id,actor,tool,target,intent_digest,attempt,status,disposition,outputs,error,lease_epoch,created_at,updated_at FROM operations WHERE run_id=? ORDER BY created_at').all(runId) as Row[]).map((item) => ({
      operationId: String(item.operation_id), runId, logicalStepId: String(item.logical_step_id), actor: String(item.actor), tool: String(item.tool),
      target: String(item.target), intentDigest: String(item.intent_digest), attempt: Number(item.attempt), status: String(item.status) as OperationRecord['status'],
      disposition: String(item.disposition) as OperationRecord['disposition'], outputs: item.outputs === null ? null : JSON.parse(String(item.outputs)) as object,
      error: item.error === null ? null : String(item.error), leaseEpoch: Number(item.lease_epoch), createdAt: String(item.created_at), updatedAt: String(item.updated_at),
    }));
    const checkpoints = (db.prepare('SELECT checkpoint_id,seq,graph_version,hash,data,created_at FROM checkpoints WHERE run_id=? ORDER BY seq').all(runId) as Row[]).map((item) => ({
      ...item, seq: Number(item.seq), data: JSON.parse(String(item.data)) as unknown,
    }));
    const spendRow = db.prepare('SELECT COALESCE(SUM(cost_usd_micros),0) AS total FROM spend WHERE run_id=?').get(runId) as Row | undefined;
    const spendUsdMicros = Number(spendRow?.total ?? 0);
    const lease = db.prepare('SELECT expires_at FROM leases WHERE run_id=?').get(runId) as Row | undefined;
    const leaseExpiresAt = typeof lease?.expires_at === 'string' ? lease.expires_at : undefined;
    const spec = JSON.parse(readFileSync(specPath, 'utf8')) as Parameters<typeof createRunReport>[0]['spec'];
    const verifyEvent = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'verify');
    const verifyResult = (verifyEvent?.data as { result?: { content?: { checks?: unknown } } } | undefined)?.result?.content;
    const checks = Array.isArray(verifyResult?.checks) ? verifyResult.checks as CheckResult[] : [];
    const qualityEvent = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'quality');
    const qualityValue = (qualityEvent?.data as { result?: { content?: unknown } } | undefined)?.result?.content;
    const quality = asRecord(qualityValue) ?? { state: 'unknown' };
    const candidatePath = join(runDir, 'artifacts', 'candidate.sql');
    let candidate: string | undefined;
    try { if (!lstatSync(candidatePath).isSymbolicLink()) candidate = readFileSync(candidatePath, 'utf8'); } catch { /* Candidate artifact is optional. */ }
    const generatedReport = createRunReport({ run, spec, events, operations, checks, quality,
      ...(candidate !== undefined ? { candidate } : {}), discrepancy: priceDiscrepancy(runDir), spendUsdMicros });
    const report = !TERMINAL.has(run.status) && !run.verdict
      ? { ...generatedReport, verdict: 'pending', headline: `${run.status.toUpperCase()} — pending` }
      : generatedReport;
    return { run, runDir, events, operations, checkpoints, report, ...(leaseExpiresAt ? { leaseExpiresAt } : {}) };
  } finally { db.close(); }
}
function parseJsonFile(path: string): Record<string, unknown> | undefined {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) return undefined;
    return asRecord(JSON.parse(readFileSync(path, 'utf8')) as unknown);
  } catch { return undefined; }
}
function safeRunFacts(home: string, runId: string): RunFacts | undefined {
  try { return getRunFacts(home, runId); } catch { return undefined; }
}
const bundleCache = new Map<string, { fingerprint: string; bundle: Bundle }>();
function bundleFingerprint(root: string): string | undefined {
  const entries: Array<[string, number, number]> = [];
  const inspect = (path: string): boolean => {
    try {
      const stat = lstatSync(path);
      entries.push([relative(root, path) || '.', stat.size, stat.mtimeMs]);
      if (!stat.isSymbolicLink() && stat.isDirectory()) {
        for (const name of readdirSync(path).sort(compareCodeUnits)) if (!inspect(join(path, name))) return false;
      }
      return true;
    } catch { return false; }
  };
  if (!inspect(root)) return undefined;
  return JSON.stringify(entries);
}
function findBundles(root: string): Bundle[] {
  return findBundleDirectories(root).map((path) => {
    const fingerprint = bundleFingerprint(path);
    const cached = bundleCache.get(path);
    if (fingerprint !== undefined && cached?.fingerprint === fingerprint) return cached.bundle;
    const manifest = parseJsonFile(join(path, 'manifest.json')) ?? {};
    const report = parseJsonFile(join(path, 'report.json')) as unknown as ReportDocument | undefined;
    const bundle = { path, manifest, verify: verifyBundle(path), ...(report ? { report } : {}) };
    const latestFingerprint = bundleFingerprint(path);
    if (fingerprint !== undefined && latestFingerprint === fingerprint) bundleCache.set(path, { fingerprint, bundle });
    else bundleCache.delete(path);
    return bundle;
  });
}
function findAllBundles(roots: string[]): Bundle[] {
  const seen = new Set<string>();
  return roots.flatMap(findBundles).filter((bundle) => {
    const id = String(bundle.manifest.runId ?? '');
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
function findBundle(roots: string[], runId: string): Bundle | undefined {
  return findAllBundles(roots).find((bundle) => bundle.manifest.runId === runId);
}
function findShiftDirectory(roots: string[], id?: string): { id: string; path: string } | undefined {
  for (const root of roots) {
    let names: string[];
    try { names = readdirSync(root).sort((a, b) => a.localeCompare(b)); } catch { continue; }
    for (const name of names) {
      if (id && name !== id) continue;
      const path = join(root, name);
      try {
        if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) continue;
        if (lstatSync(join(path, 'shift-summary.json')).isSymbolicLink() || !lstatSync(join(path, 'shift-summary.json')).isFile()) continue;
        if (lstatSync(join(path, 'shift.ndjson')).isSymbolicLink() || !lstatSync(join(path, 'shift.ndjson')).isFile()) continue;
        return { id: name, path };
      } catch { continue; }
    }
  }
  return undefined;
}
function getReport(home: string, evidence: string[], runId: string): ReportDocument | undefined {
  const facts = safeRunFacts(home, runId);
  if (facts) return facts.report;
  return findBundle(evidence, runId)?.report;
}
function homeWritable(home: string): boolean {
  let ancestor = home;
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) return false;
    ancestor = parent;
  }
  try {
    accessSync(ancestor, constants.W_OK | constants.X_OK);
    return statSync(ancestor).isDirectory();
  } catch { return false; }
}
function readCapability(home: string, environment: NodeJS.ProcessEnv): { writable: boolean; openAi: boolean; tirion: boolean; operatorConfigured: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const writable = homeWritable(home);
  if (!writable) reasons.push('Configured home is unavailable or not writable.');
  else if (!existsSync(home)) reasons.push('Configured home does not exist yet; it can be created.');
  const openAi = Boolean(environment.OPENAI_API_KEY);
  if (!openAi) reasons.push('OPENAI_API_KEY is unavailable.');
  const pathCandidates = (environment.PATH ?? '').split(':').filter(Boolean).map((directory) => join(directory, 'tirion'));
  const candidates = [environment.TIRION_BIN, '/usr/local/bin/tirion', '/usr/bin/tirion', ...pathCandidates].filter((path): path is string => Boolean(path));
  let tirion = false;
  for (const candidate of candidates) {
    try { accessSync(resolve(candidate), constants.X_OK); tirion = true; break; } catch { continue; }
  }
  if (!tirion) reasons.push('tirion executable is unavailable.');
  const operatorConfigured = Boolean(environment.REHEARSE_OPERATOR_TOKEN);
  if (!operatorConfigured) reasons.push('REHEARSE_OPERATOR_TOKEN is not configured.');
  return { writable, openAi, tirion, operatorConfigured, reasons };
}
function readBundleText(bundle: Bundle, name: string): string | undefined {
  const path = artifactPath(bundle, name);
  if (!path) return undefined;
  try { return readFileSync(path, 'utf8'); } catch { return undefined; }
}
function readBundleJson(bundle: Bundle, name: string): Record<string, unknown> | undefined {
  try { return asRecord(JSON.parse(readBundleText(bundle, name) ?? '') as unknown); } catch { return undefined; }
}
function homeStory(bundle: Bundle): HomeStory | undefined {
  if (!bundle.verify.ok || !bundle.report) return undefined;
  const report = bundle.report;
  const run = bundleRun(bundle);
  const quality = readBundleJson(bundle, 'quality.json');
  const qualityResult = asRecord(quality?.result) ?? {};
  const replay = asRecord(quality?.replay) ?? {};
  const replayChecks = Array.isArray(replay.checks) ? replay.checks.map(asRecord).filter((check): check is Record<string, unknown> => check !== undefined) : [];
  const passedReplay = replayChecks.filter((check) => check.outcome === 'pass').length;
  const healthCheck = report.checks.find((check) => check.checkId === 'http_health');
  const patch = readBundleText(bundle, 'patches/candidate.diff') ?? '';
  const allRemovedLines = patch.split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).map((line) => line.slice(1));
  const allAddedLines = patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1));
  const ordersIndex = allRemovedLines.findIndex((line) => /orders/i.test(line));
  const selectedIndex = ordersIndex >= 0 ? ordersIndex : 0;
  const removedLines = allRemovedLines.length ? [allRemovedLines[selectedIndex]!] : [];
  const addedLines = allAddedLines.length ? [allAddedLines[Math.min(selectedIndex, allAddedLines.length - 1)]!] : [];
  const changedLinesMore = Math.max(0, allRemovedLines.length + allAddedLines.length - removedLines.length - addedLines.length);
  const actions = Array.isArray(report.actions) ? report.actions.map(String) : [];
  const approvalNeeded = String(report.candidateState ?? '').includes('not promoted') || actions.some((action) => action.toLowerCase().includes('human approval'));
  const runStatus = String(run.status ?? 'unknown');
  let restore = 'Restore result unavailable';
  if (report.restored) {
    restore = runStatus === 'passed'
      ? `Restore exited cleanly · ${String(report.restored)}`
      : `Restore recorded · ${String(report.restored)}`;
  }
  const sonarState = String(qualityResult.state ?? qualityResult.gateStatus ?? report.sonar?.result ?? 'unknown');
  return { runId: String(bundle.manifest.runId), restore, runStatus,
    health: healthCheck ? String(healthCheck.observed) : 'unknown',
    failingChecks: report.checks.filter((check) => check.outcome === 'fail').map((check) => check.checkId),
    removedLines, addedLines, changedLinesMore, replay: replayChecks.length ? `${passedReplay}/${replayChecks.length} checks passed` : 'unknown', sonar: sonarState,
    approval: approvalNeeded ? 'Candidate waits for human approval; it is not promoted.' : String(report.candidateState ?? 'Approval state unknown') };
}
function shiftFigures(directory: { id: string; path: string } | undefined): Pick<HomeFigures, 'shiftCycles' | 'duplicateEffects'> {
  if (!directory) return { shiftCycles: 'unknown', duplicateEffects: '—' };
  const summary = parseJsonFile(join(directory.path, 'shift-summary.json')) ?? {};
  const audit = parseJsonFile(join(directory.path, 'audit.json'));
  const totals = asRecord(audit?.totals) ?? audit ?? {};
  let shiftCycles: number | 'unknown' = 'unknown';
  if (typeof totals.cycles === 'number' && Number.isFinite(totals.cycles)) shiftCycles = totals.cycles;
  else if (!audit && typeof summary.cycles === 'number' && Number.isFinite(summary.cycles)) shiftCycles = summary.cycles;
  else {
    try {
      const path = join(directory.path, 'shift.ndjson');
      const stat = lstatSync(path);
      if (!stat.isSymbolicLink() && stat.isFile()) shiftCycles = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).length;
    } catch { /* No cycle count is reported when the recorded log is unavailable. */ }
  }
  const effectsValue = totals.duplicates;
  return { shiftCycles, duplicateEffects: typeof effectsValue === 'number' && Number.isFinite(effectsValue) ? effectsValue : '—' };
}
function homePage(_home: string, evidence: string[]): string {
  const bundles = findAllBundles(evidence);
  const storyBundle = bundles.filter((bundle) => bundle.verify.ok && bundle.report &&
    String(bundleSpec(bundle).scenarioId ?? bundleRun(bundle).scenarioId ?? '') === 'S1')
    .sort((a, b) => String(bundleRun(b).createdAt ?? '').localeCompare(String(bundleRun(a).createdAt ?? '')) ||
      String(a.manifest.runId).localeCompare(String(b.manifest.runId)))[0];
  const shift = findShiftDirectory(evidence);
  const shiftHref = shift ? `/reports/shift/${encodeURIComponent(shift.id)}` : undefined;
  return homeView(storyBundle ? homeStory(storyBundle) : undefined,
    { ...shiftFigures(shift), verifiedBundles: bundles.filter((bundle) => bundle.verify.ok).length }, shiftHref);
}
function budgetStatus(home: string, environment: NodeJS.ProcessEnv): string {
  const raw = environment.REHEARSE_BUDGET_USD;
  const configured = raw === undefined ? 0.5 : Number(raw);
  if (!Number.isFinite(configured) || configured < 0) return 'Journal budget cap is invalid; spend/cap is unknown.';
  try {
    const db = database(join(home, 'journal.db'));
    try {
      const row = db.prepare('SELECT COALESCE(SUM(cost_usd_micros),0) AS total FROM spend').get() as Row | undefined;
      const spent = Number(row?.total ?? 0) / 1_000_000;
      return `Journal spend: $${spent.toFixed(4)} spent of $${configured.toFixed(4)} cap.`;
    } finally { db.close(); }
  } catch { return `Journal spend unavailable; configured cap is $${configured.toFixed(4)}.`; }
}
function workspacePage(home: string, environment: NodeJS.ProcessEnv, publicMode: boolean): string {
  const capability = readCapability(home, environment);
  let preview: string;
  try { preview = json(previewData({ mode: 'local', scenario: 'S0', seed: 1, rtoMs: 60000, rpoSeconds: 600 })); }
  catch { preview = 'Fixture preview unavailable; no preview is claimed.'; }
  return workspaceView(capability.writable && capability.openAi && capability.tirion && capability.operatorConfigured, capability.reasons, preview, budgetStatus(home, environment), publicMode);
}
function bundleRun(bundle: Bundle): Record<string, unknown> {
  return asRecord(parseJsonFile(join(bundle.path, 'run.json'))?.run) ?? {};
}
function bundleSpec(bundle: Bundle): Record<string, unknown> {
  return asRecord(parseJsonFile(join(bundle.path, 'spec.json'))?.spec) ?? {};
}
function runsPage(home: string, evidence: string[], url: URL): string {
  const bundles = findAllBundles(evidence);
  const records = readHistory(home, bundles.map((bundle) => ({ id: String(bundle.manifest.runId ?? ''), status: bundle.verify.ok ? String(bundle.verify.verdict ?? 'passed') : 'failed', scenario: String(bundleSpec(bundle).scenarioId ?? bundleRun(bundle).scenarioId ?? 'unknown'), updated: String(bundleRun(bundle).createdAt ?? ''), mode: bundleRun(bundle).mode })));
  const journalRuns = safeRunList(home);
  const knownIds = new Set(records.map((record) => record.id));
  for (const record of records) {
    const run = journalRuns.find((item) => item.runId === record.id);
    if (run) record.status = run.verdict ?? (TERMINAL.has(run.status) ? run.status : 'pending');
  }
  for (const run of journalRuns) {
    if (knownIds.has(run.runId)) continue;
    records.push({ id: run.runId, status: run.verdict ?? (TERMINAL.has(run.status) ? run.status : 'pending'), scenario: run.scenarioId, source: sourceLabel(run.mode), updated: run.updatedAt });
  }
  records.sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
  const params = url.searchParams;
  const search = (params.get('search') ?? '').slice(0, 128);
  const status = params.get('status') ?? '';
  const scenario = params.get('scenario') ?? '';
  const source = params.get('source') ?? '';
  const parsedPage = Number(params.get('page') ?? 1);
  const pageNumber = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? Math.min(parsedPage, 100000) : 1;
  const filtered = records.filter((record) => (!status || record.status.toLowerCase() === status.toLowerCase()) && (!scenario || record.scenario === scenario) && (!source || record.source === source) && record.id.toLowerCase().includes(search.toLowerCase()));
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / 25));
  const currentPage = Math.min(pageNumber, pages);
  const rows = filtered.slice((currentPage - 1) * 25, currentPage * 25).map((record) => ({ ...record, updated: record.updated || 'unknown' }));
  const shift = findShiftDirectory(evidence);
  return runsView({ status, scenario, source, search, page: currentPage, pages, rows, total,
    ...(shift ? { shiftHref: `/reports/shift/${encodeURIComponent(shift.id)}` } : {}) });
}
function safeRunList(home: string): RunRecord[] {
  try {
    const db = database(join(home, 'journal.db'));
    try {
      return (db.prepare('SELECT run_id,spec_hash,graph_version,mode,scenario_id,time_budget_ms,revision,status,verdict,created_at,updated_at,ended_at FROM runs ORDER BY created_at DESC').all() as Row[]).map(runFromRow);
    } finally { db.close(); }
  } catch { return []; }
}
function statusForRun(status: string): string {
  return TERMINAL.has(status) ? status : 'running';
}
function liveUnavailableReason(storeReady: boolean, switchedOn: boolean, capReason: string | undefined, busy: boolean, missingSwitchPeriod: boolean, empty: string | null): string | null {
  if (!storeReady) return 'Live quota store is unavailable.';
  if (!switchedOn) return missingSwitchPeriod ? 'Live runs are not switched on yet' : 'Live runs are not switched on yet.';
  if (capReason) return capReason;
  if (busy) return 'A live run is already in progress. Try again in a minute.';
  return empty;
}
function candidateHeadline(scenario: string, report: ReportDocument | undefined, qualityFile: Record<string, unknown> | undefined, events: EventRecord[]): string | undefined {
  if (scenario !== 'S1' || !report?.candidateState.includes('candidate')) return undefined;
  const qualityEvent = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'quality');
  const replayEvent = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'replay');
  const qualityEventContent = asRecord((asRecord((qualityEvent?.data as { result?: unknown } | undefined)?.result))?.content);
  const replayEventContent = asRecord((asRecord((replayEvent?.data as { result?: unknown } | undefined)?.result))?.content);
  const quality = asRecord(qualityFile?.result) ?? qualityEventContent ?? {};
  const replay = asRecord(qualityFile?.replay) ?? replayEventContent ?? {};
  const replayChecks = Array.isArray(replay.checks) ? replay.checks.map(asRecord).filter((check): check is Record<string, unknown> => check !== undefined) : [];
  const passed = replayChecks.filter((check) => check.outcome === 'pass').length;
  const failedChecks = report.checks.filter((check) => check.outcome === 'fail').map((check) => check.checkId);
  const original = failedChecks.length ? `The original recipe failed ${failedChecks.join(', ')}.` : 'The original recipe failed its business checks.';
  const qualityState = String(quality.state ?? report.sonar.result ?? 'unknown');
  const gate = qualityState === 'passed' ? 'the SonarQube gate' : `SonarQube gate (${qualityState})`;
  return `${original} Tirion candidate passed ${passed}/${replayChecks.length} replay checks and ${gate}, pending human approval.`;
}
function runPage(home: string, evidence: string[], runId: string): string | undefined {
  const facts = safeRunFacts(home, runId);
  const bundle = facts ? undefined : findBundle(evidence, runId);
  if (!facts && !bundle) return undefined;
  const events = facts?.events ?? readBundleEvents(bundle!);
  const report = facts?.report ?? bundle?.report;
  const qualityFile = bundle ? parseJsonFile(join(bundle.path, 'quality.json')) : undefined;
  const checkpointSequences = new Map<string, string>();
  const checkpointFile = bundle ? parseJsonFile(join(bundle.path, 'checkpoints.json')) : undefined;
  const checkpointRows = Array.isArray(checkpointFile?.checkpoints) ? checkpointFile.checkpoints : facts?.checkpoints ?? [];
  for (const checkpointValue of checkpointRows) {
    const checkpoint = asRecord(checkpointValue);
    const data = asRecord(checkpoint?.data);
    const seq = checkpoint?.seq ?? data?.seq;
    const completed = data?.completedNodeIds;
    if (seq === undefined || !Array.isArray(completed)) continue;
    for (const nodeId of completed) if (typeof nodeId === 'string' && !checkpointSequences.has(nodeId)) checkpointSequences.set(nodeId, String(seq));
  }
  for (const event of events) {
    const data = asRecord(event.data) ?? {};
    const nodeId = typeof data.nodeId === 'string' ? data.nodeId : undefined;
    const seq = data.checkpointSeq ?? (event.kind === 'workflow.checkpointed' ? data.seq : undefined);
    if (nodeId && seq !== undefined) checkpointSequences.set(nodeId, String(seq));
  }
  const started = new Map<string, number>();
  const nodes: RunDetail['nodes'] = [];
  const seen = new Set<string>();
  for (const event of events) {
    const data = asRecord(event.data) ?? {};
    const nodeId = typeof data.nodeId === 'string' ? data.nodeId : undefined;
    if (!nodeId) continue;
    if (event.kind === 'node.started' || event.kind === 'workflow.step.started') started.set(nodeId, Date.parse(event.ts));
    if (event.kind !== 'node.result' && event.kind !== 'workflow.step.finished' && event.kind !== 'workflow.step.failed' && event.kind !== 'workflow.step.skipped' && event.kind !== 'workflow.checkpointed') continue;
    const result = asRecord(data.result);
    const status = event.kind === 'workflow.step.skipped' ? 'skipped' : String(data.status ?? result?.status ?? (event.kind.endsWith('failed') ? 'failed' : 'completed'));
    const checkpoint = checkpointSequences.get(nodeId);
    if (!seen.has(nodeId)) {
      seen.add(nodeId);
      const resultContent = asRecord(result?.content);
      const actor = data.actor ?? data.tool ?? result?.tool ?? result?.name ?? resultContent?.tool ?? resultContent?.name ?? 'workflow';
      nodes.push({ name: nodeId.replace(/[._-]+/g, ' '), actor: String(actor), status, attempts: String(data.attempt ?? 1), duration: started.has(nodeId) ? `${Math.max(0, Date.parse(event.ts) - started.get(nodeId)!)} ms` : 'unknown', checkpoint: checkpoint !== undefined ? String(checkpoint) : 'not recorded' });
    }
  }
  const ops = facts?.operations ?? (bundle ? readBundleOperations(bundle) : []);
  const operations = operationLedger(ops);
  const stale = heartbeat(Boolean(facts && !TERMINAL.has(facts.run.status)), facts?.leaseExpiresAt);
  const scenario = facts?.run.scenarioId ?? String(bundleSpec(bundle!).scenarioId ?? bundleRun(bundle!).scenarioId ?? 'unknown');
  const detail: RunDetail = { id: runId, source: facts ? sourceLabel(facts.run.mode) : recordedSourceLabel(bundleRun(bundle!).mode), status: facts ? statusForRun(facts.run.status) : bundle!.verify.ok ? statusForRun(String(bundleRun(bundle!).status ?? 'unknown')) : 'failed', verdict: facts ? facts.run.verdict ?? 'pending' : bundle!.verify.ok ? bundle!.verify.verdict : 'evidence verification failed', scenario, created: facts?.run.createdAt ?? String(bundleRun(bundle!).createdAt ?? 'unknown'), revision: facts?.run.revision ?? String(bundleRun(bundle!).revision ?? bundle!.manifest.revision ?? 'unknown'), stale, checks: report?.checks ?? [], nodes, operations, events: timeline(events, facts ? runId : undefined), live: Boolean(facts && !TERMINAL.has(facts.run.status)), report,
    headline: facts && !facts.run.verdict ? 'Run in progress; verdict pending.' : candidateHeadline(scenario, report, qualityFile, events) }; 
  return runView(detail);
}
function readBundleEvents(bundle: Bundle): EventRecord[] {
  try {
    const path = join(bundle.path, 'timeline.ndjson');
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) return [];
    const text = readFileSync(path, 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as EventRecord);
  } catch { return []; }
}
function readBundleOperations(bundle: Bundle): OperationRecord[] {
  try {
    const path = join(bundle.path, 'effects.ndjson');
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) return [];
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as OperationRecord);
  } catch { return []; }
}
function evidencePage(home: string, evidence: string[], runId: string): string | undefined {
  const facts = safeRunFacts(home, runId);
  const bundle = facts ? undefined : findBundle(evidence, runId);
  if (!facts && !bundle) return undefined;
  const storedSpec = bundle ? parseJsonFile(join(bundle.path, 'spec.json')) : facts ? parseJsonFile(join(facts.runDir, 'spec.json')) : undefined;
  const spec = asRecord(storedSpec?.spec) ?? storedSpec;
  const downloads = Boolean(bundle?.verify.ok && scanForSecrets(bundle.path).length === 0);
  const patchPath = bundle && downloads ? artifactPath(bundle, 'patches/candidate.diff') : undefined;
  const events = facts?.events ?? (bundle ? readBundleEvents(bundle) : []);
  const qualityEvent = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'quality');
  const eventResult = asRecord((qualityEvent?.data as { result?: unknown } | undefined)?.result);
  const quality = bundle ? asRecord(parseJsonFile(join(bundle.path, 'quality.json'))?.result) : asRecord(eventResult?.content);
  const checkpoints = facts?.checkpoints ?? (bundle ? (parseJsonFile(join(bundle.path, 'checkpoints.json'))?.checkpoints as unknown[] | undefined) ?? [] : []);
  return evidenceView({ id: runId, source: facts ? sourceLabel(facts.run.mode) : recordedSourceLabel(bundleRun(bundle!).mode),
    manifest: bundle?.manifest, receipt: bundle ? parseJsonFile(join(bundle.path, 'receipt.json')) : undefined,
    verify: bundle?.verify, spec, revision: facts?.run.revision, specHash: facts?.run.specHash,
    graphVersion: facts?.run.graphVersion, report: facts?.report ?? bundle?.report, checkpoints, quality,
    patch: patchPath ? readFileSync(patchPath, 'utf8') : undefined, downloads });
}
/** Older recorded reports have no runtime; the bundle's own run record has both timestamps. */
function withRecordedRuntime(report: ReportDocument, run: Record<string, unknown>): ReportDocument {
  const runtimeMs = Date.parse(String(run.endedAt)) - Date.parse(String(run.createdAt));
  return report.runtimeMs === undefined && Number.isFinite(runtimeMs) ? { ...report, runtimeMs } : report;
}
function reportPage(home: string, evidence: string[], runId: string): string {
  const live = safeRunFacts(home, runId);
  if (live?.report) return reportView(live.report, sourceLabel(live.run.mode));
  const bundle = findBundle(evidence, runId);
  if (!bundle?.report) return htmlError(404, 'Report unavailable', 'Unknown run id or report unavailable.');
  const run = bundleRun(bundle);
  return reportView(withRecordedRuntime(bundle.report, run), recordedSourceLabel(run.mode));
}
function judgePage(evidence: string[], liveAvailable = false, reason = 'Live runs are not switched on yet.', publicMode = false): string {
  const names: Record<string, string> = { S0: 'Baseline restore', S1: 'Schema migration', S2: 'Invalid backup', S3: 'Interrupted recovery' };
  const demonstrations: Record<string, string> = {
    S0: 'baseline restore and business checks',
    S1: 'original recipe defect, replayed Tirion candidate and quality gate',
    S2: 'invalid backup refusal without unsafe side effects',
    S3: 'interruption recovery and operation-ledger reconciliation',
  };
  const bundles: JudgeBundle[] = findAllBundles(evidence).flatMap((bundle) => {
    const id = String(bundle.manifest.runId ?? '');
    const scenario = String(bundleSpec(bundle).scenarioId ?? bundleRun(bundle).scenarioId ?? 'unknown');
    return validRunId(id) ? [{ id, scenario, scenarioName: names[scenario] ?? 'Unknown scenario',
      verdict: bundle.verify.verdict ?? 'unknown', checks: bundle.report?.checks ?? [],
      demonstrates: demonstrations[scenario] ?? 'recorded synthetic reference evidence' }] : [];
  }).sort((a, b) => (a.scenario === 'S1' ? 0 : 1) - (b.scenario === 'S1' ? 0 : 1));
  const shift = findShiftDirectory(evidence);
  return judgeView(bundles, shift ? `/reports/shift/${encodeURIComponent(shift.id)}` : undefined, liveAvailable, reason, publicMode);
}
function validateRunRequest(value: unknown, liveOnly = false): RunRequest {
  const record = asRecord(value);
  if (!record) throw new TypeError('Body must be an object');
  const allowed = new Set(['mode', 'scenario', 'seed', 'rtoMs', 'rpoSeconds']);
  if (Object.keys(record).some((key) => !allowed.has(key))) throw new TypeError('Unsupported request field');
  const mode = record.mode ?? 'local';
  const scenario = record.scenario;
  const seed = record.seed ?? 1; const rtoMs = record.rtoMs ?? 60000; const rpoSeconds = record.rpoSeconds ?? 600;
  if (mode !== 'local' && mode !== 'live') throw new TypeError('mode must be local or live');
  if (liveOnly && mode !== 'local') throw new TypeError('Judge rehearsals must use local mode');
  if (typeof scenario !== 'string' || !SCENARIOS.has(scenario)) throw new TypeError('scenario must be S0, S1, S2 or S3');
  if (!Number.isSafeInteger(seed) || (seed as number) < -1_000_000 || (seed as number) > 1_000_000) throw new RangeError('seed must be an integer from -1000000 to 1000000');
  if (!Number.isSafeInteger(rtoMs) || (rtoMs as number) < 0 || (rtoMs as number) > 600000) throw new RangeError('rtoMs must be 0..600000');
  if (!Number.isSafeInteger(rpoSeconds) || (rpoSeconds as number) < 0 || (rpoSeconds as number) > 600) throw new RangeError('rpoSeconds must be 0..600');
  return { mode, scenario, seed: seed as number, rtoMs: rtoMs as number, rpoSeconds: rpoSeconds as number };
}
function setObjectives(spec: ReturnType<typeof generateFixture>['spec'], request: RunRequest): typeof spec {
  const objectives = { rtoLimitMs: request.rtoMs, rpoLimitSeconds: request.rpoSeconds };
  const updated = { ...spec, objectives, policyHash: '' };
  const policy = { allowedOperations: updated.allowedOperations, objectives, deadlineMs: updated.deadlineMs, maxAttempts: updated.maxAttempts };
  return { ...updated, policyHash: digestJson(policy) };
}
function previewData(request: RunRequest): Record<string, unknown> {
  const temp = mkdtempSync(join(tmpdir(), 'rehearse-preview-'));
  try {
    const fixture = generateFixture({ seed: request.seed, scenarioId: request.scenario as 'S0' | 'S1' | 'S2' | 'S3', dir: temp, referenceClock: REFERENCE_CLOCK });
    const spec = setObjectives(fixture.spec, request);
    return { scenarioId: request.scenario, seed: request.seed, specHash: hashSpec(spec), manifest: { scope: 'synthetic reference workload only', backupDigest: spec.backupDigest, objectives: spec.objectives } };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
async function interruptedRun(input: Parameters<typeof startRun>[0], home: string, runId: string): Promise<void> {
  let timedOut = false;
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
  const child = spawn(process.execPath, [fileURLToPath(new URL(`./sandbox-child.${extension}`, import.meta.url))], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', REHEARSE_FAULT: 'after-effect:restore_snapshot',
      ...(process.env.REHEARSE_ALLOWED_ROOT ? { REHEARSE_ALLOWED_ROOT: process.env.REHEARSE_ALLOWED_ROOT } : {}) },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const outcome = new Promise<NodeJS.Signals | null>((resolveChild, reject) => {
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 240_000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (_code, signal) => { clearTimeout(timer); resolveChild(signal); });
  });
  child.stdin.on('error', () => { /* A child that exits early closes its input. */ });
  child.stdin.end(JSON.stringify(input));
  const signal = await outcome;
  if (timedOut || signal !== 'SIGKILL' || !existsSync(join(home, 'runs', runId, 'fault-fired'))) {
    throw new Error('Interrupted rehearsal did not reach the fault hook');
  }
  const { resumeRun } = await import('../runner/run.ts');
  await resumeRun(runId, { dirs: { home }, mode: 'local' });
}

async function launch(request: RunRequest, home: string, runId: string, judgeRun: boolean): Promise<void> {
  const inputs = join(home, 'inputs');
  mkdirSync(inputs, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(inputs, 'web-'));
  try {
    const fixture = generateFixture({ seed: request.seed, scenarioId: request.scenario as 'S0' | 'S1' | 'S2' | 'S3', dir: temp, referenceClock: REFERENCE_CLOCK });
    const spec = setObjectives(fixture.spec, request);
    const input = { runId, spec, groundTruth: fixture.groundTruth, dirs: { home, backupPath: fixture.backupPath }, mode: request.mode };
    if (judgeRun && request.scenario === 'S3') await interruptedRun(input, home, runId);
    else await (await import('../runner/run.ts')).startRun(input);
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
function reportDownload(response: ServerResponse, report: ReportDocument, format: 'json' | 'md'): void {
  const rendered = renderRunReport(report);
  const content = redact(format === 'json' ? JSON.stringify(rendered.json, null, 2) : rendered.markdown);
  response.writeHead(200, { 'content-type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="report.${format}"` }); response.end(content);
}
function apiRun(response: ServerResponse, facts: RunFacts): void {
  const run = !TERMINAL.has(facts.run.status) && !facts.run.verdict
    ? { ...facts.run, status: statusForRun(facts.run.status), verdict: 'pending' }
    : facts.run;
  sendJson(response, 200, { run, eventCount: facts.events.length, operationCount: facts.operations.length, checkpointCount: facts.checkpoints.length });
}
function bundleReceipt(bundle: Bundle): Record<string, unknown> | undefined { return parseJsonFile(join(bundle.path, 'receipt.json')); }
function comparePublishedDigest(bundle: Bundle, expected: string): 'match' | 'mismatch' {
  const receipt = bundleReceipt(bundle);
  return receipt && digestJson(receipt) === expected ? 'match' : 'mismatch';
}
function artifactPath(bundle: Bundle, name: string): string | undefined {
  const list = Array.isArray(bundle.manifest.artifacts) ? bundle.manifest.artifacts : [];
  const paths = new Map<string, string>();
  for (const entry of list) {
    const artifact = asRecord(entry)?.path;
    if (typeof artifact !== 'string' || !artifact || artifact.includes('\\') || artifact.startsWith('/') || artifact.split('/').some((part) => !part || part === '.' || part === '..')) continue;
    const full = resolve(bundle.path, artifact);
    if (!full.startsWith(`${resolve(bundle.path)}/`)) continue;
    try { if (!lstatSync(full).isSymbolicLink() && lstatSync(full).isFile()) paths.set(artifact, full); } catch { continue; }
  }
  return paths.get(name);
}
function isReadRequest(request: IncomingMessage): boolean { return request.method === 'GET' || request.method === 'HEAD'; }
function quotaCapReason(usage: QuotaStatus): string | undefined {
  if (usage.runsToday >= DAILY_RUN_LIMIT) return 'The 25-run daily cap has been reached; it resets at 00:00 UTC.';
  if (Math.round(usage.spendTodayUsd * 1_000_000) + LIVE_RUN_CAP_MICROS > DAILY_SPEND_CAP_MICROS) return 'The $0.05 daily spend cap would be exceeded; it resets at 00:00 UTC.';
  if (Math.round(usage.lifetimeUsedUsd * 1_000_000) + LIVE_RUN_CAP_MICROS > LIFETIME_SPEND_CAP_MICROS) return 'The $0.25 lifetime spend cap would be exceeded; it does not reset.';
  return undefined;
}

export async function startWebServer(options: WebOptions = {}): Promise<WebServer> {
  const environment = options.env ?? process.env;
  const publicMode = options.public === true || environment.REHEARSE_PUBLIC === '1';
  const home = confinePath(options.home ?? '.rehearse', 'home directory');
  removeStaleWebInputs(home);
  const publishedReceipts = loadTrustedReceipts();
  const evidence = options.evidence !== undefined
    ? [confinePath(options.evidence, 'evidence directory')]
    : [
      ...(existsSync('evidence/recorded') ? [confinePath('evidence/recorded', 'recorded evidence directory')] : []),
      confinePath('runs', 'runs evidence directory'),
    ];
  const concurrency = new Set<string>();
  const launchFailures = new Set<string>();
  const liveRunEnded = new Set<string>();
  const liveScenarios = new Map<string, LiveScenario>();
  let liveBusy = false;
  let quota: PublicQuota | undefined;
  let quotaUnavailable = false;
  try { quota = new PublicQuota(home, environment); } catch { quotaUnavailable = true; }
  let lastJudgeRun = 0;
  const verifyRequestTimes: number[] = [];
  const server = createServer((request, response) => {
    response.setHeader('content-security-policy', "default-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    response.setHeader('x-content-type-options', 'nosniff'); response.setHeader('x-frame-options', 'DENY'); response.setHeader('referrer-policy', 'no-referrer');
    void route(request, response).catch((error: unknown) => {
      if (response.headersSent) { response.destroy(); return; }
      const status = error instanceof RangeError ? 413 : error instanceof SyntaxError ? 400 : 500;
      if (status === 500) process.stderr.write(`Web request failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      const message = status === 500 ? 'An unexpected server error occurred.' : error instanceof Error ? error.message : 'Request failed';
      if (request.url?.startsWith('/api/')) errorJson(response, status, message);
      else html(response, status, htmlError(status, status === 500 ? 'Unavailable' : 'Request refused', message));
    });
  });
  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? 'GET';
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
    const pathname = decodeURIComponent(url.pathname);
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') { response.setHeader('allow', 'GET, HEAD, POST'); errorJson(response, 405, 'Method not allowed'); return; }
    if (pathname === '/healthz' && isReadRequest(request)) { sendJson(response, 200, { ok: true }); return; }
    if ((pathname === '/favicon.svg' || pathname === '/favicon.ico') && isReadRequest(request)) {
      response.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8' });
      response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M7 8a12 12 0 1 1-1 14" fill="none" stroke="#245f9e" stroke-width="3"/><path d="M4 7h7v7M16 8v8l6 4" fill="none" stroke="#245f9e" stroke-width="2"/></svg>');
      return;
    }
    if (pathname === '/style.css' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' }); response.end(`${REDESIGNED_CSS || CSS}${DOCS_CSS}`); return; }
    if (pathname === '/docs.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(DOCS_JS); return; }
    if (pathname === '/app.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(REDESIGNED_JS || JS); return; }
    if (pathname === '/timeline.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(REDESIGNED_TIMELINE_JS || TIMELINE_JS); return; }
    if (pathname === '/preview.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(REDESIGNED_PREVIEW_JS || PREVIEW_JS); return; }
    if (pathname === '/live.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(LIVE_JS); return; }
    if (isReadRequest(request) && !readAuthorized(request, environment)) { html(response, 401, htmlError(401, 'Unauthorized', 'A valid unexpired read key is required.', pathname)); return; }
    if (method === 'POST') {
      if (!sameOrigin(request)) { errorJson(response, 403, 'Cross-origin request refused'); return; }
      await handlePost(request, response, pathname); return;
    }
    if (pathname.startsWith('/api/')) { await handleApiGet(response, url, pathname); return; }
    if (pathname === '/') { html(response, 200, homePage(home, evidence)); return; }
    if (pathname === '/workspace') { html(response, 200, workspacePage(home, environment, publicMode)); return; }
    if (pathname === '/runs') { html(response, 200, runsPage(home, evidence, url)); return; }
    if (pathname === '/judge') {
      const switchedOn = options.localLiveTestMode === true || Boolean(environment.OPENAI_API_KEY);
      let storeReady = Boolean(quota) && !quotaUnavailable;
      let capReason: string | undefined;
      if (quota) { try { capReason = quotaCapReason(await quota.status()); } catch { storeReady = false; } }
      const available = switchedOn && storeReady && !capReason && !liveBusy;
      const reason = liveUnavailableReason(storeReady, switchedOn, capReason, liveBusy, false, '') ?? '';
      html(response, 200, judgePage(evidence, available, reason, publicMode)); return;
    }
    const docsMatch = /^\/docs(?:\/([a-z]+))?$/.exec(pathname);
    if (docsMatch) {
      const selected = docsMatch[1] ?? 'overview';
      const content = docsView(selected);
      html(response, content ? 200 : 404, content ?? htmlError(404, 'Not found', 'The requested documentation page does not exist.', pathname));
      return;
    }
    if (pathname === '/reports/shift' || pathname.startsWith('/reports/shift/')) {
      const id = pathname.split('/')[3];
      if (!id || !validRunId(id)) { html(response, 400, htmlError(400, 'Invalid report id', 'Run ids must match the documented format.')); return; }
      const shiftDirectory = findShiftDirectory(evidence, id);
      const shift = shiftDirectory ? shiftView(shiftDirectory.path, id) : undefined;
      if (!shift) { html(response, 404, htmlError(404, 'Shift unavailable', 'Shift evidence is missing or invalid.')); return; }
      html(response, 200, shift); return;
    }
    const artifactMatch = /^\/runs\/([a-z0-9-]{6,64})\/evidence\/download$/.exec(pathname);
    if (artifactMatch) {
      const bundle = findBundle(evidence, artifactMatch[1]!); const file = url.searchParams.get('file') ?? '';
      const full = bundle && bundle.verify.ok && scanForSecrets(bundle.path).length === 0 ? artifactPath(bundle, file) : undefined;
      if (!bundle || !full) { html(response, 404, htmlError(404, 'Artifact unavailable', 'Unknown, unverified or secret-bearing evidence artifact.')); return; }
      const bytes = readFileSync(full); response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${basename(file).replace(/[^a-zA-Z0-9._-]/g, '_')}"` }); response.end(bytes); return;
    }
    const evidenceMatch = /^\/runs\/([a-z0-9-]{6,64})\/evidence$/.exec(pathname);
    if (evidenceMatch) {
      const content = evidencePage(home, evidence, evidenceMatch[1]!);
      html(response, content ? 200 : 404, content ?? htmlError(404, 'Evidence unavailable', 'Unknown run id or unavailable evidence.'));
      return;
    }
    const runMatch = /^\/runs\/([a-z0-9-]{6,64})$/.exec(pathname);
    if (runMatch) {
      const content = runPage(home, evidence, runMatch[1]!);
      html(response, content ? 200 : 404, content ?? htmlError(404, 'Run unavailable', 'Unknown run id or unavailable evidence.'));
      return;
    }
    const reportMatch = /^\/reports\/([a-z0-9-]{6,64})(?:\.(json|md))?$/.exec(pathname);
    if (reportMatch) {
      const id = reportMatch[1]!; const format = reportMatch[2]; const report = getReport(home, evidence, id);
      if (!report) { html(response, 404, htmlError(404, 'Report unavailable', 'Unknown run id or report unavailable.')); return; }
      if (format) { reportDownload(response, report, format === 'json' ? 'json' : 'md'); return; }
      html(response, 200, reportPage(home, evidence, id)); return;
    }
    html(response, 404, htmlError(404, 'Not found', 'The requested page does not exist.', pathname));
  }
  function verificationRateLimited(): boolean {
    const now = Date.now();
    while (verifyRequestTimes.length > 0 && verifyRequestTimes[0]! <= now - 60_000) verifyRequestTimes.shift();
    if (verifyRequestTimes.length >= 30) return true;
    verifyRequestTimes.push(now);
    return false;
  }
  async function handlePost(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
    if (publicMode && (pathname === '/api/judge/verify' || pathname === '/api/judge/tamper') && verificationRateLimited()) {
      errorJson(response, 429, 'Public evidence verification rate limit: try again later'); return;
    }
    const operatorKey = environment.REHEARSE_OPERATOR_TOKEN;
    const supplied = bearer(request);
    const configuredReadKey = environment.REHEARSE_READ_KEY;
    const fromReadKey = Boolean(configuredReadKey && supplied && readKeyParts(configuredReadKey).valid && readKeyParts(supplied).valid && matchesSecret(readKeyParts(supplied).secret, readKeyParts(configuredReadKey).secret));
    if (pathname === '/api/judge/live') {
      if (liveBusy) { errorJson(response, 429, 'A live run is already in progress. Try again in a minute.'); return; }
      liveBusy = true;
      let accepted = false;
      try {
        let payload: unknown;
        try { payload = await readBody(request); } catch (error) { errorJson(response, 400, error instanceof Error ? error.message : 'Invalid live request'); return; }
        const record = asRecord(payload);
        if (!record || Object.keys(record).length !== 1 || !LIVE_SCENARIOS.some((known) => known === record.scenario)) { errorJson(response, 400, 'Body must contain only scenario S0, S1, S2 or S3'); return; }
        if (!quota || quotaUnavailable) { errorJson(response, 503, 'Live quota store is unavailable.'); return; }
        if (!options.localLiveTestMode && !environment.OPENAI_API_KEY) { errorJson(response, 503, 'Live runs are not switched on yet'); return; }
        if (record.scenario === 'S1' && !options.localLiveTestMode && !liveRepairReady(home, environment)) { errorJson(response, 503, REPAIR_UNAVAILABLE); return; }
        let quotaDay: string;
        try { quotaDay = await quota.reserve(); }
        catch (error) {
          if (error instanceof QuotaRefusal) { errorJson(response, 429, error.message); return; }
          errorJson(response, 503, 'Live quota store is unavailable.'); return;
        }
        const scenario = record.scenario as LiveScenario;
        const runId = randomUUID();
        liveScenarios.set(runId, scenario);
        sendJson(response, 202, { runId });
        accepted = true;
        void executePublicLiveRun({ home, scenario, runId, env: environment, localTestMode: options.localLiveTestMode, quota, quotaDay })
          .catch(() => { launchFailures.add(runId); })
          .finally(() => { liveRunEnded.add(runId); liveBusy = false; });
      } finally {
        if (!accepted) liveBusy = false;
      }
      return;
    }
    if (pathname === '/api/preview') {
      let requestData: RunRequest;
      try { requestData = validateRunRequest(await readBody(request), true); }
      catch (error) { errorJson(response, 400, error instanceof Error ? error.message : 'Invalid preview request'); return; }
      sendJson(response, 200, previewData(requestData)); return;
    }
    if (pathname === '/api/judge/verify') {
      const payload = asRecord(await readBody(request)); const runId = payload?.runId;
      if (typeof runId !== 'string' || !validRunId(runId)) { errorJson(response, 400, 'Valid runId is required'); return; }
      const bundle = findBundle(evidence, runId);
      if (!bundle) { errorJson(response, 404, 'Unknown evidence bundle'); return; }
      const published = publishedReceipts.get(runId);
      const publishedDigest = published === undefined ? 'not published' : comparePublishedDigest(bundle, published);
      const verification = verifyBundle(bundle.path, published === undefined ? {} : { receiptDigest: published });
      sendJson(response, 200, { ok: verification.ok, verdict: verification.verdict, problems: verification.problems, publishedDigest }); return;
    }
    if (pathname === '/api/judge/tamper') {
      const payload = asRecord(await readBody(request));
      if (typeof payload?.runId !== 'string' || !validRunId(payload.runId)) {
        errorJson(response, 400, 'Valid runId is required'); return;
      }
      const bundle = findBundle(evidence, payload.runId);
      if (!bundle || !verifyBundle(bundle.path).ok) { errorJson(response, 404, 'Verified evidence bundle required'); return; }
      const temp = mkdtempSync(join(tmpdir(), 'rehearse-tamper-'));
      try {
        const copy = join(temp, 'bundle');
        cpSync(bundle.path, copy, { recursive: true, dereference: false });
        const reportPath = join(copy, 'report.json');
        if (lstatSync(reportPath).isSymbolicLink()) throw new Error('Invalid copied report');
        appendFileSync(reportPath, '\n');
        const result = verifyBundle(copy);
        sendJson(response, 200, { ok: result.ok, verdict: result.verdict, problems: result.problems });
      } finally { rmSync(temp, { recursive: true, force: true }); }
      return;
    }
    const judgeRun = pathname === '/api/judge/run';
    if (publicMode && pathname === '/api/runs') { errorJson(response, 403, 'Custom run input is disabled in public mode'); return; }
    if (pathname !== '/api/runs' && !judgeRun) { errorJson(response, 404, 'Unknown endpoint'); return; }
    if (fromReadKey) { errorJson(response, 403, 'Read keys cannot write'); return; }
    const payload = await readBody(request);
    if (publicMode && judgeRun) {
      const preset = asRecord(payload);
      if (!preset || Object.keys(preset).length !== 2 || !('scenario' in preset) || !('seed' in preset) || preset.seed !== 1 || !['S0', 'S2', 'S3'].includes(String(preset.scenario))) {
        errorJson(response, 403, 'Only the fixed public judge rehearsals are available'); return;
      }
    }
    let runRequest: RunRequest;
    try { runRequest = validateRunRequest(payload, judgeRun); }
    catch (error) { errorJson(response, 400, error instanceof Error ? error.message : 'Invalid run request'); return; }
    if (judgeRun && runRequest.mode !== 'local') { errorJson(response, 403, 'Judge runs must be local deterministic tests'); return; }
    if (publicMode && judgeRun && runRequest.scenario === 'S1') { errorJson(response, 403, 'S1 is recorded and not available for public runs'); return; }
    if (publicMode && runRequest.mode === 'live') { errorJson(response, 403, 'Live runs are disabled in public mode'); return; }
    if (runRequest.mode === 'live') {
      if (!operatorKey || !matchesSecret(supplied, operatorKey)) { errorJson(response, 401, 'Operator authorization required'); return; }
      const capability = readCapability(home, environment);
      if (!capability.writable || !capability.openAi || !capability.tirion || !capability.operatorConfigured) { errorJson(response, 503, `Live prerequisites unavailable: ${capability.reasons.join(' ')}`); return; }
    }
    if ((judgeRun || publicMode) && Date.now() - lastJudgeRun < 5000) { errorJson(response, 429, 'Judge sandbox rate limit: wait five seconds'); return; }
    if (concurrency.size >= 2) { errorJson(response, 429, 'At most two runs may execute concurrently'); return; }
    try { mkdirSync(home, { recursive: true, mode: 0o700 }); accessSync(home, constants.W_OK | constants.X_OK); if (!statSync(home).isDirectory()) throw new Error(); }
    catch { errorJson(response, 503, 'Configured home is unavailable or not writable'); return; }
    if (publicMode) {
      const retained = sandboxRunCount(home);
      if (retained === undefined) { errorJson(response, 503, 'Sandbox run retention state is unavailable'); return; }
      if (retained + concurrency.size >= 50) { errorJson(response, 429, 'Sandbox run limit reached (50 retained runs)'); return; }
    }
    if (judgeRun || publicMode) lastJudgeRun = Date.now();
    const runId = randomUUID();
    concurrency.add(runId);
    sendJson(response, 202, { runId, status: 'accepted', mode: runRequest.mode === 'local' ? 'LOCAL DETERMINISTIC TEST' : 'LIVE' });
    void launch(runRequest, home, runId, judgeRun).catch(() => {
      if (launchFailures.size >= 100) launchFailures.delete(launchFailures.values().next().value!);
      launchFailures.add(runId);
    }).finally(() => { concurrency.delete(runId); });
  }
  async function handleApiGet(response: ServerResponse, url: URL, pathname: string): Promise<void> {
    if (pathname === '/api/judge/live') {
      let usage = { runsToday: 0, dailyRunLimit: 25, spendTodayUsd: 0, dailySpendUsd: 0.05, lifetimeUsedUsd: 0, lifetimeSpendCapUsd: 0.25 };
      let storeReady = Boolean(quota) && !quotaUnavailable;
      if (quota) { try { usage = await quota.status(); } catch { storeReady = false; } }
      const capReason = storeReady ? quotaCapReason(usage) : undefined;
      const switchedOn = options.localLiveTestMode === true || Boolean(environment.OPENAI_API_KEY);
      const available = storeReady && switchedOn && !capReason && !liveBusy;
      const reason = liveUnavailableReason(storeReady, switchedOn, capReason, liveBusy, true, null);
      sendJson(response, 200, { available, reason, repairReady: options.localLiveTestMode === true || liveRepairReady(home, environment), runsUsedToday: usage.runsToday, runsLimitToday: usage.dailyRunLimit,
        spendTodayUsd: usage.spendTodayUsd, spendDailyCapUsd: usage.dailySpendUsd, spendLifetimeUsd: usage.lifetimeUsedUsd,
        spendLifetimeCapUsd: usage.lifetimeSpendCapUsd, busy: liveBusy });
      return;
    }
    const liveMatch = /^\/api\/judge\/live\/([0-9a-f-]{36})$/.exec(pathname);
    if (liveMatch) {
      const runId = liveMatch[1]!;
      const scenario = liveScenarios.get(runId);
      const ended = scenario ? { scenario, launchFailed: launchFailures.has(runId), processEnded: liveRunEnded.has(runId) } : undefined;
      const status = publicLiveRunStatus(home, runId, ended);
      if (!status) { errorJson(response, 404, 'Unknown live run id'); return; }
      sendJson(response, 200, status); return;
    }
    const match = /^\/api\/runs\/([a-z0-9-]{6,64})(?:\/(events|report|receipt))?$/.exec(pathname);
    if (!match) { errorJson(response, 404, 'Unknown endpoint'); return; }
    const runId = match[1]!; const endpoint = match[2];
    if (launchFailures.has(runId) && !endpoint) {
      sendJson(response, 200, { run: { runId, status: 'unknown' }, eventCount: 0, error: 'Rehearsal did not complete' });
      return;
    }
    if (!validRunId(runId)) { errorJson(response, 400, 'Invalid run id'); return; }
    let facts: RunFacts | undefined;
    let bundle: Bundle | undefined;
    try { facts = getRunFacts(home, runId); } catch { /* Check the read-only recorded replay store below. */ }
    if (!facts) bundle = findBundle(evidence, runId);
    if (!facts && !bundle) { errorJson(response, 404, 'Unknown run id'); return; }
    if (endpoint === 'report') {
      const report = facts?.report ?? bundle?.report;
      if (!report) { errorJson(response, 503, 'Report unavailable'); return; }
      sendJson(response, 200, report); return;
    }
    if (endpoint === 'receipt') {
      const receipt = bundle ? bundleReceipt(bundle) : undefined;
      if (!receipt) { errorJson(response, 404, 'Receipt unavailable'); return; }
      sendJson(response, 200, receipt); return;
    }
    if (endpoint === 'events') {
      const after = Number(url.searchParams.get('after') ?? '0');
      if (!Number.isSafeInteger(after) || after < 0) { errorJson(response, 400, 'after must be a non-negative integer'); return; }
      const events = facts?.events.filter((event) => event.seq > after).slice(0, 1000) ?? (bundle ? readBundleEvents(bundle).filter((event) => event.seq > after).slice(0, 1000) : []);
      sendJson(response, 200, { events, after, source: facts ? sourceLabel(facts.run.mode) : recordedSourceLabel(bundleRun(bundle!).mode) }); return;
    }
    if (facts) apiRun(response, facts);
    else sendJson(response, 200, { run: { runId, status: 'recorded', mode: 'RECORDED REPLAY' }, eventCount: readBundleEvents(bundle!).length, operationCount: 0, checkpointCount: 0, verify: bundle!.verify });
  }
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 3000, options.host ?? '127.0.0.1', () => { server.off('error', reject); resolveListen(); });
  });
  setImmediate(() => {
    try { findAllBundles(evidence); }
    catch (error) { console.warn('Evidence cache warm-up failed:', error instanceof Error ? error.message : 'unknown error'); }
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to determine HTTP server address');
  const hostname = options.host && options.host !== '0.0.0.0' ? options.host : '127.0.0.1';
  return { server, port: address.port, url: `http://${hostname}:${address.port}`, close: () => {
    killShiftChildren();
    return new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  } };
}

