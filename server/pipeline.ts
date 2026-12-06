// Orchestrates one campaign round:
//   brain -> planner -> creative -> compliance (revise loop) -> human approval
//   -> launch -> (time passes) -> optimizer -> learnings written to brain
// The control flow is plain code; the LLM is used inside individual steps.

import {
  CHANNELS,
  type AgentName,
  type CampaignBrief,
  type Channel,
  type Creative,
  type CreativeCopy,
  type Run,
} from "../shared/types";
import { appendLearnings, loadBrain } from "./brain/brain";
import { checkCreative } from "./agents/compliance";
import { generateCreatives, reviseCreative } from "./agents/creative";
import { detectFeatures } from "./agents/features";
import { decide, extractLearnings } from "./agents/optimizer";
import { planCampaign } from "./agents/planner";
import type { AdPlatform, Simulated } from "./adapters/platform";
import { SimulatedPlatform } from "./adapters/simulator";
import type { LLM } from "./llm/llm";

const MAX_REVISIONS = 2;

export class Engine {
  runs = new Map<string, Run>();
  platforms: Record<Channel, AdPlatform & Partial<Simulated>>;
  private seq = 0;

  constructor(public llm: LLM | null) {
    this.platforms = { meta: new SimulatedPlatform("meta"), google_search: new SimulatedPlatform("google_search") };
  }

  reset() {
    this.runs.clear();
    this.platforms = { meta: new SimulatedPlatform("meta"), google_search: new SimulatedPlatform("google_search") };
  }

  get(id: string): Run {
    const run = this.runs.get(id);
    if (!run) throw Object.assign(new Error(`Run ${id} not found`), { status: 404 });
    return run;
  }

