import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { confinePath } from '../sandbox/paths.ts';
import { generateFixture } from '../reference/fixtures.ts';
import { digestJson } from '../domain/canonical.ts';
import { specHash as hashSpec } from '../domain/spec.ts';
import { startRun } from '../runner/run.ts';
import { verifyBundle, type VerifyResult } from '../evidence/verify.ts';
import { redact, scanForSecrets } from '../evidence/redact.ts';
import { createRunReport, renderRunReport, renderShiftReport, type ReportDocument } from '../report/report.ts';
import type { EventRecord, OperationRecord, RunRecord } from '../journal/types.ts';
import type { CheckResult } from '../verify/oracle.ts';

const RUN_ID = /^[a-z0-9-]{6,64}$/;
const SCENARIOS = new Set(['S0', 'S1', 'S2', 'S3']);
const REFERENCE_CLOCK = '2025-02-01T12:00:00.000Z';
const BODY_LIMIT = 4096;
const TERMINAL = new Set(['passed', 'failed', 'blocked', 'unknown']);
const CSS = `:root{color-scheme:light dark;--bg:#f5f6f4;--panel:#fff;--ink:#17211d;--muted:#53645c;--line:#cbd5ce;--accent:#175b45;--focus:#9b4c00;font:16px/1.55 system-ui,sans-serif} @media(prefers-color-scheme:dark){:root{--bg:#111713;--panel:#1c2520;--ink:#edf4ef;--muted:#b0c0b6;--line:#435249;--accent:#82d4ad;--focus:#ffd08b}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);overflow-wrap:anywhere}a{color:var(--accent)}a:focus,button:focus,input:focus,select:focus{outline:3px solid var(--focus);outline-offset:2px}.skip{position:absolute;left:-10000px}.skip:focus{left:1rem;top:1rem;background:var(--panel);padding:.5rem;z-index:2}header,main,footer{max-width:72rem;margin:auto;padding:1rem}header{border-bottom:1px solid var(--line)}header nav{display:flex;gap:1rem;flex-wrap:wrap}main{min-height:70vh}.panel,article,details{background:var(--panel);border:1px solid var(--line);border-radius:.65rem;padding:1rem;margin:1rem 0}.source{font-weight:750;letter-spacing:.035em}.synthetic{font-size:.9rem;color:var(--muted)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem}.status{display:inline-block;border:2px solid currentColor;border-radius:.45rem;padding:.05rem .45rem;font-weight:700}.timeline{list-style:none;padding:0}.timeline li{border-left:3px solid var(--line);margin:.7rem 0;padding:.25rem .8rem}.timeline li:before{content:attr(data-marker) ' ';font-weight:800}label{display:block;margin:.75rem 0 .2rem}input,select,button{font:inherit;padding:.55rem;border:1px solid var(--line);border-radius:.35rem;background:var(--panel);color:var(--ink)}button{cursor:pointer;background:var(--accent);color:var(--panel);font-weight:700}button:disabled{opacity:.6;cursor:not-allowed}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);padding:.8rem;border-radius:.35rem}table{border-collapse:collapse;width:100%}th,td{text-align:left;border:1px solid var(--line);padding:.4rem;overflow-wrap:anywhere}.error{border:2px solid #a22;padding:.5rem}.actions{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}@media(max-width:40rem){header,main,footer{padding:.7rem}details{padding:.7rem}table{font-size:.88rem}}`;
const JS = `document.addEventListener('DOMContentLoaded',()=>{const status=document.querySelector('[data-live-status]');const form=document.querySelector('[data-live-form]');if(form){const token=form.querySelector('[name=operatorToken]');const button=form.querySelector('button');const allowed=form.dataset.ready==='true';const update=()=>{button.disabled=!allowed||!token.value};token.addEventListener('input',update);update();form.addEventListener('submit',async event=>{event.preventDefault();button.disabled=true;try{const values=new FormData(form);const response=await fetch('/api/runs',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+values.get('operatorToken')},body:JSON.stringify({mode:'live',scenario:values.get('scenario'),seed:Number(values.get('seed')),rtoMs:Number(values.get('rtoMs')),rpoSeconds:Number(values.get('rpoSeconds'))})});const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');if(status)status.textContent='Run accepted; loading journal events…';await watch(data.runId)}catch(error){if(status)status.textContent=error.message}finally{update()}})}document.querySelectorAll('[data-action]').forEach(button=>button.addEventListener('click',async()=>{button.disabled=true;try{const response=await fetch(button.dataset.endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(JSON.parse(button.dataset.payload||'{}'))});const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');if(button.dataset.action==='run'){if(status)status.textContent='Run accepted; loading journal events…';await watch(data.runId)}else if(status)status.textContent=JSON.stringify(data)}catch(error){if(status)status.textContent=error.message}finally{button.disabled=false}}));async function watch(id){for(let i=0;i<60;i++){const response=await fetch('/api/runs/'+encodeURIComponent(id));if(response.status===404){await new Promise(resolve=>setTimeout(resolve,100));continue}if(!response.ok){if(status)status.textContent='Run status unavailable';return}const data=await response.json();if(status)status.textContent='Run '+data.run.status+'; '+data.eventCount+' recorded events. Synthetic data.';if(['passed','failed','blocked','unknown'].includes(data.run.status)){location.href='/runs/'+encodeURIComponent(id);return}await new Promise(resolve=>setTimeout(resolve,1000))}}});`;
const TIMELINE_JS = `document.addEventListener('DOMContentLoaded',()=>{const list=document.querySelector('[data-run-events][data-run-id]');if(!list)return;const id=list.dataset.runId;let after=Number(list.dataset.after||0);const states={ 'run.created':['planned','□'],'run.resumed':['resumed','↻'],'run.finished':['terminal','■'],'run.failed':['failed','×'],'workflow.step.failed':['failed','×'],'workflow.step.retrying':['retry','↻'],'workflow.step.started':['active','●'],'workflow.step.finished':['checkpointed','⬡']};async function poll(){try{const response=await fetch('/api/runs/'+encodeURIComponent(id)+'/events?after='+after);if(!response.ok)return;const data=await response.json();for(const event of data.events){after=event.seq;const item=document.createElement('li');const active=states[event.kind];const verifying=event.kind==='workflow.step.started'&&event.data.nodeId==='verify';const result=verifying?['verifying','◇']:active||[event.kind,'◇'];item.dataset.state=result[0];item.dataset.marker=result[1];const label=document.createElement('strong');label.textContent=result[0];item.append(label,document.createTextNode(' · '+event.kind+' · '+(event.data.actor||event.data.nodeId||'workflow')+' · '+event.ts));list.append(item)}list.dataset.after=String(after)}catch{}}void poll();window.setInterval(()=>void poll(),1000)});`;
const PREVIEW_JS = `document.addEventListener('DOMContentLoaded',()=>{const form=document.querySelector('[data-live-form]');const preview=document.querySelector('[data-preview]');if(!form||!preview)return;let timer;async function update(){const values=new FormData(form);try{const response=await fetch('/api/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:values.get('scenario'),seed:Number(values.get('seed')),rtoMs:Number(values.get('rtoMs')),rpoSeconds:Number(values.get('rpoSeconds'))})});const data=await response.json();preview.textContent=response.ok?JSON.stringify(data,null,2):'Preview unavailable: '+data.error}catch{preview.textContent='Preview unavailable; server validation failed.'}}form.addEventListener('input',()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>void update(),250)});form.addEventListener('change',()=>void update())});`;

