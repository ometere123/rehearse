export function budgetStatus(
  ledgerText: string,
  cap: number,
  budget: number,
): { allowed: boolean; spent: number; reason: string };
export function redactText(text: string, env?: Record<string, string | undefined>): string;
export function parseResult(text: string): {
  sessionId: string;
  outcome: string;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  tools: unknown[];
  finalText: string;
  result: Record<string, unknown>;
};
export function parseResultIfValid(text: string): ReturnType<typeof parseResult> | null;
export function changedFiles(before: Map<string, string | null>, after: Map<string, string | null>): string[];
