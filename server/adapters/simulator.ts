// Simulated ad platform. Performance depends on the copy features of each ad
// (with seeded noise), so better copy really does win and the optimizer has a
// genuine signal to learn from. The effect sizes are invented for the demo.

import type { Channel, CopyFeature, Metrics } from "../../shared/types";
import type { AdPlatform, CreateAdInput, Simulated } from "./platform";

const BASE: Record<Channel, { ctr: number; cvr: number; cpm?: number; cpc?: number }> = {
  meta: { ctr: 0.011, cvr: 0.022, cpm: 11 },
  google_search: { ctr: 0.045, cvr: 0.036, cpc: 1.9 },
};

// [ctr multiplier, conversion multiplier]
const EFFECTS: Record<CopyFeature, [number, number]> = {
  states_price_or_rate: [1.25, 1.4],
  urgency: [1.12, 1.15],
  names_model: [1.1, 1.2],
  question_hook: [1.04, 0.8],
  audience_language: [1.12, 1.05],
  long_primary_text: [0.8, 0.95],
};

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed: string) {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Round x to an integer, up or down with probability equal to its fraction. */
const stochasticRound = (x: number, r: () => number) => Math.floor(x) + (r() < x - Math.floor(x) ? 1 : 0);

interface SimAd {
  id: string;
  creativeId: string;
  features: CopyFeature[];
  status: "ACTIVE" | "PAUSED";
  dailyBudget: number;
  day: number;
  metrics: Metrics;
}

export class SimulatedPlatform implements AdPlatform, Simulated {
  name: string;
  private ads = new Map<string, SimAd>();
  private seq = 0;

  constructor(public channel: Channel) {
    this.name = channel === "meta" ? "Meta Ads (simulated)" : "Google Ads (simulated)";
  }

  async createAd({ creative, dailyBudget }: CreateAdInput) {
    const id = `${this.channel === "meta" ? "meta" : "gads"}_${(++this.seq).toString().padStart(4, "0")}`;
    this.ads.set(id, {
      id,
      creativeId: creative.id,
      features: creative.features,
      status: "PAUSED",
      dailyBudget,
      day: 0,
      metrics: { impressions: 0, clicks: 0, leads: 0, spend: 0 },
    });
    return { adId: id };
  }

  async setStatus(adId: string, status: "ACTIVE" | "PAUSED") {
    const ad = this.ads.get(adId);
    if (ad) ad.status = status;
  }

  async setDailyBudget(adId: string, dailyBudget: number) {
    const ad = this.ads.get(adId);
    if (ad) ad.dailyBudget = dailyBudget;
  }

  async getInsights(adIds: string[]) {
    const out: Record<string, Metrics> = {};
    for (const id of adIds) {
      const ad = this.ads.get(id);
      if (ad) out[id] = { ...ad.metrics, spend: Math.round(ad.metrics.spend * 100) / 100 };
    }
    return out;
  }

  advanceDays(days: number) {
    const base = BASE[this.channel];
    for (const ad of this.ads.values()) {
      if (ad.status !== "ACTIVE") continue;
      let ctrMul = 1;
      let cvrMul = 1;
      for (const f of ad.features) {
        ctrMul *= EFFECTS[f][0];
        cvrMul *= EFFECTS[f][1];
      }
      for (let d = 0; d < days; d++) {
        ad.day++;
        const r = rng(`${ad.creativeId}:${ad.day}`);
        const noise = () => 0.8 + r() * 0.4;
        const spend = ad.dailyBudget * (0.9 + r() * 0.2);
        let clicks: number;
        let impressions: number;
        if (this.channel === "meta") {
          impressions = (spend / base.cpm!) * 1000;
          clicks = impressions * base.ctr * ctrMul * noise();
        } else {
          clicks = (spend / base.cpc!) * noise();
          impressions = clicks / (base.ctr * ctrMul);
        }
        const leads = clicks * base.cvr * cvrMul * noise();
        ad.metrics.impressions += Math.round(impressions);
        ad.metrics.clicks += stochasticRound(clicks, r);
        ad.metrics.leads += stochasticRound(leads, r);
        ad.metrics.spend += spend;
      }
    }
  }
}
