export const CSS = `
:root {
  color-scheme:light dark; --bg:#f6f7f9; --panel:#fff; --ink:#17212b; --muted:#5d6877;
  --line:#e7eaf0; --accent:#245f9e; --focus:#b54708; --pass:#187343; --failed:#a12622;
  --blocked:#92500a; --soft:#eef1f5; font:16px/1.6 system-ui,sans-serif;
}
@media (prefers-color-scheme:dark) {
  :root { --bg:#111820; --panel:#1a2530; --ink:#edf3f8; --muted:#b3c1ce; --line:#43515e;
    --accent:#8bbcff; --focus:#ffd08a; --pass:#69d394; --failed:#ff8d86; --blocked:#f2b15f; --soft:#263442; }
}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); }
a { color:var(--accent); }
a:focus,button:focus,input:focus,select:focus,summary:focus { outline:3px solid var(--focus); outline-offset:2px; }
.skip { position:absolute; left:-10000px; }
.skip:focus { left:16px; top:16px; background:var(--panel); padding:8px; z-index:10; }
header { position:sticky; top:0; z-index:5; height:64px; background:var(--panel); box-shadow:0 1px 2px rgba(16,24,40,.05),0 4px 12px -8px rgba(16,24,40,.12); }
.headrow { max-width:1184px; height:64px; margin:auto; padding:0 32px; display:flex; align-items:center; justify-content:space-between; gap:24px; }
.brand { display:flex; align-items:center; gap:8px; color:var(--ink); font-weight:750; text-decoration:none; white-space:nowrap; }
.mark { width:28px; height:28px; }
.desktop-nav { display:flex; align-items:center; gap:4px; }
header nav a { color:var(--muted); padding:7px 12px; text-decoration:none; border-radius:999px; white-space:nowrap; }
header nav a:hover { background:var(--soft); color:var(--ink); }
header nav a[aria-current=page] { background:var(--soft); color:var(--ink); font-weight:650; }
.header-action,.button { display:inline-flex; align-items:center; justify-content:center; border:0; border-radius:10px; padding:10px 16px; background:#17212b; color:#fff; text-decoration:none; font-weight:650; white-space:nowrap; }
.header-action:hover,.button:hover { background:#263442; color:#fff; }
.button-soft { background:var(--soft); color:var(--ink); }
.button-soft:hover { background:var(--line); color:var(--ink); }
.navigation { display:none; }
main,footer { max-width:1184px; margin:0 auto; padding:40px 32px; }
main { min-height:85vh; }
.home-main { max-width:1184px; padding-top:0; }
.page-heading { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:24px; }
.source { font-size:12px; color:var(--muted); background:var(--soft); border-radius:999px; padding:3px 10px; }
.copy-value { background:none; border:0; padding:0; color:inherit; font-weight:inherit; text-align:left; }
.copy-value:hover { text-decoration:underline; }
.breadcrumb,.muted { color:var(--muted); }
h1 { font-size:30px; line-height:1.15; letter-spacing:-.025em; }
h2 { font-size:22px; line-height:1.25; letter-spacing:-.015em; }
p,li { max-width:78ch; }
.panel,article,details:not(.navigation) { background:var(--panel); border:0; border-radius:16px; box-shadow:0 1px 2px rgba(16,24,40,.05),0 12px 32px -12px rgba(16,24,40,.12); padding:24px; margin:0 0 24px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); gap:24px; }
.status { display:inline-flex; align-items:center; gap:6px; font-weight:700; }
.status svg { width:12px; height:12px; flex:none; }
.status.passed { color:var(--pass); } .status.failed { color:var(--failed); }
.status.blocked { color:var(--blocked); } .status.unknown,.status.skipped { color:var(--muted); }
.status.running { color:var(--accent); }
.timeline { list-style:none; padding:0; }
.workflow-nodes { list-style:none; padding:0 0 0 24px; position:relative; }
.workflow-nodes:before { content:''; position:absolute; left:7px; top:8px; bottom:8px; width:2px; background:var(--line); }
.workflow-nodes li { position:relative; padding:8px 0 12px; margin:0; }
.workflow-nodes li:before { content:''; position:absolute; left:-22px; top:14px; width:12px; height:12px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 4px var(--panel); }
.workflow-nodes li > span { display:block; }
.timeline li { border-left:2px solid var(--line); margin:12px 0; padding:4px 12px; }
label { display:block; margin:12px 0 4px; }
input,select,button { font:inherit; padding:9px 12px; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--ink); }
input,select { width:100%; } button { cursor:pointer; background:var(--accent); color:white; font-weight:700; }
button:disabled { opacity:.6; cursor:not-allowed; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; background:var(--soft); border:0; border-radius:10px; padding:16px; }
table { border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums; }
th,td { text-align:left; border:0; border-bottom:1px solid var(--line); padding:12px 16px; overflow-wrap:normal; }
.json-value { overflow-wrap:anywhere; word-break:normal; }
th { color:var(--muted); text-transform:uppercase; font-size:12px; overflow-wrap:normal; white-space:nowrap; }
tbody tr:hover { background:var(--soft); }
.diff-added { color:var(--pass); background:color-mix(in srgb,var(--pass) 9%,transparent); }
.diff-removed { color:var(--failed); background:color-mix(in srgb,var(--failed) 8%,transparent); }
.error { background:color-mix(in srgb,var(--failed) 9%,var(--panel)); border-radius:16px; padding:16px 20px; }
.info { color:var(--accent); background:color-mix(in srgb,var(--accent) 9%,var(--panel)); border-radius:16px; padding:16px 20px; }
.verdict { border:0; }
.verdict-banner { border-radius:10px; padding:10px 14px; background:var(--soft); }
.verdict.passed .verdict-banner { background:color-mix(in srgb,var(--pass) 10%,var(--panel)); }
.verdict.failed .verdict-banner { background:color-mix(in srgb,var(--failed) 10%,var(--panel)); }
.verdict.blocked .verdict-banner { background:color-mix(in srgb,var(--blocked) 10%,var(--panel)); }
.actions { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
[data-live-status] { white-space:pre-wrap; }
.hero { padding:24px; }
.steps { counter-reset:steps; list-style:none; padding:0; display:flex; gap:16px; }
.steps li { counter-increment:steps; flex:1; position:relative; padding-top:42px; }
.steps li:before { content:counter(steps); position:absolute; top:0; left:0; display:grid; place-items:center; width:30px; height:30px; color:var(--ink); background:var(--soft); border-radius:50%; font-weight:700; }
.steps li:not(:last-child):after { content:''; position:absolute; left:36px; right:8px; top:14px; height:2px; background:var(--line); }
.table-wrap { overflow-x:auto; }
.home-hero { display:grid; grid-template-columns:1.05fr .95fr; gap:56px; align-items:start; padding:56px 0 40px; }
.home-hero-copy { padding:0; }
.home-eyebrow { color:var(--muted); font-weight:650; letter-spacing:.02em; }
.home-title { max-width:12ch; margin:16px 0 20px; font-size:clamp(44px,5.2vw,72px); line-height:1.02; letter-spacing:-.055em; }
.accent-line { color:var(--accent); }
.home-intro { max-width:58ch; color:var(--muted); font-size:19px; line-height:1.6; }
.home-actions { display:flex; gap:12px; flex-wrap:wrap; margin-top:28px; }
.story-card { padding:24px; }
.story-card h2 { margin-top:0; }
.story-line { position:relative; list-style:none; margin:24px 0 0; padding:0 0 0 24px; }
.story-line:before { content:''; position:absolute; top:8px; bottom:10px; left:6px; width:2px; background:var(--line); }
.story-line li { position:relative; padding:0 0 22px; }
.story-line li:before { content:''; position:absolute; top:7px; left:-22px; width:12px; height:12px; border-radius:50%; background:var(--accent); box-shadow:0 0 0 4px var(--panel); }
.story-line li:last-child { padding-bottom:0; }
.story-line p { margin:4px 0 0; color:var(--muted); }
.story-diff { display:grid; gap:4px; margin-top:8px; overflow-wrap:anywhere; }
.story-diff code { display:block; padding:4px 8px; border-radius:6px; white-space:pre-wrap; }
.section { margin-top:56px; }
.figures { display:grid; grid-template-columns:repeat(3,1fr); gap:24px; padding:24px 0; }
.figure { }
.figure strong { display:block; font-size:28px; letter-spacing:-.03em; }
.situations { display:grid; grid-template-columns:repeat(4,1fr); gap:24px; }
.situation h3 { margin-bottom:8px; }
.closing-band { display:flex; align-items:center; justify-content:space-between; gap:24px; background:var(--soft); border-radius:16px; padding:32px; }
.home-footer { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; }
.home-footer a { margin-right:16px; }
@media (max-width:760px) {
  .headrow { height:auto; min-height:64px; padding:8px 16px; flex-wrap:wrap; gap:8px; }
  header { height:auto; min-height:64px; }
  .desktop-nav { order:3; width:100%; justify-content:center; flex-wrap:wrap; }
  .header-action { margin-left:auto; }
  main,footer { padding:28px 20px; }
  .home-main { padding-top:0; }
  .home-hero,.situations,.figures { grid-template-columns:1fr; }
  .home-hero { gap:32px; padding:48px 0 32px; }
  .home-title { max-width:14ch; }
  .steps { display:block; }
  .steps li { margin:8px 0 18px; }
  .steps li:not(:last-child):after { display:none; }
  .closing-band { align-items:flex-start; flex-direction:column; padding:24px; }
}
@media (max-width:640px) {
  table,thead,tbody,tr,th,td { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
  tr { margin:12px 0; padding:8px 0; border-bottom:1px solid var(--line); }
  td { border:0; padding:4px 12px; } td:before { content:attr(data-label) ': '; font-weight:700; }
  .workflow-nodes li { padding:8px 0; }
  .story-card { padding:20px; }
}
.page-heading:has(.docs-eyebrow) { display:block; }
.docs-eyebrow + h1 { margin:4px 0 0; }
.heading-aside { color:var(--muted); font:500 .9rem/1.2 ui-monospace,monospace; }
.judge-intro { margin-top:-1rem; color:var(--muted); }
.live-showcase { background:var(--panel); border-radius:20px; padding:32px; margin:24px 0 40px; box-shadow:0 12px 32px -12px rgba(16,24,40,.16); }
.live-showcase h2 { margin-top:0; font-size:28px; }
.live-cards { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:18px; }
.live-card { display:flex; flex-direction:column; align-items:flex-start; background:var(--soft); border:1px solid var(--line); border-radius:16px; padding:22px; min-width:0; margin:0; box-shadow:none; }
.live-card-id { margin:0; color:var(--accent); font-size:.8rem; font-weight:800; letter-spacing:.08em; }
.live-card h3 { margin:.25rem 0; font-size:1.2rem; }
.live-card p:not(.live-card-id) { color:var(--muted); flex:1; }
.live-card button { width:100%; }
.live-caps { color:var(--muted); font-size:.9rem; margin:18px 0 0; }
.live-timelines { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; margin-top:20px; }
.live-process { background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:16px; min-width:0; }
.live-process h3 { margin:0 0 10px; }
.live-showcase .live-steps { list-style:none; margin:0; padding:0; max-width:none; }
.live-step { display:grid; grid-template-columns:12px minmax(0,1fr) auto; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid var(--line); }
.live-step:last-child { border-bottom:0; }
.live-step-dot { width:9px; height:9px; border-radius:50%; background:var(--muted); }
.live-step-passed .live-step-dot,.live-step-finished .live-step-dot,.live-step-completed .live-step-dot { background:var(--pass); }
.live-step-failed .live-step-dot { background:var(--failed); }
.live-step-blocked .live-step-dot,.live-step-started .live-step-dot { background:var(--blocked); }
.live-step-interrupted,.live-event-killed { color:var(--failed); }
.live-step-resumed { color:var(--blocked); }
.live-agent { color:var(--muted); border:1px solid var(--line); border-radius:999px; padding:0 7px; font-size:.7rem; font-weight:700; text-transform:uppercase; }
.live-step-time { color:var(--muted); font-size:.8rem; white-space:nowrap; }
.live-event { padding:8px 10px; border-radius:8px; margin-top:8px; font-weight:700; }
.live-event-killed { background:color-mix(in srgb,var(--failed) 10%,var(--panel)); }
.live-event-resumed { color:var(--blocked); background:color-mix(in srgb,var(--blocked) 10%,var(--panel)); }
.live-result { border-radius:14px; padding:24px; margin-top:20px; }
.live-result-passed { background:color-mix(in srgb,var(--pass) 10%,var(--panel)); color:var(--pass); }
.live-result-blocked { background:color-mix(in srgb,var(--blocked) 10%,var(--panel)); color:var(--blocked); }
.live-result-failed { background:color-mix(in srgb,var(--failed) 10%,var(--panel)); color:var(--failed); }
.live-result-word { display:block; font-size:2rem; line-height:1.1; }
.live-result-word::first-letter { text-transform:uppercase; }
.live-figures { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:20px 0; }
.live-figure { padding:12px; border-radius:10px; background:color-mix(in srgb,var(--panel) 75%,transparent); }
.live-figure strong,.live-figure span { display:block; }
.live-figure span { font-size:.8rem; }
.live-reporter-note { color:var(--ink); }
.live-price { font-size:1.35rem; color:var(--ink); }
.live-price strong { color:var(--failed); }
.live-diff { background:var(--panel); border-radius:10px; padding:12px; overflow-x:auto; font-size:.8rem; }
.live-diff code { display:block; white-space:pre; background:none; }
.live-added { color:var(--pass); }
.live-removed { color:var(--failed); }
.live-approval { font-weight:700; }
.evidence-receipt { background:#fff; color:#17212b; }
.evidence-receipt table { table-layout:fixed; }
.evidence-receipt th { width:34%; text-transform:none; color:#536174; white-space:normal; }
.evidence-receipt td { overflow-wrap:anywhere; }
.report-markdown,.report-markdown code { overflow-wrap:anywhere; }
.report-markdown .docs-table { overflow-x:auto; }
.report-markdown td { min-width:0; word-break:break-word; }
.report-markdown>p:first-child { font-size:1.35rem; line-height:1.45; }
.receipt-limitation { margin-bottom:0; color:#536174; }
@media(max-width:760px){.live-cards{grid-template-columns:1fr}.live-timelines{grid-template-columns:1fr}.live-figures{grid-template-columns:repeat(2,minmax(0,1fr))}.live-showcase{padding:20px}}
@media(max-width:640px){.evidence-receipt table,.evidence-receipt tbody,.evidence-receipt tr,.evidence-receipt th,.evidence-receipt td{display:table-cell}.evidence-receipt table{display:table}.evidence-receipt tbody{display:table-row-group}.evidence-receipt tr{display:table-row}.evidence-receipt th,.evidence-receipt td{padding:8px 6px}.evidence-receipt th{width:36%}.evidence-receipt td:before{content:none}}

`;

