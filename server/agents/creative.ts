// Creative agent: plan + grounded context -> channel-ready ad variants, and
// revisions when compliance sends a variant back.

import { z } from "zod";
import type { BrainSnapshot, CampaignPlan, Channel, ComplianceIssue, CreativeCopy } from "../../shared/types";
import { buildContext } from "../brain/retriever";
import type { LLM } from "../llm/llm";
import { mockGenerate, mockRevise, requiredDisclaimer } from "./mockCreative";

const VariantSchema = z.object({
  angleId: z.string(),
  headline: z.string(),
  primaryText: z.string(),
  description: z.string(),
  cta: z.string(),
  disclaimer: z.string(),
  imagePrompt: z.string(),
  citations: z.array(z.string()),
});
const VariantsSchema = z.object({ variants: z.array(VariantSchema) });

function groundingFor(brain: BrainSnapshot, plan: CampaignPlan, channel: Channel) {
  const offer = brain.offers.find((o) => o.id === plan.offerId)!;
  const context = buildContext(brain, {
    query: `${plan.objective} ${offer.title}`,
    pinIds: [`offer:${plan.offerId}`, `audience:${plan.audienceId}`, `channel:${channel}`, ...plan.modelIds.map((m) => `inventory:${m}`)],
    k: 4,
  });
  const spec = brain.channels[channel];
  const disclaimers = (plan.modelIds.length ? plan.modelIds : [""]).map((id) => {
    const model = brain.inventory.find((i) => i.id === id);
    return `- ${model?.model ?? "Ads with no specific model"}: "${requiredDisclaimer(brain, offer, channel, model)}"`;
  });
  const rules = `Hard requirements (an automated checker enforces these; violations get sent back):
- Headline <= ${spec.headlineMax} chars. ${spec.primaryTextMax ? `Primary text <= ${spec.primaryTextMax} chars; put the hook in the first ${spec.primaryTextTruncateAt}.` : 'primaryText must be "" (this channel has none).'} Description <= ${spec.descriptionMax} chars.
- CTA must be one of: ${spec.ctas.join(", ")}.
- The "disclaimer" field must contain, word for word, the line for the model the ad features:
${disclaimers.join("\n")}
- Only use dollar amounts and rates that appear in the knowledge base for active offers or MSRPs.
- Never use banned phrases; never promise credit approval; max one exclamation mark; no ALL-CAPS words.
- "citations": the [chunk ids] you relied on, copied exactly.`;
  return { context, rules, spec };
}

const SYSTEM = (brain: BrainSnapshot) =>
  `You write paid-social and search ads for Summit Ridge Powersports, a dealership. Today is ${brain.today}.
Write in the brand voice from the knowledge base. Every claim must come from the knowledge base.
Past learnings are results from real campaigns: apply them.
imagePrompt describes the photo to generate or shoot, following the brand's visual direction.`;

export async function generateCreatives(
  brain: BrainSnapshot,
  plan: CampaignPlan,
  channel: Channel,
  llm: LLM | null,
): Promise<CreativeCopy[]> {
  if (!llm) return mockGenerate(brain, plan, channel);

  const { context, rules } = groundingFor(brain, plan, channel);
  const out = await llm.structured({
    schema: VariantsSchema,
    effort: "medium",
    system: SYSTEM(brain),
    prompt: `Campaign plan:
${JSON.stringify(plan, null, 2)}

Write exactly one ${brain.channels[channel].label} ad per angle (${plan.angles.length} total), angleId = the angle's id. Rotate through the plan's models when there are several.

${rules}

Knowledge base:
${context.text}`,
  });
  return out.variants.map((v) => ({ ...v, channel, primaryText: channel === "meta" ? v.primaryText : "" }));
}

export async function reviseCreative(
  copy: CreativeCopy,
  issues: ComplianceIssue[],
  brain: BrainSnapshot,
  plan: CampaignPlan,
  llm: LLM | null,
): Promise<CreativeCopy> {
  if (!llm) return mockRevise(copy, issues, brain, plan);

  const { context, rules } = groundingFor(brain, plan, copy.channel);
  const v = await llm.structured({
    schema: VariantSchema,
    effort: "low",
    system: SYSTEM(brain),
    prompt: `This ${copy.channel} ad failed review. Fix every issue and change as little else as possible. Keep angleId "${copy.angleId}".

Current ad:
${JSON.stringify(copy, null, 2)}

Issues:
${issues.map((i) => `- [${i.ruleId}] ${i.severity}: ${i.message}`).join("\n")}

${rules}

Knowledge base:
${context.text}`,
  });
  return { ...v, channel: copy.channel, angleId: copy.angleId, primaryText: copy.channel === "meta" ? v.primaryText : "" };
}
