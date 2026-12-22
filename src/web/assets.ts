export const CSS = `
:root {
  color-scheme: light dark; --bg:#f4f6f8; --panel:#fff; --ink:#17212b; --muted:#536273;
  --line:#ccd4dd; --accent:#245f9e; --focus:#b54708; --pass:#187343; --failed:#a12622;
  --blocked:#92500a; font:16px/1.5 system-ui,sans-serif;
}
@media (prefers-color-scheme:dark) {
  :root { --bg:#111820; --panel:#1a2530; --ink:#edf3f8; --muted:#b3c1ce; --line:#43515e;
    --accent:#8bbcff; --focus:#ffd08a; --pass:#69d394; --failed:#ff8d86; --blocked:#f2b15f; }
}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); }
a { color:var(--accent); }
a:focus,button:focus,input:focus,select:focus,summary:focus { outline:3px solid var(--focus); outline-offset:2px; }
.skip { position:absolute; left:-10000px; }
.skip:focus { left:16px; top:16px; background:var(--panel); padding:8px; z-index:10; }
header { position:fixed; inset:0 auto 0 0; width:240px; background:#263442; color:#f1f5f9; padding:24px 16px; }
.brand { display:flex; align-items:center; gap:8px; color:inherit; font-weight:750; text-decoration:none; }
.mark { width:28px; height:28px; }
header nav { display:flex; flex-direction:column; gap:4px; margin-top:32px; }
header nav a { color:#dce7f1; padding:8px 12px; text-decoration:none; }
header nav a:hover,header nav a[aria-current=page] { background:#405163; color:white; }
.sidebar-note { position:absolute; bottom:16px; color:#c4d0da; font-size:12px; }
.navigation { display:none; }
main,footer { max-width:1152px; margin-left:240px; padding:24px 32px; }
main { min-height:85vh; }
.page-heading { display:flex; align-items:center; flex-wrap:wrap; gap:12px; }
.source { font-size:12px; color:var(--muted); border:1px solid var(--line); padding:2px 6px; }
.copy-value { background:none; border:0; padding:0; color:inherit; font-weight:inherit; text-align:left; }
.copy-value:hover { text-decoration:underline; }
.breadcrumb,.muted { color:var(--muted); }
h1 { font-size:30px; line-height:1.15; letter-spacing:-.025em; }
h2 { font-size:20px; line-height:1.25; }
p,li { max-width:78ch; }
.panel,article,details:not(.navigation) { background:var(--panel); border:1px solid var(--line); padding:16px; margin:16px 0; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); gap:16px; }
.status { display:inline-flex; align-items:center; gap:6px; font-weight:700; }
.status svg { width:12px; height:12px; flex:none; }
.status.passed { color:var(--pass); } .status.failed { color:var(--failed); }
.status.blocked { color:var(--blocked); } .status.unknown,.status.skipped { color:var(--muted); }
.status.running { color:var(--accent); }
.timeline { list-style:none; padding:0; }
.workflow-nodes { list-style:none; padding:0; }
.workflow-nodes li { border:1px solid var(--line); padding:8px 12px; margin:8px 0; }
.workflow-nodes li > span { display:block; }
.timeline li { border-left:2px solid var(--line); margin:12px 0; padding:4px 12px; }
label { display:block; margin:12px 0 4px; }
input,select,button { font:inherit; padding:8px; border:1px solid var(--line); background:var(--panel); color:var(--ink); }
input,select { width:100%; } button { cursor:pointer; background:var(--accent); color:white; font-weight:700; }
button:disabled { opacity:.6; cursor:not-allowed; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; background:var(--bg); border:1px solid var(--line); padding:12px; }
table { border-collapse:collapse; width:100%; font-variant-numeric:tabular-nums; }
th,td { text-align:left; border-bottom:1px solid var(--line); padding:8px; overflow-wrap:normal; }
	.json-value { overflow-wrap:anywhere; word-break:normal; }
th { color:var(--muted); text-transform:uppercase; font-size:12px; overflow-wrap:normal; white-space:nowrap; }
@media (min-width:960px) { .home-grid { grid-template-columns:1fr 1fr; } }
tbody tr:hover { background:var(--bg); }
.diff-added { color:var(--pass); }
.diff-removed { color:var(--failed); }
.error { border-left:4px solid var(--failed); padding:8px 12px; }
.verdict { border-left:4px solid var(--accent); }
.actions { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
[data-live-status] { white-space:pre-wrap; }
.hero { padding:24px; }
.steps { counter-reset:steps; list-style:none; padding:0; display:flex; gap:16px; }
.steps li { counter-increment:steps; flex:1; }
.steps li:before { content:counter(steps,decimal-leading-zero) ' / '; color:var(--muted); font-weight:700; }
.table-wrap { overflow-x:auto; }
@media (max-width:959px) {
  header { position:relative; width:auto; display:flex; align-items:center; justify-content:space-between; padding:12px 16px; }
  .desktop-nav,.sidebar-note { display:none; } .navigation { display:block; }
  .navigation nav { position:absolute; right:0; top:100%; z-index:3; margin:0; padding:8px; background:#263442; }
  main,footer { margin:0; padding:16px; } .steps { display:block; } .steps li { margin:8px 0; }
}
@media (max-width:640px) {
  table,thead,tbody,tr,th,td { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); }
  tr { border:1px solid var(--line); margin:12px 0; padding:8px; }
  td { border:0; padding:4px; } td:before { content:attr(data-label) ': '; font-weight:700; }
  .workflow-nodes li { padding:8px; }
}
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
      else if (status) {
        const groups = ['Manifest and receipt identity', 'Artifact paths, sizes and hashes', 'Spec and canonical data',
          'Timeline and checkpoints', 'Effects and verdict consistency'];
        const detail = data.ok ? 'covered by successful verification' : 'not independently determined';
        status.textContent = (data.ok ? 'Verification passed. ' : 'Verification rejected. ') + JSON.stringify(data) +
          '\\n' + groups.map(group => group + ': ' + detail).join('\\n');
      }
    } catch (error) { if (status) status.textContent = error.message; } finally { button.disabled = false; }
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
        const item = document.createElement('li');
        item.textContent = event.kind + ' · ' + (event.data.actor || event.data.nodeId || 'workflow') + ' · ' + event.ts;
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
      preview.textContent = response.ok ? JSON.stringify(data, null, 2) : 'Preview unavailable: ' + data.error;
    } catch { preview.textContent = 'Preview unavailable; server validation failed.'; }
  }
  form.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => void update(), 250); });
  form.addEventListener('change', () => void update());
});
`;
