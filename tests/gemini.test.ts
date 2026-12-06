import { ApiError } from "@google/genai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GeminiLLM } from "../server/llm/gemini";

const Schema = z.object({ score: z.number(), notes: z.string(), tags: z.array(z.enum(["a", "b"])) });

function withFakeClient(generateContent: (req: any) => Promise<any>) {
  const llm = new GeminiLLM("test-model");
  (llm as any).client = { models: { generateContent } };
  return llm;
}

describe("Gemini provider", () => {
  it("sends system prompt + JSON schema and parses the reply", async () => {
    let seen: any;
    const llm = withFakeClient(async (req) => {
      seen = req;
      return { text: JSON.stringify({ score: 91, notes: "ok", tags: ["a"] }) };
    });
    const out = await llm.structured({ system: "SYS", prompt: "PROMPT", schema: Schema });
    expect(out).toEqual({ score: 91, notes: "ok", tags: ["a"] });
    expect(seen.model).toBe("test-model");
    expect(seen.contents).toBe("PROMPT");
    expect(seen.config.systemInstruction).toBe("SYS");
    expect(seen.config.responseMimeType).toBe("application/json");
    expect(seen.config.responseJsonSchema.$schema).toBeUndefined();
    expect(seen.config.responseJsonSchema.properties.tags.items.enum).toEqual(["a", "b"]);
  });

  it("retries on 429 using the server's retry hint", async () => {
    let calls = 0;
    const llm = withFakeClient(async () => {
      if (++calls < 3) throw new ApiError({ message: "Resource exhausted. Please retry in 0.01s.", status: 429 });
      return { text: JSON.stringify({ score: 1, notes: "", tags: [] }) };
    });
    await expect(llm.structured({ system: "", prompt: "", schema: Schema })).resolves.toMatchObject({ score: 1 });
    expect(calls).toBe(3);
  });

  it("rejects replies that don't match the schema", async () => {
    const llm = withFakeClient(async () => ({ text: JSON.stringify({ score: "high" }) }));
    await expect(llm.structured({ system: "", prompt: "", schema: Schema })).rejects.toThrow();
  });

  it("explains a missing model instead of retrying", async () => {
    let calls = 0;
    const llm = withFakeClient(async () => {
      calls++;
      throw new ApiError({ message: "not found", status: 404 });
    });
    await expect(llm.structured({ system: "", prompt: "", schema: Schema })).rejects.toThrow(/GEMINI_MODEL/);
    expect(calls).toBe(1);
  });
});