export const JS = `
document.addEventListener('DOMContentLoaded', () => {
  const status = document.querySelector('[data-live-status]');
  const form = document.querySelector('[data-live-form]');
  document.querySelectorAll('[data-copy-value]').forEach(button => button.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(button.dataset.copyValue);
      button.setAttribute('aria-label', 'Copied full value');
    } catch { button.setAttribute('aria-label', 'Copy unavailable'); }
  }));
  async function watch(id) {
    while (true) {
      const response = await fetch('/api/runs/' + encodeURIComponent(id));
      if (response.status === 404) {
        if (status) status.textContent = 'Run accepted; waiting for journal events…';
        await new Promise(resolve => setTimeout(resolve, 500)); continue;
      }
      if (!response.ok) throw new Error('Run status unavailable (' + response.status + ')');
      const data = await response.json();
      if (data.error) { if (status) status.textContent = data.error; return; }
      const state = data.run.status;
      if (status) status.textContent = 'Run ' + state + '; ' + data.eventCount + ' recorded events. Synthetic data.';
      if (['passed', 'failed', 'blocked', 'unknown'].includes(state)) return;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  async function showSandboxResult(id) {
    if (!status) return;
    const response = await fetch('/runs/' + encodeURIComponent(id));
    if (!response.ok) throw new Error('Completed run page unavailable (' + response.status + ')');
    const runPage = new DOMParser().parseFromString(await response.text(), 'text/html');
    const counts = {
      restore_snapshot: { executed: 0, reconciled: 0 },
      order_flow: { executed: 0, reconciled: 0 },
    };
    Array.from(runPage.querySelectorAll('[data-operation-tool]')).forEach(operation => {
      if (operation.dataset.operationStatus !== 'committed') return;
      const tool = operation.dataset.operationTool;
      const disposition = operation.dataset.operationDisposition;
      if (counts[tool] && Object.hasOwn(counts[tool], disposition)) counts[tool][disposition] += 1;
    });
    const link = document.createElement('a');
    link.href = '/runs/' + encodeURIComponent(id);
    link.textContent = 'Open completed run';
    const linkLine = document.createElement('p');
    linkLine.append(link);
    const ledgerLine = document.createElement('p');
    ledgerLine.textContent = ['restore_snapshot', 'order_flow'].map(tool => {
      const disposition = counts[tool];
      const total = disposition.executed + disposition.reconciled;
      return 'Committed ' + tool + ': ' + total + ' (executed ' + disposition.executed + ', reconciled ' + disposition.reconciled + ')';
    }).join(' · ');
    status.textContent = '';
    status.append(linkLine, ledgerLine);
  }
  if (form) {
    const token = form.querySelector('[name=operatorToken]');
    const button = form.querySelector('button');
    const update = () => { button.disabled = form.dataset.ready !== 'true' || !token.value; };
    token.addEventListener('input', update); update();
    form.addEventListener('submit', async event => {
      event.preventDefault(); button.disabled = true;
      try {
        const values = new FormData(form);
        const response = await fetch('/api/runs', { method:'POST',
          headers:{ 'content-type':'application/json', authorization:'Bearer ' + values.get('operatorToken') },
          body:JSON.stringify({ mode:'live', scenario:values.get('scenario'), seed:Number(values.get('seed')),
            rtoMs:Number(values.get('rtoMs')), rpoSeconds:Number(values.get('rpoSeconds')) }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Request failed');
        if (status) status.textContent = 'Run accepted; starting sandbox rehearsal…';
        await watch(data.runId);
      } catch (error) { if (status) status.textContent = error.message; } finally { update(); }
    });
  }
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
    const resultStatus = button.dataset.action !== 'run'
      ? button.closest('section')?.querySelector('[data-live-status]') : status;
    button.disabled = true;
    try {
      const response = await fetch(button.dataset.endpoint, { method:'POST',
        headers:{ 'content-type':'application/json' }, body:button.dataset.payload || '{}' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Request failed');
      if (button.dataset.action === 'run') {
        if (status) status.textContent = 'Run accepted; starting sandbox rehearsal…';
        await watch(data.runId);
        await showSandboxResult(data.runId);
      }
      else if (resultStatus) {
        const problems = Array.isArray(data.problems) ? data.problems : [];
        const sentence = document.createElement('p');
        sentence.textContent = data.ok ? 'Evidence is valid.' : 'Evidence verification failed: ' + problems.slice(0, 3).join('; ');
        const list = document.createElement('ul');
        const items = data.ok ? ['Manifest and receipt identity', 'Artifact paths and hashes', 'Recorded checks and report'] : problems.slice(0, 5);
        for (const item of items) { const entry = document.createElement('li'); entry.textContent = item; list.append(entry); }
        resultStatus.replaceChildren(sentence, list);
      }
    } catch (error) { if (resultStatus) resultStatus.textContent = error.message; } finally { button.disabled = false; }
  }));
});
`;

