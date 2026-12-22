export function collectSonarData(token: string, projectKey: string, fetchImpl?: typeof fetch): Promise<{
  revision: string;
  gate: { status: string; conditions: Array<Record<string, unknown>> };
  issues: Array<Record<string, unknown>>;
}>;

export function formatSonarBrief(input: {
  revision: string;
  gate: {
    status: string;
    conditions: Array<Record<string, unknown>>;
  };
  issues: Array<Record<string, unknown>>;
}): string;
