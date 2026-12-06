// Small BM25 retriever over knowledge chunks. Good enough for a few dozen
// chunks; swap for embeddings + a vector store (pgvector, etc.) at real scale.
// The interface (query -> ranked chunk ids) stays the same.

import type { BrainSnapshot, KnowledgeChunk } from "../../shared/types";

const STOP = new Set("a an and the of to for on in with is are be by at or from this that our your we you it as".split(" "));

export const tokenize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9% ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));

export function rank(chunks: KnowledgeChunk[], query: string, k = 8): KnowledgeChunk[] {
  const docs = chunks.map((c) => tokenize(`${c.title} ${c.text}`));
  const avgLen = docs.reduce((s, d) => s + d.length, 0) / Math.max(docs.length, 1);
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);

  const q = tokenize(query);
  const k1 = 1.4;
  const b = 0.75;
  const scored = chunks.map((chunk, i) => {
    const d = docs[i];
    let score = 0;
    for (const term of q) {
      const tf = d.filter((t) => t === term).length;
      if (!tf) continue;
      const idf = Math.log(1 + (chunks.length - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.length) / avgLen)));
    }
    return { chunk, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((s) => s.chunk);
}

export interface Context {
  chunks: KnowledgeChunk[];
  text: string;
}

/**
 * Build the grounding context for an agent: always-on chunks (brand, rules,
 * learnings) + chunks pinned by id + the best BM25 matches for the query.
 */
export function buildContext(
  brain: BrainSnapshot,
  opts: { query: string; pinIds?: string[]; k?: number },
): Context {
  const alwaysKinds = new Set(["brand", "compliance", "learning"]);
  const picked = new Map<string, KnowledgeChunk>();
  for (const c of brain.chunks) if (alwaysKinds.has(c.kind)) picked.set(c.id, c);
  for (const id of opts.pinIds ?? []) {
    const c = brain.chunks.find((x) => x.id === id);
    if (c) picked.set(c.id, c);
  }
  for (const c of rank(brain.chunks, opts.query, opts.k ?? 8)) picked.set(c.id, c);

  const chunks = [...picked.values()];
  const text = chunks.map((c) => `[${c.id}] ${c.title}\n${c.text}`).join("\n\n");
  return { chunks, text };
}