export const TIMELINE_JS = `
document.addEventListener('DOMContentLoaded', () => {
  const list = document.querySelector('[data-run-events][data-run-id]');
  if (!list) return;
  let after = Number(list.dataset.after || 0);
  async function poll() {
    try {
      const response = await fetch('/api/runs/' + encodeURIComponent(list.dataset.runId) + '/events?after=' + after);
      if (!response.ok) return;
      const data = await response.json();
      for (const event of data.events) {
        after = event.seq;
        const item = document.createElement('tr');
        const values = [event.ts, event.kind, event.data.nodeId || '—', event.data.actor || 'workflow'];
        for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; item.append(cell); }
        list.append(item);
      }
      list.dataset.after = String(after);
    } catch { /* Polling will retry. */ }
  }
  void poll(); window.setInterval(() => void poll(), 1000);
});
`;

export const PREVIEW_JS = `
document.addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('[data-live-form]');
  const preview = document.querySelector('[data-preview]');
  if (!form || !preview) return;
  let timer;
  async function update() {
    const values = new FormData(form);
    try {
      const response = await fetch('/api/preview', { method:'POST', headers:{ 'content-type':'application/json' },
        body:JSON.stringify({ scenario:values.get('scenario'), seed:Number(values.get('seed')),
          rtoMs:Number(values.get('rtoMs')), rpoSeconds:Number(values.get('rpoSeconds')) }) });
      const data = await response.json();
      if (!response.ok) { preview.textContent = 'Preview unavailable: ' + data.error; return; }
      const list = document.createElement('dl');
      const add = (parent, key, value) => {
        const term = document.createElement('dt'); term.textContent = key; parent.append(term);
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const nested = document.createElement('dd'); const children = document.createElement('dl');
          for (const [name, child] of Object.entries(value)) add(children, name, child);
          nested.append(children); parent.append(nested); return;
        }
        const detail = document.createElement('dd');
        if (typeof value === 'string' && /(hash|digest)/i.test(key) && value.length > 32) {
          detail.title = value; detail.textContent = value.slice(0, 15) + '…' + value.slice(-12);
        } else detail.textContent = Array.isArray(value) ? value.join(', ') : String(value);
        parent.append(detail);
      };
      for (const [key, value] of Object.entries(data)) add(list, key, value);
      preview.replaceChildren(list);
    } catch { preview.textContent = 'Preview unavailable; server validation failed.'; }
  }
  form.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => void update(), 250); });
  form.addEventListener('change', () => void update());
});
`;