export interface WebOptions { port?: number; host?: string; home?: string; evidence?: string; env?: NodeJS.ProcessEnv }
export interface WebServer { server: Server; url: string; port: number; close(): Promise<void> }
type Row = Record<string, string | number | null>;
interface Bundle { path: string; manifest: Record<string, unknown>; verify: VerifyResult; report?: ReportDocument }
interface RunFacts { run: RunRecord; runDir: string; events: EventRecord[]; operations: OperationRecord[]; checkpoints: unknown[]; report: ReportDocument; leaseExpiresAt?: string }
interface RunRequest { mode: 'local' | 'live'; scenario: string; seed: number; rtoMs: number; rpoSeconds: number }

function esc(value: unknown): string {
  return redact(String(value ?? '')).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
}
function json(value: unknown): string { return JSON.stringify(value, null, 2); }
function tagStatus(value: unknown): string { return `<span class="status">${esc(value)}</span>`; }
function page(title: string, source: string, content: string, script = false): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · REHEARSE</title><link rel="stylesheet" href="/style.css"></head><body><a class="skip" href="#main">Skip to content</a><header><div class="source">${esc(source)}</div><div class="synthetic">Synthetic reference workloads only</div><nav aria-label="Main navigation"><a href="/">Home</a><a href="/workspace">Workspace</a><a href="/runs">Runs</a><a href="/judge">Judge</a><a href="/docs">Docs</a></nav></header><main id="main"><h1>${esc(title)}</h1>${content}</main><footer>REHEARSE · synthetic data · unknown evidence is not success</footer>${script ? '<script src="/app.js" defer></script><script src="/timeline.js" defer></script><script src="/preview.js" defer></script>' : ''}</body></html>`;
}
function html(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); response.end(body);
}
function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); response.end(redact(JSON.stringify(value)));
}
function errorJson(response: ServerResponse, status: number, message: string): void { sendJson(response, status, { ok: false, error: message }); }
function sourceLive(): string { return 'LIVE · this server’s journal'; }
function validRunId(value: string): boolean { return RUN_ID.test(value); }
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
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
    const checkpoints = db.prepare('SELECT checkpoint_id,seq,graph_version,hash,created_at FROM checkpoints WHERE run_id=? ORDER BY seq').all(runId) as Row[];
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
    const report = createRunReport({ run, spec, events, operations, checks, quality,
      ...(candidate !== undefined ? { candidate } : {}), spendUsdMicros });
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
function findBundles(root: string): Bundle[] {
  if (!existsSync(root)) return [];
  try { if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return []; } catch { return []; }
  const paths: string[] = [];
  const inspect = (dir: string, depth: number): void => {
    if (depth > 2 || paths.length > 500) return;
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      const child = join(dir, name);
      try {
        const stat = lstatSync(child);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          if (existsSync(join(child, 'manifest.json'))) paths.push(child);
          else if (name === 'cycles' || depth === 0) inspect(child, depth + 1);
        }
      } catch { continue; }
    }
  };
  inspect(root, 0);
  return paths.map((path) => {
    const manifest = parseJsonFile(join(path, 'manifest.json')) ?? {};
    const report = parseJsonFile(join(path, 'report.json')) as unknown as ReportDocument | undefined;
    return { path, manifest, verify: verifyBundle(path), ...(report ? { report } : {}) };
  });
}
function findBundle(root: string, runId: string): Bundle | undefined {
  return findBundles(root).find((bundle) => bundle.manifest.runId === runId);
}
function getReport(home: string, evidence: string, runId: string): ReportDocument | undefined {
  const facts = safeRunFacts(home, runId);
  if (facts) return facts.report;
  return findBundle(evidence, runId)?.report;
}
function readCapability(home: string, environment: NodeJS.ProcessEnv): { writable: boolean; openAi: boolean; tirion: boolean; operatorConfigured: boolean; reasons: string[] } {
  const reasons: string[] = [];
  let writable = false;
  try { accessSync(home, constants.W_OK); writable = statSync(home).isDirectory(); } catch { reasons.push('Configured home is unavailable or not writable.'); }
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
function htmlError(status: number, title: string, message: string): string {
  return page(title, sourceLive(), `<section class="panel error"><p>${esc(message)}</p><p>Unknown or unavailable evidence is not treated as success.</p></section>`);
}
function timelineState(kind: string, data: object): { label: string; marker: string } {
  const nodeId = (data as { nodeId?: unknown }).nodeId;
  if (kind === 'run.created') return { label: 'planned', marker: '□' };
  if (kind === 'run.resumed') return { label: 'resumed', marker: '↻' };
  if (kind === 'run.finished') return { label: 'terminal', marker: '■' };
  if (kind === 'run.failed' || kind === 'workflow.step.failed') return { label: 'failed', marker: '×' };
  if (kind === 'workflow.step.retrying') return { label: 'retry', marker: '↻' };
  if (kind === 'workflow.step.started' && nodeId === 'verify') return { label: 'verifying', marker: '◇' };
  if (kind === 'workflow.step.started' || kind === 'run.started') return { label: 'active', marker: '●' };
  if (kind === 'workflow.step.finished' || kind === 'workflow.checkpointed') return { label: 'checkpointed', marker: '⬡' };
  return { label: kind, marker: '◇' };
}
function timeline(events: EventRecord[], runId?: string): string {
  const rows = events.map((event) => {
    const data = asRecord(event.data) ?? {};
    const actor = data.actor ?? data.nodeId ?? 'workflow';
    const state = timelineState(event.kind, event.data);
    return `<li data-state="${esc(state.label)}" data-marker="${esc(state.marker)}"><strong>${esc(state.label)}</strong> · ${esc(event.kind)} · ${esc(actor)} · ${esc(event.ts)} <details><summary>Recorded event data</summary><pre>${esc(json(event.data))}</pre></details></li>`;
  }).join('');
  const latest = events.at(-1)?.seq ?? 0;
  const attributes = runId ? ` data-run-id="${esc(runId)}" data-after="${latest}"` : '';
  return `${events.length ? '' : '<p class="panel">Loading or no events recorded.</p>'}<ol class="timeline" aria-label="Run event timeline" data-run-events${attributes}>${rows}</ol>`;
}
function displayRunList(home: string): string {
  try {
    const db = database(join(home, 'journal.db'));
    try {
      const rows = db.prepare('SELECT run_id,status,scenario_id,created_at,updated_at FROM runs ORDER BY created_at DESC').all() as Row[];
      if (!rows.length) return '<p class="panel">No live journal runs recorded yet.</p>';
      return `<ul>${rows.map((row) => `<li><a href="/runs/${encodeURIComponent(String(row.run_id))}">${esc(row.run_id)}</a> · ${tagStatus(row.status)} · scenario ${esc(row.scenario_id)} · updated ${esc(row.updated_at)}</li>`).join('')}</ul>`;
    } finally { db.close(); }
  } catch { return '<p class="panel">Journal unavailable; live runs cannot be read.</p>'; }
}
function replayList(evidence: string): string {
  const bundles = findBundles(evidence);
  if (!bundles.length) return '<p class="panel">No recorded evidence bundles found. Empty is not a zero-success claim.</p>';
  return `<ul>${bundles.map((bundle) => {
    const id = String(bundle.manifest.runId ?? 'unknown');
    return `<li><a href="/runs/${encodeURIComponent(id)}">${esc(id)}</a> · ${tagStatus(bundle.verify.ok ? `verified · ${bundle.verify.verdict}` : 'verification failed')} · ${esc(bundle.manifest.mode ?? 'unknown mode')}</li>`;
  }).join('')}</ul>`;
}
function homePage(home: string, evidence: string): string {
  const first = findBundles(evidence)[0];
  const sample = first?.report ? `<p>Recorded report sample: <a href="/reports/${encodeURIComponent(String(first.manifest.runId))}">${esc(first.manifest.runId)}</a> · source ${esc(first.path)} · ${esc(first.verify.ok ? 'verified' : 'verification failed')}.</p>` : '<p>No recorded report sample is available; no sample is invented.</p>';
  return page('Restore confidence from observed evidence', sourceLive(), `<section class="panel"><p>Restore confidence comes from independently checked synthetic business invariants, not a successful process exit alone.</p><p><a class="actions" href="/judge">Try the reference rehearsal</a></p><p>Scope: synthetic reference-orders fixtures only; no arbitrary targets, credentials or production systems.</p></section><div class="grid"><section><h2>Live</h2><p class="source">LIVE · this server’s journal</p>${displayRunList(home)}</section><section><h2>Replay</h2><p class="source">RECORDED REPLAY · verified bundle, with verify result</p>${replayList(evidence)}</section></div><section class="panel"><h2>Recorded sample</h2>${sample}</section>`);
}
function workspacePage(home: string, environment: NodeJS.ProcessEnv): string {
  const capability = readCapability(home, environment);
  const ready = capability.writable && capability.openAi && capability.tirion && capability.operatorConfigured;
  const reasons = capability.reasons.length ? `<ul>${capability.reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>` : '<p>Live prerequisites detected; the operator token is still required in the request.</p>';
  let preview: string;
  try { preview = json(previewData({ mode: 'local', scenario: 'S0', seed: 1, rtoMs: 60000, rpoSeconds: 600 })); }
  catch { preview = 'Fixture preview unavailable.'; }
  return page('Workspace', sourceLive(), `<section class="panel"><p>Only bounded synthetic scenarios are accepted. Paths and targets are server-selected.</p><form data-live-form data-ready="${ready}"><label for="scenario">Scenario</label><select id="scenario" name="scenario"><option>S0</option><option>S1</option><option>S2</option><option>S3</option></select><label for="seed">Seed</label><input id="seed" name="seed" type="number" min="-1000000" max="1000000" value="1" required><label for="rto">RTO objective (ms)</label><input id="rto" name="rtoMs" type="number" min="0" max="600000" value="60000" required><label for="rpo">RPO objective (seconds)</label><input id="rpo" name="rpoSeconds" type="number" min="0" max="600" value="600" required><p>Budget display: local deterministic rehearsal makes no paid model calls. A live monetary budget is not exposed here (unknown).</p><details><summary>Generated manifest preview</summary><pre data-preview>${esc(preview)}</pre></details><label for="operator">Operator token (sent only with a LIVE request)</label><input id="operator" name="operatorToken" type="password" autocomplete="off"><button type="submit" disabled>Start LIVE run</button><div>${reasons}</div><p><a href="/judge">Run a local deterministic test instead</a></p><p role="status" aria-live="polite" data-live-status></p></form></section>`, true);
}
function runPage(home: string, evidence: string, runId: string): string {
  const facts = safeRunFacts(home, runId);
  if (facts) {
    const lastHeartbeat = facts.leaseExpiresAt ? Date.parse(facts.leaseExpiresAt) - 15_000 : Number.NaN;
    const stale = !TERMINAL.has(facts.run.status) && (!Number.isFinite(lastHeartbeat) || Date.now() - lastHeartbeat > 30_000);
    const heartbeat = Number.isFinite(lastHeartbeat) ? new Date(lastHeartbeat).toISOString() : 'unavailable';
    const staleLabel = stale ? '<p class="error">STALE · no heartbeat for more than 30 seconds, or heartbeat unavailable.</p>' : '';
    const operations = facts.operations.length ? `<ul>${facts.operations.map((item) => {
      const end = item.status === 'intent' ? Date.now() : Date.parse(item.updatedAt);
      const elapsed = Math.max(0, end - Date.parse(item.createdAt));
      return `<li>${esc(item.actor)} / ${esc(item.tool)} · attempt ${item.attempt} · ${esc(item.status)} · dependency ${esc(item.logicalStepId)} · last activity ${esc(item.updatedAt)} · elapsed ${elapsed} ms · error ${esc(item.error ?? 'none recorded')}</li>`;
    }).join('')}</ul>` : '<p>No agent/node operation records; unavailable is not success.</p>';
    return page(`Run ${runId}`, 'LIVE · this server’s journal · synthetic data', `<section class="panel"><p>${tagStatus(facts.run.status)} · ${esc(facts.run.verdict ?? 'verdict unavailable')}</p><p>Scenario ${esc(facts.run.scenarioId)} · created ${esc(facts.run.createdAt)} · updated ${esc(facts.run.updatedAt)} · revision ${esc(facts.run.revision)}</p><p>Last lease heartbeat: ${esc(heartbeat)} (approximate from the journal lease).</p>${staleLabel}</section><h2>Timeline</h2><div aria-live="polite">${timeline(facts.events, runId)}</div><h2>Agent and node detail</h2>${operations}<p><a href="/runs/${encodeURIComponent(runId)}/evidence">Evidence provenance</a> · <a href="/reports/${encodeURIComponent(runId)}">Morning report</a></p>`, true);
  }
  const bundle = findBundle(evidence, runId);
  if (!bundle) return htmlError(404, 'Run unavailable', 'Unknown run id or unavailable evidence.');
  const ev = readBundleEvents(bundle);
  return page(`Recorded run ${runId}`, `RECORDED REPLAY · ${bundle.verify.ok ? `verified · ${bundle.verify.verdict}` : `verification failed · ${bundle.verify.problems.join('; ')}`} · synthetic data`, `<section class="panel"><p>Source: ${esc(bundle.path)}</p><p>Verify: ${tagStatus(bundle.verify.ok ? `verified · ${bundle.verify.verdict}` : 'verification failed')}</p><p>Unknown or mismatched evidence is highlighted, never promoted to success.</p></section><h2>Recorded timeline</h2>${timeline(ev)}<p><a href="/runs/${encodeURIComponent(runId)}/evidence">Evidence provenance</a> · <a href="/reports/${encodeURIComponent(runId)}">Morning report</a></p>`);
}
function readBundleEvents(bundle: Bundle): EventRecord[] {
  try {
    const path = join(bundle.path, 'timeline.ndjson');
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) return [];
    const text = readFileSync(path, 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as EventRecord);
  } catch { return []; }
}
function evidencePage(home: string, evidence: string, runId: string): string {
  const facts = safeRunFacts(home, runId);
  const bundle = facts ? undefined : findBundle(evidence, runId);
  if (!facts && !bundle) return htmlError(404, 'Evidence unavailable', 'Unknown run id or unavailable evidence.');
  const report = facts?.report ?? bundle?.report;
  const manifest = bundle?.manifest;
  const receipt = bundle ? parseJsonFile(join(bundle.path, 'receipt.json')) : undefined;
  const storedSpec = bundle ? parseJsonFile(join(bundle.path, 'spec.json')) : facts ? parseJsonFile(join(facts.runDir, 'spec.json')) : undefined;
  const spec = asRecord(storedSpec?.spec) ?? storedSpec;
  const backupDigest = spec?.backupDigest ?? 'unknown; no source spec available';
  const verified = Boolean(bundle?.verify.ok && bundle && scanForSecrets(bundle.path).length === 0);
  const artifactLinks = bundle && verified && Array.isArray(manifest?.artifacts) ? manifest.artifacts.map((item) => {
    const entry = asRecord(item); const file = typeof entry?.path === 'string' ? entry.path : '';
    return `<li><a href="/runs/${encodeURIComponent(runId)}/evidence/download?file=${encodeURIComponent(file)}">Download redacted ${esc(file)}</a></li>`;
  }).join('') : '<li>Downloads unavailable: evidence is unverified, secret-bearing or absent.</li>';
  const verification = bundle ? `<p>Bundle verification: ${esc(bundle.verify.ok ? bundle.verify.verdict : `FAILED: ${bundle.verify.problems.join('; ')}`)}</p><p>Scope: ${esc(receipt?.scope ?? 'unknown')}</p><p>Revision: ${esc(manifest?.revision ?? 'unknown')} · input spec hash: ${esc(manifest?.specHash ?? facts?.run.specHash ?? 'unknown')}</p><details><summary>Full manifest</summary><pre>${esc(json(manifest))}</pre></details><ul>${artifactLinks}</ul>` : `<p>LIVE journal provenance · spec hash ${esc(facts?.run.specHash)} · revision ${esc(facts?.run.revision)} · scope: synthetic reference workload only.</p>`;
  const checkpoints = facts?.checkpoints ?? (bundle ? (parseJsonFile(join(bundle.path, 'checkpoints.json'))?.checkpoints as unknown[] | undefined) ?? [] : []);
  const events = facts?.events ?? (bundle ? readBundleEvents(bundle) : []);
  const quality = events.findLast((event) => event.kind === 'node.result' && (event.data as { nodeId?: unknown }).nodeId === 'quality');
  const checks = report?.checks ?? [];
  const checkWarnings = checks.filter((check) => check.outcome === 'unknown' || check.outcome === 'fail').map((check) => `<p class="error">${esc(check.outcome.toUpperCase())} · ${esc(check.checkId)} · observed ${esc(json(check.observed))}</p>`).join('');
  const sonar = report?.sonar ?? { result: 'unknown' };
  const sonarLink = typeof sonar.link === 'string' && sonar.link.startsWith('https://') ? `<p><a href="${esc(sonar.link)}" rel="noreferrer">Open recorded SonarQube result</a></p>` : '';
  const hasDiff = Array.isArray(manifest?.artifacts) && manifest.artifacts.some((entry) => asRecord(entry)?.path === 'patches/candidate.diff');
  const patch = `<p>Patch diff: ${hasDiff && verified ? 'redacted artifact available in downloads' : hasDiff ? 'recorded but download refused until verification passes' : 'not recorded'}.</p>`;
  const source = bundle ? `RECORDED REPLAY · ${bundle.verify.ok ? 'verified' : 'verify mismatch'} · synthetic` : 'LIVE · this server’s journal · synthetic';
  return page(`Evidence · ${runId}`, source, `<section class="panel"><h2>Provenance and scope</h2>${verification}<p>Backup digest: ${esc(backupDigest)}</p><p>Manifest input artifact hashes are listed above; unavailable hashes remain unknown.</p><h2>Check outputs</h2>${checkWarnings}<pre>${esc(json(checks.length ? checks : 'unknown; no check outputs recorded'))}</pre><h2>Checkpoint ids and sequence</h2><pre>${esc(json(checkpoints))}</pre>${patch}<h2>Sonar status</h2><pre>${esc(json(quality ? (quality.data as { result?: unknown }).result : sonar))}</pre>${sonarLink}<p>Exit codes and redacted logs are available only as listed bundle artifacts; missing is unavailable, not zero.</p></section>`);
}
function reportPage(home: string, evidence: string, runId: string): string {
  const live = safeRunFacts(home, runId);
  const report = live?.report ?? findBundle(evidence, runId)?.report;
  if (!report) return htmlError(404, 'Report unavailable', 'Unknown run id or report unavailable.');
  const rendered = renderRunReport(report);
  const source = live ? 'LIVE · this server’s journal · synthetic' : 'RECORDED REPLAY · verify result shown on run page · synthetic';
  return page(`Morning report · ${runId}`, source, `<section class="panel"><pre>${esc(rendered.markdown)}</pre><p><a href="/reports/${encodeURIComponent(runId)}.json">Download JSON</a> · <a href="/reports/${encodeURIComponent(runId)}.md">Download Markdown</a></p></section>`);
}
function docsPage(): string {
  return page('Documentation', 'LOCAL DETERMINISTIC TEST · synthetic workloads', `<section class="panel"><h2>Quickstart</h2><pre>npm start
rehearse start --scenario S0 --mode local
rehearse verify &lt;bundle-directory&gt;</pre><h2>Manifest and schemas</h2><p>Recovery manifests are validated by the strict RecoverySpec schema. HTTP requests accept only scenario, bounded seed, objectives and mode; no target or filesystem path.</p><h2>Safety model</h2><p>Local mode executes deterministic synthetic fixtures. Live mode needs configured model and Tirion capabilities plus an operator token. Evidence verification fails closed; unknown checks are not pass.</p><h2>Architecture and constraints</h2><p>Node HTTP server-rendered pages, SQLite journal, independently checked synthetic business state, redacted evidence bundles. No external assets or production targets.</p><h2>Verification</h2><p>Use the judge to verify a recorded bundle and run a local S0 or S2 deterministic rehearsal.</p><h2>HTTP API</h2><p>POST /api/runs; GET /api/runs/:id, /events?after=seq, /report, /receipt. All run IDs are validated before lookup.</p></section>`);
}
function judgePage(evidence: string): string {
  const first = findBundles(evidence)[0];
  const recorded = first ? `<p><a href="/runs/${encodeURIComponent(String(first.manifest.runId))}">Open recorded reference run ${esc(first.manifest.runId)}</a></p><button data-action="verify" data-endpoint="/api/judge/verify" data-payload="${esc(JSON.stringify({ runId: first.manifest.runId }))}">Verify this evidence</button>` : '<p class="panel">No recorded reference run is available. No example has been fabricated.</p>';
  return page('Evidence judge', 'LOCAL DETERMINISTIC TEST · synthetic workloads', `<section class="panel"><h2>Recorded reference</h2>${recorded}<h2>Fresh sandbox rehearsal</h2><p>Runs local deterministic S0 or S2 only; no paid calls. Concurrency is limited to two, with rate limiting. The temporary fixture is removed after the run.</p><div class="actions"><button data-action="run" data-endpoint="/api/judge/run" data-payload="{&quot;scenario&quot;:&quot;S0&quot;,&quot;seed&quot;:1}">Run S0 sandbox rehearsal</button><button data-action="run" data-endpoint="/api/judge/run" data-payload="{&quot;scenario&quot;:&quot;S2&quot;,&quot;seed&quot;:1}">Run S2 sandbox rehearsal</button></div><p>CLI commands:</p><pre>rehearse start --scenario S0 --mode local
rehearse start --scenario S2 --seed 1 --mode local
rehearse verify &lt;bundle-directory&gt;</pre><p role="status" aria-live="polite" data-live-status>Ready. No result is claimed until observed.</p></section>`, true);
}
function shiftPage(home: string, evidence: string): string {
  const live: ReportDocument[] = [];
  try {
    const db = database(join(home, 'journal.db'));
    try {
      const rows = db.prepare('SELECT run_id FROM runs ORDER BY created_at DESC').all() as Row[];
      for (const row of rows) {
        const facts = safeRunFacts(home, String(row.run_id));
        if (facts) live.push(facts.report);
      }
    } finally { db.close(); }
  } catch { /* A missing live journal contributes no reports. */ }
  const bundles = findBundles(evidence);
  const includedIds = new Set(live.map((report) => report.runId));
  const replay = bundles.filter((bundle) => bundle.verify.ok && bundle.report && !includedIds.has(String(bundle.manifest.runId))).map((bundle) => bundle.report!);
  const reports = [...live, ...replay];
  const failed = bundles.filter((bundle) => !bundle.verify.ok).length;
  return page('Whole-night report', 'LIVE + RECORDED REPLAY · synthetic; verification outcomes shown', `<section class="panel"><p>Reports included: ${reports.length} (live journal: ${live.length}; verified replay: ${replay.length}). Excluded bundles with verification failures: ${failed}. Missing or failed evidence is not counted as success.</p><pre>${esc(renderShiftReport(reports))}</pre></section>`);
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
  if (liveOnly && scenario !== 'S0' && scenario !== 'S2') throw new TypeError('Judge rehearsals support only S0 or S2');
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
async function launch(request: RunRequest, home: string, runId: string): Promise<void> {
  const inputs = join(home, 'inputs');
  mkdirSync(inputs, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(inputs, 'web-'));
  try {
    const fixture = generateFixture({ seed: request.seed, scenarioId: request.scenario as 'S0' | 'S1' | 'S2' | 'S3', dir: temp, referenceClock: REFERENCE_CLOCK });
    const spec = setObjectives(fixture.spec, request);
    await startRun({ runId, spec, groundTruth: fixture.groundTruth, dirs: { home, backupPath: fixture.backupPath }, mode: request.mode });
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
function reportDownload(response: ServerResponse, report: ReportDocument, format: 'json' | 'md'): void {
  const rendered = renderRunReport(report);
  const content = redact(format === 'json' ? JSON.stringify(rendered.json, null, 2) : rendered.markdown);
  response.writeHead(200, { 'content-type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="report.${format}"` }); response.end(content);
}
function apiRun(response: ServerResponse, facts: RunFacts): void { sendJson(response, 200, { run: facts.run, eventCount: facts.events.length, operationCount: facts.operations.length, checkpointCount: facts.checkpoints.length }); }
function bundleReceipt(bundle: Bundle): Record<string, unknown> | undefined { return parseJsonFile(join(bundle.path, 'receipt.json')); }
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

