// Gemini provider (works on the free tier). Same contract as the Claude
// provider: prompt in, JSON validated against a Zod schema out.
//
// Free-tier quotas are small and per project, so calls go through a small
// concurrency limiter and 429 / 5xx responses are retried with backoff.

import { ApiError, GoogleGenAI } from "@google/genai";
import { z } from "zod";
import type { LLM, StructuredCall } from "./llm";

// gemini-2.5-flash (the old free-tier default) now routes to this model.
// For better copy try GEMINI_MODEL=gemini-3.8-flash if your project has quota for it.
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const MAX_CONCURRENCY = Math.max(1, Number(process.env.GEMINI_MAX_CONCURRENCY) || 2);
const MAX_RETRIES = 6;

let active = 0;
const queue: Array<() => void> = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENCY) await new Promise<void>((resolve) => queue.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Gemini's JSON-schema support is a subset; drop keys it doesn't need. */
function toGeminiSchema(schema: z.ZodType): unknown {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

export class GeminiLLM implements LLM {
  provider = "gemini" as const;
  private client: GoogleGenAI;

  constructor(public model: string = process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL) {
    this.client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY });
  }

  async structured<S extends z.ZodType>({ system, prompt, schema }: StructuredCall<S>): Promise<z.infer<S>> {
    const responseJsonSchema = toGeminiSchema(schema);

    for (let attempt = 0; ; attempt++) {
      try {
        const response = await limited(() =>
          this.client.models.generateContent({
            model: this.model,
            contents: prompt,
            config: {
              systemInstruction: system,
              responseMimeType: "application/json",
              responseJsonSchema,
            },
          }),
        );
        const text = response.text;
        if (!text) {
          const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason ?? "empty response";
          throw new Error(`Gemini returned no text (${reason}).`);
        }
        // Validate: the server doesn't enforce every schema keyword.
        return schema.parse(JSON.parse(text)) as z.infer<S>;
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        const retryable = status === 429 || status >= 500;
        if (!retryable || attempt >= MAX_RETRIES) {
          if (status === 429) {
            throw new Error(
              `Gemini quota exhausted for ${this.model} after ${attempt + 1} tries. Free-tier limits are per project; wait a minute, lower GEMINI_MAX_CONCURRENCY, or try another GEMINI_MODEL.`,
            );
          }
          if (status === 404) throw new Error(`Gemini model "${this.model}" not found. Set GEMINI_MODEL to a model your key can use.`);
          throw err;
        }
        // Honor "retry in 12.3s" hints when the error carries one; otherwise exponential backoff.
        const hinted = /retry in ([\d.]+)s/i.exec(err instanceof Error ? err.message : "")?.[1];
        const wait = hinted ? Number(hinted) * 1000 + 250 : Math.min(30_000, 1500 * 2 ** attempt);
        console.warn(`[gemini] ${status} on attempt ${attempt + 1}; retrying in ${(wait / 1000).toFixed(1)}s`);
        await sleep(wait);
      }
    }
  }
}
