// Loads the knowledge base from disk and turns it into citable chunks.
// In production this would sit on a document store + vector index fed by the
// dealer CRM, DMS inventory feed, OEM offer feeds and the ad platforms.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Audience,
  BrainSnapshot,
  Channel,
  ChannelSpec,
  ComplianceRule,
  InventoryItem,
  KnowledgeChunk,
  Learning,
  Offer,
} from "../../shared/types";

const here = path.dirname(fileURLToPath(import.meta.url));
export const KB_DIR = process.env.AD_ENGINE_KB_DIR ?? path.resolve(here, "../../knowledge-base");

/** Fixed demo date so the seeded offers stay valid. Override with AD_ENGINE_TODAY=YYYY-MM-DD. */
export const TODAY = process.env.AD_ENGINE_TODAY ?? "2026-12-07";

const learningsFile = () => path.join(KB_DIR, "learnings.json");
const seedFile = () => path.join(KB_DIR, "learnings.seed.json");

const readJson = <T>(name: string): T => JSON.parse(fs.readFileSync(path.join(KB_DIR, name), "utf8")) as T;

export function readLearnings(): Learning[] {
  if (!fs.existsSync(learningsFile())) fs.copyFileSync(seedFile(), learningsFile());
  return JSON.parse(fs.readFileSync(learningsFile(), "utf8")) as Learning[];
}

/** The write-back half of the loop: results from live ads become knowledge. */
export function appendLearnings(newOnes: Learning[]): void {
  const all = [...readLearnings(), ...newOnes];
  fs.writeFileSync(learningsFile(), JSON.stringify(all, null, 2) + "\n");
}

export function resetLearnings(): void {
  fs.copyFileSync(seedFile(), learningsFile());
}

export function isOfferActive(offer: Offer, today = TODAY): boolean {
  return offer.validFrom <= today && today <= offer.validTo;
}

export function loadBrain(): BrainSnapshot {
  const brandMarkdown = fs.readFileSync(path.join(KB_DIR, "brand.md"), "utf8");
  const inventory = readJson<InventoryItem[]>("inventory.json");
  const offers = readJson<Offer[]>("offers.json");
  const audiences = readJson<Audience[]>("audiences.json");
  const channels = readJson<Record<Channel, ChannelSpec>>("channels.json");
  const rules = readJson<{ rules: ComplianceRule[] }>("compliance.json").rules;
  const learnings = readLearnings();

  const chunks: KnowledgeChunk[] = [];

  // brand.md -> one chunk per "## " section
  for (const section of brandMarkdown.split(/\n(?=## )/).slice(1)) {
    const [heading, ...body] = section.split("\n");
    const title = heading.replace(/^##\s*/, "").trim();
    chunks.push({
      id: `brand:${title.toLowerCase().replace(/[^a-z]+/g, "-")}`,
      source: "brand.md",
      kind: "brand",
      title: `Brand: ${title}`,
      text: body.join("\n").trim(),
    });
  }

  for (const o of offers) {
    const status = isOfferActive(o) ? "ACTIVE" : `NOT ACTIVE on ${TODAY}`;
    const models = o.modelIds.length ? o.modelIds.join(", ") : "all units";
    const terms =
      o.type === "financing" ? `${o.apr}% APR for ${o.termMonths} months` : `$${o.amount}`;
    chunks.push({
      id: `offer:${o.id}`,
      source: "offers.json",
      kind: "offer",
      title: o.title,
      text: `${o.title}. Type: ${o.type}. Terms: ${terms}. Models: ${models}. Valid ${o.validFrom} to ${o.validTo} (${status}). Disclaimer: "${o.disclaimer}" Short disclaimer: "${o.shortDisclaimer}"`,
    });
  }

  for (const i of inventory) {
    chunks.push({
      id: `inventory:${i.id}`,
      source: "inventory.json",
      kind: "inventory",
      title: i.model,
      text: `${i.model} (${i.category}). MSRP $${i.msrp.toLocaleString("en-US")}. In stock: ${i.inStock}. Highlights: ${i.highlights.join("; ")}. Good for: ${i.useCases.join(", ")}.`,
    });
  }

  for (const a of audiences) {
    chunks.push({
      id: `audience:${a.id}`,
      source: "audiences.json",
      kind: "audience",
      title: a.name,
      text: `${a.name}. Who: ${a.definition} Motivations: ${a.motivations.join("; ")}. Objections: ${a.objections.join("; ")}. Their words: ${a.keywords.join(", ")}.`,
    });
  }

  for (const [id, c] of Object.entries(channels)) {
    chunks.push({
      id: `channel:${id}`,
      source: "channels.json",
      kind: "channel",
      title: c.label,
      text: `${c.label}. Headline max ${c.headlineMax} chars. ${c.primaryTextMax ? `Primary text max ${c.primaryTextMax} chars (truncated after ${c.primaryTextTruncateAt}). ` : "No primary text. "}Description max ${c.descriptionMax} chars. CTAs: ${c.ctas.join(", ")}. ${c.notes}`,
    });
  }

  for (const r of rules) {
    const extra = [
      r.phrases && `Banned: ${r.phrases.join(", ")}.`,
      r.text && `Required text: "${r.text}"`,
      r.categories && `Applies to: ${r.categories.join(", ")}.`,
    ]
      .filter(Boolean)
      .join(" ");
    chunks.push({
      id: `compliance:${r.id}`,
      source: "compliance.json",
      kind: "compliance",
      title: `${r.id} ${r.name}`,
      text: `${r.description} ${extra}`.trim(),
    });
  }

  for (const l of learnings) {
    chunks.push({
      id: `learning:${l.id}`,
      source: "learnings.json",
      kind: "learning",
      title: `Learning (round ${l.round})`,
      text: `${l.insight} Evidence: ${l.evidence}`,
    });
  }

  return { brandMarkdown, inventory, offers, audiences, channels, rules, learnings, chunks, today: TODAY };
}
