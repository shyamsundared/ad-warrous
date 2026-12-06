// Compliance agent = deterministic rules (parameters come from the knowledge
// base) + an LLM brand-voice judge. Rules are the hard gate: an LLM never gets
// to decide whether a legal disclaimer is present.

import { z } from "zod";
import type {
  BrainSnapshot,
  CampaignPlan,
  ComplianceIssue,
  ComplianceReport,
  CreativeCopy,
} from "../../shared/types";
import { isOfferActive } from "../brain/brain";
import type { LLM } from "../llm/llm";
import { copyText, mentionedModels } from "./features";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const rule = (brain: BrainSnapshot, id: string) => brain.rules.find((r) => r.id === id);

export function checkRules(copy: CreativeCopy, brain: BrainSnapshot, plan: CampaignPlan): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const err = (ruleId: string, message: string) => issues.push({ ruleId, severity: "error", message });
  const warn = (ruleId: string, message: string) => issues.push({ ruleId, severity: "warning", message });

  const spec = brain.channels[copy.channel];
  const text = copyText(copy);
  const lower = text.toLowerCase();
  const offer = brain.offers.find((o) => o.id === plan.offerId);

  // R1 channel limits
  if (copy.headline.length > spec.headlineMax)
    err("R1", `Headline is ${copy.headline.length} chars; ${spec.label} allows ${spec.headlineMax}.`);
  if (copy.description.length > spec.descriptionMax)
    err("R1", `Description is ${copy.description.length} chars; limit is ${spec.descriptionMax}.`);
  if (spec.primaryTextMax === 0 && copy.primaryText.trim())
    err("R1", `${spec.label} has no primary text field.`);
  if (spec.primaryTextMax > 0 && copy.primaryText.length > spec.primaryTextMax)
    err("R1", `Primary text is ${copy.primaryText.length} chars; limit is ${spec.primaryTextMax}.`);
  else if (spec.primaryTextTruncateAt > 0 && copy.primaryText.length > spec.primaryTextTruncateAt)
    warn("R1", `Primary text is ${copy.primaryText.length} chars; the feed cuts it at ${spec.primaryTextTruncateAt}.`);
  if (!spec.ctas.includes(copy.cta)) warn("R1", `CTA "${copy.cta}" isn't one of ${spec.ctas.join(", ")}.`);

  // R2 offer disclaimer
  const r2 = rule(brain, "R2");
  const financingWords = (r2?.triggers ?? []).some((t) =>
    /^\w/.test(t) ? new RegExp(`\\b${t.replace(/[^\w ]/g, "\\$&")}\\b`).test(lower) : lower.includes(t),
  );
  const offerFigures = offer
    ? [offer.apr != null ? `${offer.apr}%` : null, offer.amount != null ? `$${offer.amount}` : null].filter(
        (x): x is string => !!x,
      )
    : [];
  const claimsOffer = financingWords || offerFigures.some((f) => lower.replace(/,/g, "").includes(f));
  if (claimsOffer) {
    if (!offer) err("R2", "Copy makes an offer claim but the plan has no offer.");
    else if (financingWords && offer.type !== "financing")
      err("R2", `Copy talks about financing but the offer "${offer.title}" is not a financing offer.`);
    else {
      const required = copy.channel === "meta" ? offer.disclaimer : offer.shortDisclaimer;
      if (!norm(copy.disclaimer).includes(norm(required)))
        err("R2", `Offer claim without the required disclaimer: "${required}"`);
    }
  }

  // R3 price / rate accuracy
  const active = brain.offers.filter((o) => isOfferActive(o, brain.today));
  const allowedDollars = new Set<number>([
    ...active.map((o) => o.amount).filter((x): x is number => x != null),
    ...brain.inventory.map((i) => i.msrp),
  ]);
  const allowedRates = new Set(active.map((o) => o.apr).filter((x): x is number => x != null));
  for (const m of text.matchAll(/\$\s?([\d,]+(?:\.\d{1,2})?)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!allowedDollars.has(n)) err("R3", `"${m[0]}" doesn't match any active offer or MSRP.`);
  }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) {
    if (!allowedRates.has(Number(m[1]))) err("R3", `"${m[0]}" doesn't match any active financing rate.`);
  }

  // R4 active offer
  if (offer && !isOfferActive(offer, brain.today))
    err("R4", `Offer "${offer.title}" is not active on ${brain.today} (valid ${offer.validFrom} to ${offer.validTo}).`);

  // R5 banned phrases
  for (const p of rule(brain, "R5")?.phrases ?? []) {
    if (lower.includes(p)) err("R5", `Banned phrase: "${p}".`);
  }

  // R6 off-road safety line
  const r6 = rule(brain, "R6");
  if (r6?.text) {
    const named = mentionedModels(text, brain.inventory);
    const featured = named.length ? named : brain.inventory.filter((i) => plan.modelIds.includes(i.id));
    const needsSafety =
      featured.some((i) => r6.categories?.includes(i.category)) || /\b(atv|utv|side-by-side)\b/i.test(text);
    if (needsSafety && !norm(copy.disclaimer).includes(norm(r6.text)))
      err("R6", `ATV / side-by-side ad is missing the safety line: "${r6.text}"`);
  }

  // R7 in stock
  for (const i of mentionedModels(text, brain.inventory)) {
    if (i.inStock <= 0) err("R7", `${i.model} is out of stock.`);
  }

  // R8 grounding
  const known = new Set(brain.chunks.map((c) => c.id));
  if (!copy.citations.length) err("R8", "No knowledge-base citations.");
  const unknown = copy.citations.filter((c) => !known.has(c));
  if (unknown.length) warn("R8", `Cites unknown sources: ${unknown.join(", ")}.`);

  // Brand guide hard checks (brand.md "Don't" list)
  if ((text.match(/!/g) ?? []).length > 1) warn("BRAND", "More than one exclamation mark.");
  const modelTokens = new Set(brain.inventory.flatMap((i) => i.model.split(" ")));
  const caps = (text.match(/\b[A-Z]{4,}\b/g) ?? []).filter((w) => !modelTokens.has(w) && w !== "APR");
  if (caps.length) warn("BRAND", `ALL-CAPS words: ${caps.join(", ")}.`);

  return issues;
}

