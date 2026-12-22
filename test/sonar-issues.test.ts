import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectSonarData, formatSonarBrief } from '../scripts/sonar-issues.mjs';

test('requests Sonar APIs with endpoint-specific exact query parameters', async () => {
  const requests: URL[] = [];
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    requests.push(url);
    if (url.pathname.endsWith('/qualitygates/project_status')) {
      return Response.json({ projectStatus: { status: 'OK', conditions: [] } });
    }
    if (url.pathname.endsWith('/project_analyses/search')) {
      return Response.json({ analyses: [{ revision: 'abc123' }] });
    }
    return Response.json({ issues: [], total: 0 });
  };
  await collectSonarData('secret-token', 'project-key', fetchImpl);
  const parameters = requests.map((url) => [url.pathname, [...url.searchParams.entries()]]);
  assert.deepEqual(parameters, [
    ['/api/qualitygates/project_status', [['projectKey', 'project-key']]],
    ['/api/project_analyses/search', [['project', 'project-key'], ['ps', '1']]],
    ['/api/issues/search', [['componentKeys', 'project-key'], ['resolved', 'false'], ['p', '1'], ['ps', '500']]],
  ]);
});

test('formats revision, failing gate conditions, and untrusted issue data', () => {
  const brief = formatSonarBrief({
    revision: 'abc123',
    gate: {
      status: 'ERROR',
      conditions: [
        { metricKey: 'new_reliability_rating', status: 'ERROR', actualValue: 'C', errorThreshold: 'A' },
        { metricKey: 'coverage', status: 'OK', actualValue: '90', errorThreshold: '80' },
      ],
    },
    issues: [{
      rule: 'typescript:S2871',
      component: 'project:src/domain/canonical.ts',
      line: 25,
      message: 'A `hostile` message',
    }],
  });
  assert.match(brief, /Analysed revision: "abc123"/);
  assert.match(brief, /new_reliability_rating/);
  assert.doesNotMatch(brief, /coverage/);
  assert.match(brief, /\*\*Untrusted data:\*\*/);
  assert.match(brief, /"rule":"typescript:S2871","file":"src\/domain\/canonical.ts","line":25/);
  assert.ok(brief.includes(String.raw`A \u0060hostile\u0060 message`));
});

test('formats a clean gate with no open issues', () => {
  const brief = formatSonarBrief({ revision: 'abc123', gate: { status: 'OK', conditions: [] }, issues: [] });
  assert.match(brief, /Quality gate: "OK"/);
  assert.match(brief, /Failing conditions\n- None\./);
  assert.match(brief, /Open issues\n- None\./);
});
