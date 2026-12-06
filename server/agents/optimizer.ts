// Optimizer agent: reads live results, pauses losers, scales winners, and
// turns what it saw into learnings that are written back to the knowledge
// base. The numbers are computed in code; the LLM only phrases insights from
// them, so it can't invent evidence.

import { z } from "zod";
import {
  FEATURE_LABELS,
  cpl,
  type CopyFeature,
  type Creative,
  type Learning,
  type OptimizerDecision,
} from "../../shared/types";
import type { LLM } from "../llm/llm";

const MIN_CLICKS = 15;

export function decide(creatives: Creative[]): OptimizerDecision[] {
  const live = creatives.filter((c) => c.status === "live" && c.metrics);
  const cpls = live.map((c) => cpl(c.metrics)).filter((x): x is number => x != null).sort((a, b) => a - b);
  if (!cpls.length) return live.map((c) => ({ creativeId: c.id, action: "keep", reason: "No leads yet anywhere; keep collecting data." }));
  const median = cpls[Math.floor(cpls.length / 2)];

  return live.map((c) => {
    const m = c.metrics!;
    const v = cpl(m);
    if (m.clicks < MIN_CLICKS) return { creativeId: c.id, action: "keep", reason: `Only ${m.clicks} clicks; not enough data.` };
    if (v == null) {
      return m.spend > median * 1.5
        ? { creativeId: c.id, action: "pause", reason: `$${m.spend.toFixed(0)} spent with 0 leads (median CPL $${median.toFixed(0)}).` }
        : { creativeId: c.id, action: "keep", reason: "No leads yet, spend still low." };
    }
    if (v > median * 1.35) return { creativeId: c.id, action: "pause", reason: `CPL $${v.toFixed(0)} vs median $${median.toFixed(0)}.` };
    if (v < median * 0.8) return { creativeId: c.id, action: "scale", reason: `CPL $${v.toFixed(0)} vs median $${median.toFixed(0)}; +50% budget.` };
    return { creativeId: c.id, action: "keep", reason: `CPL $${v.toFixed(0)}, near median.` };
  });
}

export interface FeatureStat {
  feature: CopyFeature;
  withCpl: number;
  withoutCpl: number;
  withN: number;
  withoutN: number;
  lift: number; // >0 means the feature lowers CPL
}

export function featureStats(creatives: Creative[]): FeatureStat[] {
  const measured = creatives.filter((c) => c.metrics && c.metrics.spend > 0);
  const pooled = (cs: Creative[]) => {
    const spend = cs.reduce((s, c) => s + c.metrics!.spend, 0);
    const leads = cs.reduce((s, c) => s + c.metrics!.leads, 0);
    return leads > 0 ? spend / leads : spend > 0 ? spend : 0; // 0 leads: treat spend as CPL (pessimistic)
  };
  const stats: FeatureStat[] = [];
  for (const feature of Object.keys(FEATURE_LABELS) as CopyFeature[]) {
    const yes = measured.filter((c) => c.features.includes(feature));
    const no = measured.filter((c) => !c.features.includes(feature));
    if (!yes.length || !no.length) continue;
    const withCpl = pooled(yes);
    const withoutCpl = pooled(no);
    stats.push({ feature, withCpl, withoutCpl, withN: yes.length, withoutN: no.length, lift: (withoutCpl - withCpl) / withoutCpl });
  }
  return stats.sort((a, b) => Math.abs(b.lift) - Math.abs(a.lift));
}

const LearningsSchema = z.object({
  learnings: z.array(
    z.object({
      feature: z.enum(Object.keys(FEATURE_LABELS) as [CopyFeature, ...CopyFeature[]]),
      direction: z.enum(["positive", "negative"]),
      insight: z.string(),
      evidence: z.string(),
    }),
  ),
});

export async function extractLearnings(
  creatives: Creative[],
  round: number,
  days: number,
  llm: LLM | null,
): Promise<Learning[]> {
  const strong = featureStats(creatives).filter((s) => Math.abs(s.lift) >= 0.15).slice(0, 3);
  if (!strong.length) return [];
  const stamp = new Date().toISOString();
  const id = (i: number) => `L-r${round}-${Date.now().toString(36)}-${i}`;
  const evidence = (s: FeatureStat) =>
    `Round ${round}, ${days} days: CPL $${s.withCpl.toFixed(2)} with (${s.withN} ads) vs $${s.withoutCpl.toFixed(2)} without (${s.withoutN} ads), ${Math.round(Math.abs(s.lift) * 100)}% ${s.lift > 0 ? "lower" : "higher"}.`;

  if (!llm) {
    return strong.map((s, i) => ({
      id: id(i),
      round,
      feature: s.feature,
      direction: s.lift > 0 ? "positive" : "negative",
      insight: `${FEATURE_LABELS[s.feature]} ${s.lift > 0 ? "lowered" : "raised"} cost per lead. ${s.lift > 0 ? "Use it in more variants." : "Avoid it in the next round."}`,
      evidence: evidence(s),
      createdAt: stamp,
    }));
  }

  const table = creatives
    .filter((c) => c.metrics)
    .map((c) => `- ${c.channel} | angle ${c.angleId} | "${c.headline}" | features: ${c.features.join(", ") || "none"} | spend $${c.metrics!.spend.toFixed(2)} | clicks ${c.metrics!.clicks} | leads ${c.metrics!.leads}`)
    .join("\n");
  const out = await llm.structured({
    schema: LearningsSchema,
    effort: "medium",
    system:
      "You turn ad test results into reusable learnings for a dealership's marketing knowledge base. Use only the numbers provided; do not invent data. One learning per feature listed. The insight is one actionable sentence a copywriter can apply next round.",
    prompt: `Ads tested (${days} days):\n${table}\n\nFeature comparisons (pooled cost per lead):\n${strong
      .map((s) => `- ${s.feature}: ${evidence(s)}`)
      .join("\n")}`,
  });
  // Keep only features we actually measured, and attach the computed evidence
  // and direction rather than trusting the model's restatement of them.
  return out.learnings.flatMap((l, i) => {
    const s = strong.find((x) => x.feature === l.feature);
    if (!s) return [];
    return [{ ...l, id: id(i), round, createdAt: stamp, direction: s.lift > 0 ? "positive" : "negative", evidence: evidence(s) } as Learning];
  });
}
