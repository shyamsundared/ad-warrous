// One narrow interface for every LLM call the agents make: "give me JSON
// matching this schema". Agents receive `LLM | null`; null means mock mode,
// where each agent falls back to its deterministic implementation.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { GeminiLLM } from "./gemini";

export interface StructuredCall<S extends z.ZodType> {
  system: string;
  prompt: string;
  schema: S;
  effort?: "low" | "medium" | "high";
}

export type Provider = "claude" | "gemini";

export interface LLM {
  provider: Provider;
  model: string;
  structured<S extends z.ZodType>(call: StructuredCall<S>): Promise<z.infer<S>>;
}

export const DEFAULT_MODEL = process.env.AD_ENGINE_MODEL ?? "claude-opus-5-5";

class ClaudeLLM implements LLM {
  provider = "claude" as const;
  private client = new Anthropic();
  constructor(public model: string) {}

  async structured<S extends z.ZodType>({ system, prompt, schema, effort = "medium" }: StructuredCall<S>) {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      // If a safety classifier declines, the API retries on a fallback model
      // inside the same call instead of failing the pipeline step.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort, format: betaZodOutputFormat(schema) },
    });
    if (response.stop_reason === "refusal") {
      throw new Error(`Model declined the request (${response.stop_details?.category ?? "unknown"}).`);
    }
    if (response.stop_reason === "max_tokens") throw new Error("Model output hit max_tokens.");
    if (response.parsed_output == null) throw new Error("Model returned no parseable output.");
    return response.parsed_output as z.infer<S>;
  }
}

/**
 * AD_ENGINE_MODE=mock | claude | gemini  -> force a provider
 * unset -> Gemini if GEMINI_API_KEY (or GOOGLE_API_KEY) is set,
 *          else Claude if ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN is set,
 *          else mock mode.
 */
export function createLLM(): LLM | null {
  const mode = process.env.AD_ENGINE_MODE;
  if (mode === "mock") return null;
  if (mode === "gemini") return new GeminiLLM();
  if (mode === "claude") return new ClaudeLLM(DEFAULT_MODEL);
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return new GeminiLLM();
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return new ClaudeLLM(DEFAULT_MODEL);
  return null;
}
