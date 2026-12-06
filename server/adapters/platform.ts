// Ad platform boundary. The pipeline only talks to this interface, so a real
// Meta Marketing API or Google Ads API adapter drops in without touching the
// agents. This demo ships a simulated platform (see simulator.ts).

import type { Channel, Creative, Metrics } from "../../shared/types";

export interface CreateAdInput {
  runId: string;
  campaignName: string;
  creative: Creative;
  dailyBudget: number;
}

export interface AdPlatform {
  channel: Channel;
  name: string;
  /** Real adapters should create ads PAUSED and activate only after approval. */
  createAd(input: CreateAdInput): Promise<{ adId: string }>;
  setStatus(adId: string, status: "ACTIVE" | "PAUSED"): Promise<void>;
  setDailyBudget(adId: string, dailyBudget: number): Promise<void>;
  getInsights(adIds: string[]): Promise<Record<string, Metrics>>;
}

/** Only the simulator can fast-forward time. */
export interface Simulated {
  advanceDays(days: number): void;
}