export async function startWebServer(options: WebOptions = {}): Promise<WebServer> {
  const environment = options.env ?? process.env;
  const home = confinePath(options.home ?? '.rehearse', 'home directory');
  const evidence = confinePath(options.evidence ?? 'runs', 'evidence directory');
  const concurrency = new Set<string>();
  let lastJudgeRun = 0;
  const server = createServer((request, response) => {
    response.setHeader('content-security-policy', "default-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    response.setHeader('x-content-type-options', 'nosniff'); response.setHeader('x-frame-options', 'DENY'); response.setHeader('referrer-policy', 'no-referrer');
    void route(request, response).catch((error: unknown) => {
      if (response.headersSent) { response.destroy(); return; }
      const status = error instanceof RangeError ? 413 : error instanceof SyntaxError ? 400 : 500;
      if (request.url?.startsWith('/api/')) errorJson(response, status, error instanceof Error ? error.message : 'Request failed');
      else html(response, status, htmlError(status, status === 500 ? 'Unavailable' : 'Request refused', error instanceof Error ? error.message : 'Request failed'));
    });
  });
  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? 'GET';
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`);
    const pathname = decodeURIComponent(url.pathname);
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') { response.setHeader('allow', 'GET, HEAD, POST'); errorJson(response, 405, 'Method not allowed'); return; }
    if (pathname === '/style.css' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' }); response.end(CSS); return; }
    if (pathname === '/app.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(JS); return; }
    if (pathname === '/timeline.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(TIMELINE_JS); return; }
    if (pathname === '/preview.js' && isReadRequest(request)) { response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); response.end(PREVIEW_JS); return; }
    if (isReadRequest(request) && !readAuthorized(request, environment)) { html(response, 401, htmlError(401, 'Unauthorized', 'A valid unexpired read key is required.')); return; }
    if (method === 'POST') {
      if (!sameOrigin(request)) { errorJson(response, 403, 'Cross-origin request refused'); return; }
      await handlePost(request, response, pathname); return;
    }
    if (pathname.startsWith('/api/')) { await handleApiGet(response, url, pathname); return; }
    if (pathname === '/') { html(response, 200, homePage(home, evidence)); return; }
    if (pathname === '/workspace') { html(response, 200, workspacePage(home, environment)); return; }
    if (pathname === '/runs') { html(response, 200, page('Runs', sourceLive(), `<section><h2>LIVE · this server’s journal</h2>${displayRunList(home)}</section><section><h2>RECORDED REPLAY · verified bundle and result</h2>${replayList(evidence)}</section>`)); return; }
    if (pathname === '/judge') { html(response, 200, judgePage(evidence)); return; }
    if (pathname === '/docs') { html(response, 200, docsPage()); return; }
    if (pathname === '/reports/shift' || pathname.startsWith('/reports/shift/')) {
      const id = pathname.split('/')[3];
      if (!id || !validRunId(id)) { html(response, 400, htmlError(400, 'Invalid report id', 'Run ids must match the documented format.')); return; }
      html(response, 200, shiftPage(home, evidence)); return;
    }
    const artifactMatch = /^\/runs\/([a-z0-9-]{6,64})\/evidence\/download$/.exec(pathname);
    if (artifactMatch) {
      const bundle = findBundle(evidence, artifactMatch[1]!); const file = url.searchParams.get('file') ?? '';
      const full = bundle && bundle.verify.ok && scanForSecrets(bundle.path).length === 0 ? artifactPath(bundle, file) : undefined;
      if (!bundle || !full) { html(response, 404, htmlError(404, 'Artifact unavailable', 'Unknown, unverified or secret-bearing evidence artifact.')); return; }
      const bytes = readFileSync(full); response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${basename(file).replace(/[^a-zA-Z0-9._-]/g, '_')}"` }); response.end(bytes); return;
    }
    const evidenceMatch = /^\/runs\/([a-z0-9-]{6,64})\/evidence$/.exec(pathname);
    if (evidenceMatch) { const id = evidenceMatch[1]!; html(response, 200, evidencePage(home, evidence, id)); return; }
    const runMatch = /^\/runs\/([a-z0-9-]{6,64})$/.exec(pathname);
    if (runMatch) { const id = runMatch[1]!; html(response, 200, runPage(home, evidence, id)); return; }
    const reportMatch = /^\/reports\/([a-z0-9-]{6,64})(?:\.(json|md))?$/.exec(pathname);
    if (reportMatch) {
      const id = reportMatch[1]!; const format = reportMatch[2]; const report = getReport(home, evidence, id);
      if (!report) { html(response, 404, htmlError(404, 'Report unavailable', 'Unknown run id or report unavailable.')); return; }
      if (format) { reportDownload(response, report, format === 'json' ? 'json' : 'md'); return; }
      html(response, 200, reportPage(home, evidence, id)); return;
    }
    html(response, 404, htmlError(404, 'Not found', 'The requested page does not exist.'));
  }
  async function handlePost(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
    const operatorKey = environment.REHEARSE_OPERATOR_TOKEN;
    const supplied = bearer(request);
    const configuredReadKey = environment.REHEARSE_READ_KEY;
    const fromReadKey = Boolean(configuredReadKey && supplied && readKeyParts(configuredReadKey).valid && readKeyParts(supplied).valid && matchesSecret(readKeyParts(supplied).secret, readKeyParts(configuredReadKey).secret));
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
      sendJson(response, 200, { ok: bundle.verify.ok, verdict: bundle.verify.verdict, problems: bundle.verify.problems }); return;
    }
    const judgeRun = pathname === '/api/judge/run';
    if (pathname !== '/api/runs' && !judgeRun) { errorJson(response, 404, 'Unknown endpoint'); return; }
    if (fromReadKey) { errorJson(response, 403, 'Read keys cannot write'); return; }
    const payload = await readBody(request);
    let runRequest: RunRequest;
    try { runRequest = validateRunRequest(payload, judgeRun); }
    catch (error) { errorJson(response, 400, error instanceof Error ? error.message : 'Invalid run request'); return; }
    if (judgeRun && runRequest.mode !== 'local') { errorJson(response, 403, 'Judge runs must be local deterministic tests'); return; }
    if (runRequest.mode === 'live') {
      if (!operatorKey || !matchesSecret(supplied, operatorKey)) { errorJson(response, 401, 'Operator authorization required'); return; }
      const capability = readCapability(home, environment);
      if (!capability.writable || capability.reasons.length > 0) { errorJson(response, 503, `Live prerequisites unavailable: ${capability.reasons.join(' ')}`); return; }
    }
    if (judgeRun && Date.now() - lastJudgeRun < 5000) { errorJson(response, 429, 'Judge sandbox rate limit: wait five seconds'); return; }
    if (concurrency.size >= 2) { errorJson(response, 429, 'At most two runs may execute concurrently'); return; }
    try { accessSync(home, constants.W_OK); if (!statSync(home).isDirectory()) throw new Error(); }
    catch { errorJson(response, 503, 'Configured home is unavailable or not writable'); return; }
    if (judgeRun) lastJudgeRun = Date.now();
    const runId = randomUUID();
    concurrency.add(runId);
    sendJson(response, 202, { runId, status: 'accepted', mode: runRequest.mode === 'local' ? 'LOCAL DETERMINISTIC TEST' : 'LIVE' });
    void launch(runRequest, home, runId).catch(() => undefined).finally(() => { concurrency.delete(runId); });
  }
  async function handleApiGet(response: ServerResponse, url: URL, pathname: string): Promise<void> {
    const match = /^\/api\/runs\/([a-z0-9-]{6,64})(?:\/(events|report|receipt))?$/.exec(pathname);
    if (!match) { errorJson(response, 404, 'Unknown endpoint'); return; }
    const runId = match[1]!; const endpoint = match[2];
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
      sendJson(response, 200, { events, after, source: bundle ? 'RECORDED REPLAY' : 'LIVE' }); return;
    }
    if (facts) apiRun(response, facts);
    else sendJson(response, 200, { run: { runId, status: 'recorded', mode: 'RECORDED REPLAY' }, eventCount: readBundleEvents(bundle!).length, operationCount: 0, checkpointCount: 0, verify: bundle!.verify });
  }
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 3000, options.host ?? '127.0.0.1', () => { server.off('error', reject); resolveListen(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to determine HTTP server address');
  const hostname = options.host && options.host !== '0.0.0.0' ? options.host : '127.0.0.1';
  return { server, port: address.port, url: `http://${hostname}:${address.port}`, close: () => new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose())) };
}

