// Planner agent: brief + knowledge base -> campaign plan (offer, audience,
// models, creative angles to test). Its output is validated against the
// knowledge base before anything downstream sees it.

import { z } from "zod";
import type { Angle, BrainSnapshot, CampaignBrief, CampaignPlan, CopyFeature, Learning } from "../../shared/types";
import { isOfferActive } from "../brain/brain";
import { buildContext, rank, type Context } from "../brain/retriever";
import type { LLM } from "../llm/llm";

type Log = (msg: string) => void;

const PlanSchema = z.object({
  name: z.string(),
  objective: z.string(),
  offerId: z.string(),
  audienceId: z.string(),
  modelIds: z.array(z.string()),
  angles: z.array(z.object({ id: z.string(), name: z.string(), hypothesis: z.string() })),
  rationale: z.string(),
  citations: z.array(z.string()),
});

/** Angle library used in mock mode. Each angle exercises different copy features. */
export const MOCK_ANGLES: Record<string, Angle & { features: CopyFeature[] }> = {
  offer: { id: "offer", name: "Lead with the offer", hypothesis: "A concrete number gives shoppers a reason to act now.", features: ["states_price_or_rate", "names_model"] },
  lifestyle: { id: "lifestyle", name: "Life on the trail", hypothesis: "Showing real use connects with why people buy.", features: ["question_hook", "audience_language"] },
  urgency: { id: "urgency", name: "Deadline", hypothesis: "A real end date and limited stock create urgency.", features: ["urgency", "states_price_or_rate"] },
  spotlight: { id: "spotlight", name: "Model spotlight", hypothesis: "Specs and model names help shoppers who are comparing.", features: ["names_model"] },
};

function angleScore(features: CopyFeature[], learnings: Learning[]) {
  return features.reduce((s, f) => {
    const l = [...learnings].reverse().find((x) => x.feature === f);
    return s + (l?.direction === "positive" ? 1 : l?.direction === "negative" ? -1 : 0);
  }, 0);
}

function mockPlan(brain: BrainSnapshot, brief: CampaignBrief): CampaignPlan {
  const active = brain.offers.filter((o) => isOfferActive(o, brain.today));
  const offerChunk = brief.offerId
    ? null
    : rank(brain.chunks.filter((c) => c.kind === "offer" && active.some((o) => `offer:${o.id}` === c.id)), brief.goal, 1)[0];
  const offer =
    brain.offers.find((o) => o.id === brief.offerId) ??
    active.find((o) => `offer:${o.id}` === offerChunk?.id) ??
    active[0];

  const audChunk = brief.audienceId ? null : rank(brain.chunks.filter((c) => c.kind === "audience"), `${brief.goal} ${offer.title}`, 1)[0];
  const audience =
    brain.audiences.find((a) => a.id === brief.audienceId) ??
    brain.audiences.find((a) => `audience:${a.id}` === audChunk?.id) ??
    brain.audiences[0];

  const modelIds = offer.modelIds.filter((id) => (brain.inventory.find((i) => i.id === id)?.inStock ?? 0) > 0);
  const angles = Object.values(MOCK_ANGLES)
    .map((a, i) => ({ a, i, s: angleScore(a.features, brain.learnings) }))
    .sort((x, y) => y.s - x.s || x.i - y.i)
    .slice(0, brief.variantsPerChannel)
    .map(({ a }) => ({ id: a.id, name: a.name, hypothesis: a.hypothesis }));

  return {
    name: `${offer.title.split(":")[0]} → ${audience.name}`,
    objective: brief.goal,
    offerId: offer.id,
    audienceId: audience.id,
    modelIds,
    angles,
    rationale: `"${offer.title}" is active until ${offer.validTo} and best matches the goal. "${audience.name}" fits because they care about ${audience.motivations[0]}. Testing ${angles.length} angles per channel.`,
    citations: [`offer:${offer.id}`, `audience:${audience.id}`, ...modelIds.map((m) => `inventory:${m}`)],
  };
}