const BrandJudgement = z.object({
  score: z.number().describe("0-100 fit with the brand voice"),
  notes: z.string().describe("One or two sentences: what fits, what to fix"),
});

function mockBrandJudge(copy: CreativeCopy, issues: ComplianceIssue[]) {
  const text = copyText(copy);
  let score = 86;
  const notes: string[] = [];
  if (/\d/.test(text)) score += 4;
  else {
    score -= 8;
    notes.push("No concrete detail (price, date or spec).");
  }
  if (issues.some((i) => i.ruleId === "R5")) {
    score -= 30;
    notes.push("Uses a phrase the brand guide forbids.");
  }
  if (issues.some((i) => i.ruleId === "BRAND")) {
    score -= 12;
    notes.push("Tone is louder than the guide allows.");
  }
  if (copy.headline.endsWith("?")) score -= 3;
  if (!notes.length) notes.push("Plain-spoken, concrete and on-voice.");
  return { score: Math.max(0, Math.min(100, score)), notes: notes.join(" ") };
}

export async function checkCreative(
  copy: CreativeCopy,
  brain: BrainSnapshot,
  plan: CampaignPlan,
  llm: LLM | null,
): Promise<ComplianceReport> {
  const issues = checkRules(copy, brain, plan);
  const brandSections = brain.chunks.filter((c) => c.kind === "brand").map((c) => `${c.title}\n${c.text}`);
  const judged = llm
    ? await llm.structured({
        schema: BrandJudgement,
        effort: "low",
        system:
          "You review ad copy against a dealership's brand guide. Score 0-100 for voice fit only (legal checks are done elsewhere). Be strict: 85+ means ready to ship.",
        prompt: `Brand guide:\n${brandSections.join("\n\n")}\n\nAd (${copy.channel}):\nHeadline: ${copy.headline}\nPrimary text: ${copy.primaryText || "(none)"}\nDescription: ${copy.description}\nCTA: ${copy.cta}`,
      })
    : mockBrandJudge(copy, issues);

  if (judged.score < 60) issues.push({ ruleId: "BRAND", severity: "warning", message: `Brand score ${judged.score}: ${judged.notes}` });
  return {
    passed: !issues.some((i) => i.severity === "error"),
    issues,
    brandScore: Math.round(judged.score),
    brandNotes: judged.notes,
  };
}
