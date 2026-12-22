import { page } from './shared.ts';

export function docsView(): string {
  const content = `<section><h2>Install and serve</h2><p>Requires Node.js 22.18 or newer.</p>
    <pre>npm ci\nnpm run build\nnpm start</pre>
    <p>Use <code>rehearse serve --host 127.0.0.1 --port 3000</code> to select the address;
    PORT supplies the default port. <code>--public</code> or <code>REHEARSE_PUBLIC=1</code>
    disables live runs and operator input.</p></section>
    <section><h2>CLI reference</h2><pre>rehearse --help
rehearse fixtures --scenario S0 --seed 1 --out &lt;dir&gt;
rehearse start --scenario S0 --seed 1 --mode local
rehearse status &lt;runId&gt;
rehearse resume &lt;runId&gt;
rehearse report &lt;runId&gt;
rehearse export &lt;runId&gt; --out &lt;dir&gt;
rehearse verify &lt;dir&gt;
rehearse shift --hours 1 --interval-min 10 --out &lt;dir&gt; --mode local</pre></section>
    <section><h2>HTTP API</h2><p>POST /api/preview and /api/runs accept scenario, seed and bounded RTO/RPO;
    runs additionally accept mode. GET /api/runs/:id, /events?after=seq, /report and /receipt read results.
    The judge uses POST /api/judge/verify, /tamper and /run. POST requests require same-origin headers.
    Live runs require operator authorization. A configured read key restricts reads.</p></section>
    <section><h2>Manifest and recovery spec</h2><p>Exported manifest version 1 records run ID, spec hash,
    mode, revision, graph version and each artifact path, SHA-256 and byte count. The receipt binds the manifest
    and summarizes checks. The strict RecoverySpec includes service, scenario, snapshot and backup digest,
    expected business state, objectives, allowed operations, deadline, attempts and policy hash.</p></section>
    <section><h2>Safety</h2><p>Fixtures and targets are synthetic. Paths are confined; the browser cannot
    choose arbitrary target paths. Unknown evidence is not success. Public mode is not authentication and does
    not replace deployment-level access controls.</p></section>
    <section><h2>Reproducibility and limitations</h2><p>Local fixtures use a seed and fixed reference clock.
    Runs still record time-dependent measurements and journal events. Hashes show integrity only; they do not
    establish independent truth or prove production recovery. The published receipt digest in git history is the
    trust anchor for recorded bundles; use <code>rehearse verify &lt;dir&gt; --receipt-digest sha256:…</code> to
    compare against a digest obtained independently.</p></section>
    <section><h2>Tools</h2><p>Omega runs the workflow; Tirion can propose a narrow repair; SonarQube evaluates
    the candidate quality gate. Claude Code supervised development. Local deterministic rehearsals make no paid
    model calls; missing live-tool or gate results remain unknown.</p></section>`;
  return page('Documentation', 'LOCAL DETERMINISTIC TEST · synthetic workloads', content, false, '/docs');
}
