import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelProvider, ModelRequest, ModelResponse, ModelUsage } from '@future-agi/omega-core';
import type { Journal } from '../journal/journal.ts';

interface ModelPrice { input: number; cachedInput: number; output: number }
interface PriceFile { models: Record<string, ModelPrice> }
export interface TokenEstimate { model: string; inputTokens: number; outputTokens: number; cachedInputTokens?: number }
export class BudgetError extends Error {
  constructor(message: string) { super(message); this.name = 'BudgetError'; }
}

const pricePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../config/prices.json');
const prices = JSON.parse(readFileSync(pricePath, 'utf8')) as PriceFile;
const WORST_CASE = { inputTokens: 8_000, outputTokens: 2_000 };

function microCost(price: ModelPrice, estimate: TokenEstimate): number {
  const cached = Math.min(estimate.cachedInputTokens ?? 0, estimate.inputTokens);
  const uncached = estimate.inputTokens - cached;
  return Math.ceil((uncached * price.input + cached * price.cachedInput + estimate.outputTokens * price.output) / 1_000_000 * 1_000_000);
}

export class BudgetMeter {
  readonly capUsdMicros: number;
  private readonly journal: Journal;
  private readonly runId?: string;
  constructor(journal: Journal, options: { capUsd?: number; env?: NodeJS.ProcessEnv; runId?: string } = {}) {
    this.journal = journal;
    this.runId = options.runId;
    const raw = options.env?.REHEARSE_BUDGET_USD ?? process.env.REHEARSE_BUDGET_USD;
    const capUsd = options.capUsd ?? (raw === undefined ? 0.5 : Number(raw));
    if (!Number.isFinite(capUsd) || capUsd < 0) throw new BudgetError('Budget cap must be a non-negative USD amount');
    this.capUsdMicros = Math.floor(capUsd * 1_000_000);
  }
  estimate(estimate: TokenEstimate): number {
    const price = prices.models[estimate.model.split(':').at(-1) ?? estimate.model];
    if (!price) throw new BudgetError(`No price is configured for model ${estimate.model}`);
    if (![estimate.inputTokens, estimate.outputTokens, estimate.cachedInputTokens ?? 0].every((n) => Number.isSafeInteger(n) && n >= 0)) {
      throw new BudgetError('Token estimates must be non-negative safe integers');
    }
    return microCost(price, estimate);
  }
  ensureCanSpend(estimate: TokenEstimate): void {
    const estimatedCost = this.estimate(estimate);
    const runScoped = process.env.REHEARSE_BUDGET_SCOPE === 'run' && this.runId !== undefined;
    const spent = runScoped
      ? this.journal.totalSpendUsdMicros({ runId: this.runId }) : this.journal.totalSpendUsdMicros();
    if (spent + estimatedCost > this.capUsdMicros) {
      throw new BudgetError(`The ${runScoped ? 'run' : 'journal-wide'} model spend cap would be exceeded`);
    }
  }
  recordCost(runId: string, source: string, model: string, costUsdMicros: number): void {
    if (!Number.isSafeInteger(costUsdMicros) || costUsdMicros < 0) throw new BudgetError('Cost must be a non-negative safe integer');
    this.journal.recordSpend({ runId, source, model, inputTokens: 0, outputTokens: 0, costUsdMicros });
  }
  recordActual(runId: string, source: string, model: string, usage?: ModelResponse['usage']): void {
    const inputTokens = usage?.inputTokens ?? WORST_CASE.inputTokens;
    const outputTokens = usage?.outputTokens ?? WORST_CASE.outputTokens;
    const actual: ModelUsage = usage ?? {};
    const costUsdMicros = this.estimate({ model, inputTokens, outputTokens, cachedInputTokens: actual.cacheReadInputTokens ?? 0 });
    this.journal.recordSpend({ runId, source, model, inputTokens, outputTokens, costUsdMicros });
  }
}

function estimateInput(request: ModelRequest): number {
  return Math.max(1, Math.ceil(JSON.stringify(request.messages).length / 4));
}

export function meterProvider(inner: ModelProvider, meter: BudgetMeter, runId: string, source = 'omega'): ModelProvider {
  return {
    id: inner.id,
    supports: inner.supports,
    async generate(request): Promise<ModelResponse> {
      const inputTokens = estimateInput(request);
      const outputTokens = request.maxOutputTokens ?? 2_000;
      meter.ensureCanSpend({ model: inner.id, inputTokens, outputTokens });
      const response = await inner.generate(request);
      meter.recordActual(runId, source, inner.id, response.usage);
      return response;
    },
  };
}
