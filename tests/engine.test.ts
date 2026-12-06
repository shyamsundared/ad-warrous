import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { CampaignPlan, CreativeCopy, Run } from "../shared/types";

// Work on a temp copy of the knowledge base so tests never touch the real learnings.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ad-engine-kb-"));
fs.cpSync(fileURLToPath(new URL("../knowledge-base", import.meta.url)), tmp, { recursive: true });
fs.rmSync(path.join(tmp, "learnings.json"), { force: true });
process.env.AD_ENGINE_KB_DIR = tmp;
process.env.AD_ENGINE_TODAY = "2026-12-07";

let brainMod: typeof import("../server/brain/brain");
let compliance: typeof import("../server/agents/compliance");
let pipeline: typeof import("../server/pipeline");

beforeAll(async () => {
  brainMod = await import("../server/brain/brain");
  compliance = await import("../server/agents/compliance");
  pipeline = await import("../server/pipeline");
});

const plan: CampaignPlan = {
  name: "t",
  objective: "t",
  offerId: "off-winter-apr",
  audienceId: "aud-in-market",
  modelIds: ["th-atv-570"],
  angles: [{ id: "offer", name: "Offer", hypothesis: "" }],
  rationale: "",
  citations: [],
};

function goodCopy(): CreativeCopy {
  const brain = brainMod.loadBrain();
  const offer = brain.offers.find((o) => o.id === "off-winter-apr")!;
  const safety = brain.rules.find((r) => r.id === "R6")!.text!;
  return {
    channel: "meta",
    angleId: "offer",
    headline: "2.99% APR on the 570 Sport",
    primaryText: "Ride the Trailhawk 570 Sport home with 2.99% APR for 60 months.",
    description: "In stock in Pine Hollow",
    cta: "Get Offer",
    disclaimer: `${offer.disclaimer} ${safety}`,
    imagePrompt: "ATV on a trail",
    citations: ["offer:off-winter-apr", "inventory:th-atv-570"],
  };
}

const errors = (copy: CreativeCopy) =>
  compliance.checkRules(copy, brainMod.loadBrain(), plan).filter((i) => i.severity === "error").map((i) => i.ruleId);

describe("compliance rules", () => {
  it("passes a correct ad", () => {
    expect(errors(goodCopy())).toEqual([]);
  });
  it("R1 catches an over-long Google headline", () => {
    expect(errors({ ...goodCopy(), channel: "google_search", primaryText: "", headline: "2.99% APR on the Ridgeback XP 1000" })).toContain("R1");
  });
  it("R2 requires the offer disclaimer word for word", () => {
    expect(errors({ ...goodCopy(), disclaimer: "Always wear a helmet and protective gear. Never ride on paved roads." })).toContain("R2");
  });
  it("R3 rejects a rate that is not in an active offer", () => {
    expect(errors({ ...goodCopy(), primaryText: "Ride home with 1.99% APR for 60 months." })).toContain("R3");
  });
  it("R3 rejects the expired Black Friday amount", () => {
    expect(errors({ ...goodCopy(), primaryText: "Take $1,000 off the Ridgeback XP 1000." })).toContain("R3");
  });
  it("R5 catches banned phrases", () => {
    expect(errors({ ...goodCopy(), primaryText: "Guaranteed approval for every rider." })).toContain("R5");
  });
  it("R6 requires the safety line on ATV ads", () => {
    const brain = brainMod.loadBrain();
    expect(errors({ ...goodCopy(), disclaimer: brain.offers[0].disclaimer })).toContain("R6");
  });
  it("R7 blocks out-of-stock models", () => {
    expect(errors({ ...goodCopy(), primaryText: "Meet the Northline Vanta 300." })).toContain("R7");
  });
  it("R8 requires citations", () => {
    expect(errors({ ...goodCopy(), citations: [] })).toContain("R8");
  });
});

async function settle(engine: InstanceType<typeof pipeline.Engine>, id: string): Promise<Run> {
  for (let i = 0; i < 200; i++) {
    const run = engine.get(id);
    if (!["planning", "generating", "checking"].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("run did not settle");
}

const totalCpl = (run: Run) => {
  const ads = run.creatives.filter((c) => c.metrics);
  return ads.reduce((s, c) => s + c.metrics!.spend, 0) / ads.reduce((s, c) => s + c.metrics!.leads, 0);
};

describe("pipeline (mock mode)", () => {
  it("revises failing drafts until every variant passes", async () => {
    const engine = new pipeline.Engine(null);
    const run = await settle(engine, engine.start({ goal: "ATV financing push", channels: ["meta", "google_search"], variantsPerChannel: 4, dailyBudget: 200 }).id);
    expect(run.status).toBe("awaiting_approval");
    expect(run.creatives).toHaveLength(8);
    expect(run.creatives.every((c) => c.status === "pending_approval")).toBe(true);
    expect(run.creatives.some((c) => c.history.length > 0)).toBe(true);
    for (const c of run.creatives) expect(c.compliance.passed).toBe(true);
  });

  it("replaces an expired offer chosen in the brief", async () => {
    const engine = new pipeline.Engine(null);
    const run = await settle(engine, engine.start({ goal: "x", offerId: "off-black-friday", channels: ["meta"], variantsPerChannel: 2, dailyBudget: 50 }).id);
    expect(run.plan!.offerId).toBe("off-winter-apr");
    expect(run.trace.some((t) => t.message.includes("expired"))).toBe(true);
  });

  it("writes learnings and round 2 beats round 1 on cost per lead", async () => {
    brainMod.resetLearnings();
    const engine = new pipeline.Engine(null);
    const brief = { goal: "ATV financing push", channels: ["meta", "google_search"] as const, variantsPerChannel: 4, dailyBudget: 200 };
    let r1 = await settle(engine, engine.start({ ...brief, channels: [...brief.channels] }).id);
    engine.review(r1.id, r1.creatives.map((c) => c.id), "approve");
    await engine.launch(r1.id);
    await engine.simulate(r1.id, 14);
    r1 = await engine.optimize(r1.id);
    expect(r1.learningsWritten.length).toBeGreaterThan(0);
    expect(brainMod.readLearnings().length).toBe(1 + r1.learningsWritten.length);

    let r2 = await settle(engine, engine.nextRound(r1.id).id);
    expect(r2.round).toBe(2);
    engine.review(r2.id, r2.creatives.map((c) => c.id), "approve");
    await engine.launch(r2.id);
    await engine.simulate(r2.id, 14);
    r2 = engine.get(r2.id);
    expect(r1.creatives.every((c) => c.status !== "live")).toBe(true); // round 1 ads paused
    expect(totalCpl(r2)).toBeLessThan(totalCpl(r1));
  });
});