/** Enforce knowledge-base facts on whatever the planner produced. */
function sanitize(plan: CampaignPlan, brain: BrainSnapshot, brief: CampaignBrief, log: Log): CampaignPlan {
  const p = { ...plan };
  let offer = brain.offers.find((o) => o.id === p.offerId);
  if (!offer || !isOfferActive(offer, brain.today)) {
    const fallback = brain.offers.find((o) => o.id === brief.offerId && isOfferActive(o, brain.today)) ??
      brain.offers.find((o) => isOfferActive(o, brain.today))!;
    log(`Plan named offer "${p.offerId}", which is missing or expired. Switched to "${fallback.id}".`);
    offer = fallback;
    p.offerId = fallback.id;
    p.name = `${fallback.title.split(":")[0]} (replaces expired offer)`;
    p.citations = [...p.citations.filter((c) => !c.startsWith("offer:")), `offer:${fallback.id}`];
  }
  if (!brain.audiences.some((a) => a.id === p.audienceId)) {
    const a = brain.audiences.find((x) => x.id === brief.audienceId) ?? brain.audiences[0];
    log(`Unknown audience "${p.audienceId}". Using "${a.id}".`);
    p.audienceId = a.id;
  }
  const keep = p.modelIds.filter((id) => {
    const item = brain.inventory.find((i) => i.id === id);
    if (!item) log(`Dropped unknown model "${id}".`);
    else if (item.inStock <= 0) log(`Dropped ${item.model}: out of stock.`);
    else if (offer!.modelIds.length && !offer!.modelIds.includes(id)) log(`Dropped ${item.model}: not covered by the offer.`);
    else return true;
    return false;
  });
  p.modelIds = keep.length || !offer.modelIds.length ? keep : offer.modelIds.filter((id) => (brain.inventory.find((i) => i.id === id)?.inStock ?? 0) > 0);
  p.angles = p.angles.slice(0, brief.variantsPerChannel);
  return p;
}

export async function planCampaign(
  brain: BrainSnapshot,
  brief: CampaignBrief,
  llm: LLM | null,
  log: Log,
): Promise<{ plan: CampaignPlan; context: Context }> {
  const context = buildContext(brain, {
    query: brief.goal,
    pinIds: [
      ...(brief.offerId ? [`offer:${brief.offerId}`] : brain.offers.map((o) => `offer:${o.id}`)),
      ...(brief.audienceId ? [`audience:${brief.audienceId}`] : brain.audiences.map((a) => `audience:${a.id}`)),
      ...brain.inventory.map((i) => `inventory:${i.id}`),
      ...brief.channels.map((c) => `channel:${c}`),
    ],
  });
  log(`Retrieved ${context.chunks.length} knowledge chunks for the brief.`);

  let plan: CampaignPlan;
  if (llm) {
    plan = await llm.structured({
      schema: PlanSchema,
      effort: "medium",
      system: `You are the campaign planner for a powersports dealership's ad automation system. Today is ${brain.today}.
Pick ONE active offer, ONE audience and the in-stock models it covers, then propose exactly ${brief.variantsPerChannel} distinct creative angles to A/B test.
Each angle needs a short id (kebab-case), a name and a testable hypothesis. Angles should differ in what they lead with (number, lifestyle, deadline, model specs, objection handling...).
Past learnings in the knowledge base are evidence from real campaigns: favor angles they support and avoid ones they warn against.
Use only ids that appear in the knowledge base. List the chunk ids you relied on in "citations".`,
      prompt: `Brief:
- Goal: ${brief.goal}
- Offer: ${brief.offerId ?? "planner's choice"}
- Audience: ${brief.audienceId ?? "planner's choice"}
- Channels: ${brief.channels.join(", ")}
- Daily budget: $${brief.dailyBudget}

Knowledge base:
${context.text}`,
    });
  } else {
    plan = mockPlan(brain, brief);
  }
  plan = sanitize(plan, brain, brief, log);
  return { plan, context };
}