  list(): Run[] {
    return [...this.runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private log(run: Run, agent: AgentName, message: string) {
    run.trace.push({ ts: new Date().toISOString(), agent, message });
  }

  /** Starts a round and returns immediately; poll the run for progress. */
  start(brief: CampaignBrief, parent?: Run): Run {
    const clean: CampaignBrief = {
      goal: brief.goal?.trim() || "Drive leads for in-stock units",
      offerId: brief.offerId || undefined,
      audienceId: brief.audienceId || undefined,
      channels: (brief.channels ?? CHANNELS).filter((c) => CHANNELS.includes(c)),
      variantsPerChannel: Math.min(4, Math.max(1, Number(brief.variantsPerChannel) || 3)),
      dailyBudget: Math.max(10, Number(brief.dailyBudget) || 150),
    };
    if (!clean.channels.length) clean.channels = [...CHANNELS];
    const run: Run = {
      id: `run-${++this.seq}`,
      round: parent ? parent.round + 1 : 1,
      parentRunId: parent?.id,
      createdAt: new Date().toISOString(),
      status: "planning",
      brief: clean,
      creatives: [],
      trace: [],
      contextChunkIds: [],
      learningsUsed: [],
      learningsWritten: [],
      decisions: [],
      daysLive: 0,
    };
    this.runs.set(run.id, run);
    void this.process(run).catch((e: unknown) => {
      run.status = "error";
      run.error = e instanceof Error ? e.message : String(e);
      this.log(run, "brain", `Failed: ${run.error}`);
    });
    return run;
  }

  private async process(run: Run) {
    const brain = loadBrain();
    const mode = this.llm ? `${this.llm.provider === "gemini" ? "Gemini" : "Claude"} (${this.llm.model})` : "mock mode (no API key)";
    this.log(run, "brain", `Loaded knowledge base: ${brain.chunks.length} chunks, ${brain.learnings.length} learnings. Running in ${mode}.`);
    run.learningsUsed = brain.learnings.map((l) => l.id);

    // 1. Plan
    const { plan, context } = await planCampaign(brain, run.brief, this.llm, (m) => this.log(run, "planner", m));
    run.plan = plan;
    run.contextChunkIds = context.chunks.map((c) => c.id);
    const offer = brain.offers.find((o) => o.id === plan.offerId)!;
    const audience = brain.audiences.find((a) => a.id === plan.audienceId)!;
    this.log(run, "planner", `Plan: "${offer.title}" for "${audience.name}", ${plan.angles.length} angles: ${plan.angles.map((a) => a.name).join(", ")}.`);

    // 2. Generate
    run.status = "generating";
    const drafts = await Promise.all(
      run.brief.channels.map(async (ch) => {
        const copies = await generateCreatives(brain, plan, ch, this.llm);
        this.log(run, "creative", `Wrote ${copies.length} ${brain.channels[ch].label} variants.`);
        return copies;
      }),
    );

    // 3. Compliance with revise loop
    run.status = "checking";
    const all = drafts.flat();
    run.creatives = await Promise.all(
      all.map(async (copy0, i) => {
        const id = `${run.id}-${copy0.channel === "meta" ? "m" : "g"}${i + 1}`;
        const history: Creative["history"] = [];
        let copy: CreativeCopy = copy0;
        let report = await checkCreative(copy, brain, plan, this.llm);
        let version = 1;
        while (!report.passed && version <= MAX_REVISIONS) {
          const errors = report.issues.filter((x) => x.severity === "error");
          this.log(run, "compliance", `${id} v${version} failed: ${errors.map((e) => `[${e.ruleId}] ${e.message}`).join(" ")}`);
          history.push({ version, copy, report });
          copy = await reviseCreative(copy, report.issues, brain, plan, this.llm);
          version++;
          report = await checkCreative(copy, brain, plan, this.llm);
          if (report.passed) this.log(run, "creative", `${id} revised to v${version}; now passes.`);
        }
        if (!report.passed) this.log(run, "compliance", `${id} blocked after ${MAX_REVISIONS} revisions.`);
        return {
          ...copy,
          id,
          version,
          status: report.passed ? "pending_approval" : "blocked",
          compliance: report,
          history,
          features: detectFeatures(copy, brain.inventory, audience),
        } satisfies Creative;
      }),
    );
    const ready = run.creatives.filter((c) => c.status === "pending_approval").length;
    this.log(run, "compliance", `${ready} of ${run.creatives.length} variants passed and are waiting for human approval.`);
    run.status = "awaiting_approval";
  }

  review(runId: string, creativeIds: string[], decision: "approve" | "reject") {
    const run = this.get(runId);
    for (const c of run.creatives) {
      if (!creativeIds.includes(c.id)) continue;
      if (c.status !== "pending_approval" && c.status !== "approved" && c.status !== "rejected") continue;
      c.status = decision === "approve" ? "approved" : "rejected";
    }
    this.log(run, "human", `${decision === "approve" ? "Approved" : "Rejected"} ${creativeIds.length} variant(s).`);
    return run;
  }

  async launch(runId: string) {
    const run = this.get(runId);
    const approved = run.creatives.filter((c) => c.status === "approved");
    if (!approved.length) throw Object.assign(new Error("Approve at least one variant first."), { status: 400 });
    run.status = "launching";

    // A new round replaces the previous round's ads.
    if (run.parentRunId) {
      const parent = this.runs.get(run.parentRunId);
      for (const c of parent?.creatives.filter((x) => x.status === "live") ?? []) {
        await this.platforms[c.channel].setStatus(c.platformAdId!, "PAUSED");
        c.status = "paused";
      }
      if (parent) this.log(run, "launcher", `Paused round ${parent.round} ads; round ${run.round} replaces them.`);
    }

    const perAd = run.brief.dailyBudget / approved.length;
    for (const c of approved) {
      const platform = this.platforms[c.channel];
      const { adId } = await platform.createAd({ runId, campaignName: run.plan!.name, creative: c, dailyBudget: perAd });
      await platform.setStatus(adId, "ACTIVE");
      c.platformAdId = adId;
      c.status = "live";
      c.metrics = { impressions: 0, clicks: 0, leads: 0, spend: 0 };
    }
    this.log(run, "launcher", `Launched ${approved.length} ads at $${perAd.toFixed(2)}/day each on ${[...new Set(approved.map((c) => this.platforms[c.channel].name))].join(" and ")}.`);
    run.status = "live";
    return run;
  }

  async simulate(runId: string, days: number) {
    const run = this.get(runId);
    if (run.status !== "live" && run.status !== "optimized")
      throw Object.assign(new Error("Launch the ads first."), { status: 400 });
    const d = Math.min(30, Math.max(1, days));
    for (const p of Object.values(this.platforms)) p.advanceDays?.(d);
    run.daysLive += d;
    await this.refreshMetrics(run);
    this.log(run, "launcher", `${d} simulated day(s) passed (day ${run.daysLive}). Pulled insights from the platforms.`);
    return run;
  }

  private async refreshMetrics(run: Run) {
    for (const ch of CHANNELS) {
      const mine = run.creatives.filter((c) => c.channel === ch && c.platformAdId);
      const insights = await this.platforms[ch].getInsights(mine.map((c) => c.platformAdId!));
      for (const c of mine) c.metrics = insights[c.platformAdId!] ?? c.metrics;
    }
  }

  async optimize(runId: string) {
    const run = this.get(runId);
    if (run.daysLive === 0) throw Object.assign(new Error("Let the ads run for a few days first."), { status: 400 });
    const decisions = decide(run.creatives);
    for (const d of decisions) {
      const c = run.creatives.find((x) => x.id === d.creativeId)!;
      const platform = this.platforms[c.channel];
      if (d.action === "pause") {
        await platform.setStatus(c.platformAdId!, "PAUSED");
        c.status = "paused";
      } else if (d.action === "scale") {
        await platform.setDailyBudget(c.platformAdId!, (run.brief.dailyBudget / run.creatives.filter((x) => x.platformAdId).length) * 1.5);
      }
    }
    run.decisions = decisions;
    const counts = (a: string) => decisions.filter((d) => d.action === a).length;
    this.log(run, "optimizer", `Paused ${counts("pause")}, scaled ${counts("scale")}, kept ${counts("keep")}.`);

    const learnings = await extractLearnings(run.creatives, run.round, run.daysLive, this.llm);
    if (learnings.length) {
      appendLearnings(learnings);
      run.learningsWritten = [...run.learningsWritten, ...learnings];
      this.log(run, "optimizer", `Wrote ${learnings.length} learning(s) to the knowledge base: ${learnings.map((l) => l.insight).join(" | ")}`);
    } else {
      this.log(run, "optimizer", "No feature moved cost per lead by 15% or more; nothing written to the knowledge base.");
    }
    run.status = "optimized";
    return run;
  }

  nextRound(runId: string) {
    const parent = this.get(runId);
    return this.start(parent.brief, parent);
  }
}
