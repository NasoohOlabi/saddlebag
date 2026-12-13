import { z } from "zod";
import type { ModelChoice } from "./agent-models.ts";

// Standard USD per million tokens, including the default 30-minute cache writes.
// https://developers.openai.com/api/docs/pricing
const rates = {
  "gpt-6-luna": { input: 0.10, cached: 0.01, write: 0.125, output: 0.50 },
  "gpt-6.2-sol": { input: 2, cached: 0.10, write: 2.50, output: 10 },
};

const tokens = z.number().int().nonnegative();
const usage = z.object({
  input_tokens: tokens,
  output_tokens: tokens,
  input_tokens_details: z.object({
    cached_tokens: tokens.optional(),
    cache_write_tokens: tokens.optional(),
    cache_write_tokens_details: z.object({ ttl_12h_tokens: tokens.optional() }).nullish(),
  }).nullish(),
});

export type MessageCost = {
  model: ModelChoice["model"];
  requests: number;
  input: number;
  cached: number;
  writes: number;
  output: number;
  audioSeconds?: number;
  usd: number;
  partial: boolean;
};

export function newCost(model: ModelChoice["model"]): MessageCost {
  return { model, requests: 0, input: 0, cached: 0, writes: 0, output: 0, usd: 0, partial: false };
}

export function countResponse(cost: MessageCost, raw: unknown) {
  cost.requests++;
  const parsed = usage.safeParse(raw);
  if (!parsed.success) {
    cost.partial = true;
    return;
  }
  const { input_tokens: input, output_tokens: output, input_tokens_details: details } = parsed.data;
  const cached = details?.cached_tokens ?? 0;
  const writes = details?.cache_write_tokens ?? 0;
  const longWrites = details?.cache_write_tokens_details?.ttl_12h_tokens ?? 0;
  if (cached + writes > input || longWrites > writes) {
    cost.partial = true;
    return;
  }
  const rate = rates[cost.model];
  const longContext = input > 272_000;
  const inputCost = (input - cached - writes) * rate.input + cached * rate.cached + (writes + longWrites) * rate.write;
  const outputCost = output * rate.output;
  cost.input += input;
  cost.output += output;
  cost.cached += cached;
  cost.writes += writes;
  cost.usd += (inputCost * (longContext ? 2 : 1) + outputCost * (longContext ? 1.5 : 1)) / 1_000_000;
}

export function countAudio(cost: MessageCost, raw: unknown) {
  const seconds = z.number().nonnegative();
  const result = z.object({
    duration: seconds.optional(),
    usage: z.object({ seconds: seconds.optional() }).nullish(),
  }).safeParse(raw);
  const duration = result.data?.usage?.seconds ?? result.data?.duration;
  if (duration === undefined) {
    cost.partial = true;
    return;
  }
  cost.audioSeconds = duration;
  cost.usd += duration * 0.0045 / 60;
}
