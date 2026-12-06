// Offline creative generator + rule-based fixer used when no API key is set.
//
// The generator builds copy from knowledge-base facts and applies past
// learnings, the same job the LLM does. On the first pass it deliberately
// makes the kinds of mistakes a real model makes (a banned phrase, a missing
// safety line, an over-long headline) so the compliance -> revision loop is
// visible in the demo. Those spots are marked PLANTED below.

import type {
  BrainSnapshot,
  CampaignPlan,
  Channel,
  ComplianceIssue,
  CopyFeature,
  CreativeCopy,
  InventoryItem,
  Offer,
} from "../../shared/types";
import { shortName } from "./features";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fit = (cands: string[], max: number) => cands.find((c) => c.length <= max) ?? cands[cands.length - 1];
const deadline = (o: Offer) =>
  new Date(`${o.validTo}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function offerPhrase(o: Offer) {
  if (o.type === "financing") return `${o.apr}% APR for ${o.termMonths} months`;
  if (o.type === "rebate") return `$${o.amount} off`;
  return `$${o.amount}`;
}
function offerShort(o: Offer) {
  if (o.type === "financing") return `${o.apr}% APR`;
  if (o.type === "rebate") return `$${o.amount} rebate`;
  return `$${o.amount} winterization`;
}

export function needsSafety(brain: BrainSnapshot, model?: InventoryItem) {
  const r6 = brain.rules.find((r) => r.id === "R6");
  return !!model && !!r6?.categories?.includes(model.category);
}

export function requiredDisclaimer(brain: BrainSnapshot, offer: Offer, channel: Channel, model?: InventoryItem) {
  const base = channel === "meta" ? offer.disclaimer : offer.shortDisclaimer;
  const safety = brain.rules.find((r) => r.id === "R6")?.text ?? "";
  return needsSafety(brain, model) ? `${base} ${safety}` : base;
}

function prefsFrom(brain: BrainSnapshot) {
  const latest = (f: CopyFeature) => [...brain.learnings].reverse().find((l) => l.feature === f)?.direction;
  return {
    price: latest("states_price_or_rate") === "positive",
    urgency: latest("urgency") === "positive",
    noQuestion: latest("question_hook") === "negative",
    short: latest("long_primary_text") === "negative",
    model: latest("names_model") === "positive",
  };
}

interface Sentence {
  text: string;
  priority?: number; // higher = kept first when space is tight (learnings raise it)
}

/** Join sentences in their original order, under max chars, highest priority first. */
function assemble(sentences: Sentence[], max: number) {
  const chosen = new Set<Sentence>();
  let len = 0;
  const byPriority = sentences.map((s, i) => ({ s, i })).sort((a, b) => (b.s.priority ?? 0) - (a.s.priority ?? 0) || a.i - b.i);
  for (const { s } of byPriority) {
    const add = s.text.length + (chosen.size ? 1 : 0);
    if (len + add <= max) {
      chosen.add(s);
      len += add;
    }
  }
  return sentences.filter((s) => chosen.has(s)).map((s) => s.text).join(" ");
}

function trimSentences(text: string, max: number) {
  const parts = text.split(/(?<=[.?!])\s+/);
  let out = "";
  for (const p of parts) {
    const next = out ? `${out} ${p}` : p;
    if (next.length > max && out) break;
    out = next;
  }
  return out;
}

export function mockGenerate(
  brain: BrainSnapshot,
  plan: CampaignPlan,
  channel: Channel,
): CreativeCopy[] {
  const offer = brain.offers.find((o) => o.id === plan.offerId)!;
  const audience = brain.audiences.find((a) => a.id === plan.audienceId)!;
  const prefs = prefsFrom(brain);
  const spec = brain.channels[channel];
  const learningIds = brain.learnings.filter((l) => l.feature).map((l) => `learning:${l.id}`);

  return plan.angles.map((angle, i) => {
    const model = plan.modelIds.length
      ? brain.inventory.find((m) => m.id === plan.modelIds[(i + (channel === "google_search" ? 1 : 0)) % plan.modelIds.length])
      : undefined;
    const S = model ? shortName(model.model) : "";
    const M = model?.model ?? "your machine";
    const hl = model?.highlights ?? ["fuel stabilizer", "battery check", "fluid inspection"];
    const use = model?.useCases[0] ?? "next season";
    const season = model?.category === "snowmobile" ? "first snowfall" : offer.type === "service" ? "next season" : "trail season";
    const dl = deadline(offer);
    const kind = angle.id in KINDS ? angle.id : "offer";

    let headline = "";
    let primaryText = "";
    let description = "";
    let cta = offer.type === "service" ? "Book Now" : "Get Offer";
    let planted: "banned" | "safety" | "long" | null = null;

    // "2.99% APR for 60 months on the X" / "$750 off the X" / "$129 winterization"
    const offerOn = (target: string) =>
      offer.type === "service" ? `${offerPhrase(offer)} winterization` : `${offerPhrase(offer)}${offer.type === "rebate" ? "" : " on"} the ${target}`;
    const priceLine: Sentence = { text: `Now ${offerPhrase(offer)} through ${dl}.`, priority: prefs.price ? 3 : 0 };
    const urgencyLine: Sentence = { text: `Ends ${dl}.`, priority: prefs.urgency ? 2 : 0 };

    if (channel === "meta") {
      let sentences: Sentence[];
      if (kind === "offer") {
        headline = fit(
          model ? [`${offerShort(offer)} on the ${S}`, `${offerShort(offer)} on ${S}`] : [`Winterize it right for $${offer.amount}`],
          spec.headlineMax,
        );
        sentences = model
          ? [{ text: `${cap(season)} is close.` }, { text: `Ride the ${M} home with ${offerPhrase(offer)}.`, priority: 2 }, { text: `${cap(hl[0])}, ${hl[1]}.` }]
          : [{ text: `Fuel stabilizer, battery check and a full fluid inspection for $${offer.amount}.`, priority: 2 }, { text: "Start next season without surprises." }];
        description = "In stock in Pine Hollow";
      } else if (kind === "lifestyle") {
        headline = prefs.noQuestion ? fit([`${S} built for ${use}`, `Built for ${use}`], spec.headlineMax) : `Ready for ${season}?`;
        sentences = [
          { text: `${cap(audience.motivations[0])}, ${audience.motivations[1]}.` },
          { text: `The ${M} handles it with ${hl[0]} and ${hl[1]}.`, priority: prefs.model ? 2 : 0 },
          ...(prefs.price ? [priceLine] : []),
        ];
        description = "Shop Summit Ridge";
        cta = offer.type === "service" ? "Book Now" : "Shop Now";
        if (needsSafety(brain, model)) planted = "safety"; // PLANTED: drops the safety line
      } else if (kind === "urgency") {
        headline = fit([`${offerShort(offer)} ends ${dl}`], spec.headlineMax);
        sentences = [
          { text: model ? `Only ${model.inStock} left in stock.` : "Service slots are filling up.", priority: 2 },
          { text: `${cap(offerOn(M))} ends ${dl}.`, priority: 2 },
        ];
        description = `Ends ${dl}`;
        cta = offer.type === "financing" ? "Apply Now" : cta;
        planted = "banned"; // PLANTED: adds a banned phrase
      } else {
        headline = model ? fit([`Meet the ${S}`, S], spec.headlineMax) : "Spring-ready, no surprises";
        sentences = model
          ? [{ text: `The ${M}: ${hl.slice(0, 3).join(", ")}.`, priority: 2 }, { text: `Made for ${model.useCases.slice(0, 2).join(" and ")}.` }]
          : [{ text: "We winterize ATVs, side-by-sides and sleds the factory way, so spring starts on the first pull.", priority: 2 }];
        if (prefs.price) sentences.push(priceLine);
        description = "See it in Pine Hollow";
        cta = offer.type === "service" ? "Book Now" : "Learn More";
      }
      if (prefs.urgency && kind !== "urgency" && !sentences.some((s) => s.text.includes(dl))) sentences.push(urgencyLine);
      primaryText = assemble(sentences, prefs.short ? spec.primaryTextTruncateAt : spec.primaryTextMax);
      if (planted === "banned")
        primaryText += offer.type === "financing" ? " Guaranteed approval for every rider." : " Lowest price in town.";
    } else {
      // Google Search: headline 30, description 90, no primary text
      if (kind === "offer") {
        const natural = model ? `${offerShort(offer)} on the ${S}` : `$${offer.amount} winterization`;
        headline = natural; // PLANTED: no length check on the first pass
        if (natural.length > spec.headlineMax) planted = "long";
        description = fit(
          [`${cap(offerOn(M))}. In stock in Pine Hollow.`, `${cap(offerOn(S))}. In stock now.`],
          spec.descriptionMax,
        );
      } else if (kind === "lifestyle") {
        headline = prefs.noQuestion ? fit([`Built for ${use}`, `${S} in stock`], spec.headlineMax) : fit([`Ready for ${season}?`], spec.headlineMax);
        description = fit(
          [
            ...(prefs.price ? [`${M} with ${offerPhrase(offer)}. ${cap(hl[0])}.`, `${S} with ${offerPhrase(offer)}.`] : []),
            `${M}: ${hl[0]}, ${hl[1]}. Shop Summit Ridge in Pine Hollow.`,
            `${M}: ${hl[0]}. Shop Summit Ridge.`,
          ],
          spec.descriptionMax,
        );
        cta = "Shop Now";
      } else if (kind === "urgency") {
        headline = fit([`${offerShort(offer)} ends ${dl}`, `Ends ${dl}`], spec.headlineMax);
        description = fit(
          model
            ? [`Only ${model.inStock} ${S} left. ${cap(offerPhrase(offer))}. Visit Summit Ridge today.`, `Only ${model.inStock} left. ${cap(offerPhrase(offer))}. Ends ${dl}.`]
            : [`${cap(offerPhrase(offer))} winterization through ${dl}. Book your slot online.`],
          spec.descriptionMax,
        );
      } else {
        headline = model ? fit([`${S} in stock`, S], spec.headlineMax) : "Winterization service";
        description = fit([`${M}: ${hl.slice(0, 3).join(", ")}.`, `${M}: ${hl[0]}.`], spec.descriptionMax);
        cta = offer.type === "service" ? "Book Now" : "Learn More";
      }
    }

    let disclaimer = requiredDisclaimer(brain, offer, channel, model);
    if (planted === "safety") disclaimer = channel === "meta" ? offer.disclaimer : offer.shortDisclaimer;

    const scene =
      model?.category === "snowmobile" ? "a groomed trail along a frozen lake" : model?.category === "side-by-side" ? "a farm field edge at golden hour" : model ? "a pine forest trail in late fall" : "a clean service bay with a sled and an ATV on lifts";

    return {
      channel,
      angleId: angle.id,
      headline,
      primaryText: channel === "meta" ? primaryText : "",
      description,
      cta,
      disclaimer,
      imagePrompt: `${M} on ${scene}, rider in helmet and protective gear, machine as the hero of the frame, upper Midwest, natural light.`,
      citations: [
        `offer:${offer.id}`,
        `audience:${audience.id}`,
        ...(model ? [`inventory:${model.id}`] : []),
        `channel:${channel}`,
        "brand:voice",
        ...learningIds,
      ],
    } satisfies CreativeCopy;
  });
}

const KINDS = { offer: 1, lifestyle: 1, urgency: 1, spotlight: 1 };

function shortenTo(text: string, max: number) {
  let t = text;
  const steps: Array<(s: string) => string> = [
    (s) => s.replace(/ on the /g, " on "),
    (s) => s.replace(/^The /, ""),
    (s) => s.replace(/\b(Trailhawk|Northline) /g, ""),
    (s) => trimSentences(s, max),
  ];
  for (const step of steps) {
    if (t.length <= max) break;
    t = step(t);
  }
  while (t.length > max && t.includes(" ")) t = t.slice(0, t.lastIndexOf(" "));
  return t.slice(0, max);
}

const dropSentencesWith = (text: string, needle: string) =>
  text
    .split(/(?<=[.?!])\s+/)
    .filter((s) => !s.toLowerCase().includes(needle.toLowerCase()))
    .join(" ");

/** Deterministic fixes keyed by rule id. Also used as a safety net after LLM revisions. */
export function mockRevise(
  copy: CreativeCopy,
  issues: ComplianceIssue[],
  brain: BrainSnapshot,
  plan: CampaignPlan,
): CreativeCopy {
  const c = { ...copy, citations: [...copy.citations] };
  const spec = brain.channels[c.channel];
  const offer = brain.offers.find((o) => o.id === plan.offerId)!;
  const model = brain.inventory.find((i) => c.citations.includes(`inventory:${i.id}`));

  for (const issue of issues.filter((i) => i.severity === "error")) {
    switch (issue.ruleId) {
      case "R1":
        c.headline = shortenTo(c.headline, spec.headlineMax);
        c.description = shortenTo(c.description, spec.descriptionMax);
        if (spec.primaryTextMax === 0) c.primaryText = "";
        else c.primaryText = shortenTo(c.primaryText, spec.primaryTextMax);
        break;
      case "R2":
      case "R6":
        c.disclaimer = requiredDisclaimer(brain, offer, c.channel, model);
        if (issue.ruleId === "R6" && !needsSafety(brain, model)) {
          const safety = brain.rules.find((r) => r.id === "R6")?.text ?? "";
          c.disclaimer = `${c.disclaimer} ${safety}`.trim();
        }
        break;
      case "R3": {
        const bad = issue.message.match(/"([^"]+)"/)?.[1];
        if (bad) {
          c.primaryText = dropSentencesWith(c.primaryText, bad);
          c.description = dropSentencesWith(c.description, bad);
          if (c.headline.includes(bad)) c.headline = shortenTo(model ? `Meet the ${shortName(model.model)}` : "Summit Ridge Powersports", spec.headlineMax);
        }
        break;
      }
      case "R5": {
        const phrase = issue.message.match(/"([^"]+)"/)?.[1];
        if (phrase) {
          c.primaryText = dropSentencesWith(c.primaryText, phrase);
          c.description = dropSentencesWith(c.description, phrase);
          if (c.headline.toLowerCase().includes(phrase)) c.headline = shortenTo(offer.title, spec.headlineMax);
        }
        break;
      }
      case "R8":
        c.citations.push(`offer:${offer.id}`, "brand:voice");
        break;
    }
  }
  // brand-tone warnings are cheap to fix too
  let bangs = 0;
  const tame = (s: string) => s.replace(/!/g, () => (bangs++ ? "." : "!"));
  c.headline = tame(c.headline);
  c.primaryText = tame(c.primaryText);
  return c;
}
