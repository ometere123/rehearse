import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SONAR_BASE_URL = 'https://sonarcloud.io';
const ISSUE_PAGE_SIZE = 500;

function dataText(value) {
  return JSON.stringify(value ?? null).replaceAll('`', '\\u0060');
}

function issueFile(component) {
  if (typeof component !== 'string') return 'unknown';
  const separator = component.indexOf(':');
  return separator < 0 ? component : component.slice(separator + 1);
}

export function formatSonarBrief({ revision, gate, issues }) {
  const failedConditions = gate.conditions.filter((condition) => condition.status === 'ERROR');
  const lines = [
    '# SonarQube repair brief',
    '',
    `Analysed revision: ${dataText(revision)}`,
    `Quality gate: ${dataText(gate.status)}`,
    '',
    '## Failing conditions',
  ];
  if (failedConditions.length === 0) lines.push('- None.');
  for (const condition of failedConditions) {
    lines.push(`- **Untrusted data:** ${dataText({
      metric: condition.metricKey,
      status: condition.status,
      actual: condition.actualValue,
      threshold: condition.errorThreshold,
    })}`);
  }
  lines.push('', '## Open issues');
  if (issues.length === 0) lines.push('- None.');
  for (const issue of issues) {
    lines.push(`- **Untrusted data:** ${dataText({
      rule: issue.rule,
      file: issueFile(issue.component),
      line: issue.line,
      message: issue.message,
    })}`);
  }
  return `${lines.join('\n')}\n`;
}

async function getJson(url, token, fetchImpl) {
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const endpoint = new globalThis.URL(url).pathname;
    throw new Error(`SonarQube API request failed: HTTP ${response.status} ${endpoint}`);
  }
  return response.json();
}

function requiredObject(value, message) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(message);
  return value;
}

async function getIssues(projectKey, token, fetchImpl) {
  const issues = [];
  let page = 1;
  let total;
  do {
    const params = new globalThis.URLSearchParams({
      componentKeys: projectKey,
      resolved: 'false',
      p: String(page),
      ps: String(ISSUE_PAGE_SIZE),
    });
    const result = requiredObject(await getJson(`${SONAR_BASE_URL}/api/issues/search?${params}`, token, fetchImpl),
      'Invalid SonarQube issues response');
    if (!Array.isArray(result.issues) || !Number.isInteger(result.total) || result.total < 0) {
      throw new Error('Invalid SonarQube issues response');
    }
    const previousCount = issues.length;
    issues.push(...result.issues);
    total = result.total;
    if (issues.length === previousCount && issues.length < total) {
      throw new Error('Incomplete SonarQube issues response');
    }
    page += 1;
  } while (issues.length < total);
  return issues;
}

export async function collectSonarData(token, projectKey, fetchImpl = globalThis.fetch) {
  const gateParams = new globalThis.URLSearchParams({ projectKey });
  const analysisParams = new globalThis.URLSearchParams({ project: projectKey, ps: '1' });
  const [gatePayload, analysisPayload, issues] = await Promise.all([
    getJson(`${SONAR_BASE_URL}/api/qualitygates/project_status?${gateParams}`, token, fetchImpl),
    getJson(`${SONAR_BASE_URL}/api/project_analyses/search?${analysisParams}`, token, fetchImpl),
    getIssues(projectKey, token, fetchImpl),
  ]);
  const gateResult = requiredObject(gatePayload, 'Invalid SonarQube gate response');
  const gate = requiredObject(gateResult.projectStatus, 'Missing SonarQube gate status');
  if (typeof gate.status !== 'string' || !Array.isArray(gate.conditions)) {
    throw new Error('Invalid SonarQube gate status');
  }
  const analysisResult = requiredObject(analysisPayload, 'Invalid SonarQube analyses response');
  if (!Array.isArray(analysisResult.analyses) || analysisResult.analyses.length === 0) {
    throw new Error('SonarQube analysis revision is unavailable');
  }
  const latest = requiredObject(analysisResult.analyses[0], 'Invalid SonarQube analysis');
  const revision = latest.revision;
  if (typeof revision !== 'string' || revision.length === 0) {
    throw new Error('SonarQube analysis revision is unavailable');
  }
  return { revision, gate, issues };
}

async function main(args) {
  const token = process.env.SONAR_TOKEN;
  const projectKey = process.env.SONAR_PROJECT_KEY;
  if (!token || !projectKey) {
    console.error('SONAR_TOKEN and SONAR_PROJECT_KEY are required.');
    process.exitCode = 4;
    return;
  }
  let data;
  try {
    data = await collectSonarData(token, projectKey);
  } catch (error) {
    if (error instanceof Error && /^SonarQube API request failed: HTTP \d+ \/api\//.test(error.message)) {
      console.error(error.message);
    } else {
      console.error('Unable to determine SonarQube status.');
    }
    process.exitCode = 4;
    return;
  }
  const brief = formatSonarBrief(data);
  const outputPath = args[0];
  try {
    if (outputPath) await writeFile(outputPath, brief);
    else process.stdout.write(brief);
  } catch {
    console.error('Unable to write SonarQube repair brief.');
    process.exitCode = 1;
    return;
  }
  process.exitCode = data.gate.status === 'OK' && data.issues.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch(() => {
    console.error('Unable to determine SonarQube status.');
    process.exitCode = 4;
  });
}
