// Types shared by the API server and the dashboard.

export type Channel = "meta" | "google_search";
export const CHANNELS: Channel[] = ["meta", "google_search"];

// ---------- Knowledge base ("the brain") ----------

export interface InventoryItem {
  id: string;
  model: string;
  category: "atv" | "side-by-side" | "snowmobile" | "dirt-bike";
  msrp: number;
  inStock: number;
  highlights: string[];
  useCases: string[];
}

export interface Offer {
  id: string;
  title: string;
  type: "financing" | "rebate" | "service";
  modelIds: string[];
  apr?: number;
  termMonths?: number;
  amount?: number;
  validFrom: string; // YYYY-MM-DD
  validTo: string;
  disclaimer: string;
  shortDisclaimer: string;
}

export interface Audience {
  id: string;
  name: string;
  definition: string;
  motivations: string[];
  objections: string[];
  keywords: string[];
}

export interface ChannelSpec {
  label: string;
  headlineMax: number;
  primaryTextMax: number;
  primaryTextTruncateAt: number;
  descriptionMax: number;
  ctas: string[];
  notes: string;
}

export interface ComplianceRule {
  id: string;
  name: string;
  description: string;
  triggers?: string[];
  phrases?: string[];
  categories?: string[];
  text?: string;
}

/** Measurable copy features the simulator scores and the optimizer learns about. */
export type CopyFeature =
  | "states_price_or_rate"
  | "urgency"
  | "names_model"
  | "question_hook"
  | "audience_language"
  | "long_primary_text";

export const FEATURE_LABELS: Record<CopyFeature, string> = {
  states_price_or_rate: "States a price or rate",
  urgency: "Urgency / deadline",
  names_model: "Names the specific model",
  question_hook: "Opens with a question",
  audience_language: "Uses the audience's own words",
  long_primary_text: "Primary text over 125 chars",
};

export interface Learning {
  id: string;
  round: number;
  insight: string;
  evidence: string;
  feature?: CopyFeature;
  direction?: "positive" | "negative";
  createdAt: string;
}

export interface KnowledgeChunk {
  id: string; // e.g. "offer:off-winter-apr"
  source: string; // file it came from
  kind: "brand" | "offer" | "inventory" | "audience" | "channel" | "compliance" | "learning";
  title: string;
  text: string;
}

export interface BrainSnapshot {
  brandMarkdown: string;
  inventory: InventoryItem[];
  offers: Offer[];
  audiences: Audience[];
  channels: Record<Channel, ChannelSpec>;
  rules: ComplianceRule[];
  learnings: Learning[];
  chunks: KnowledgeChunk[];
  today: string;
}

// ---------- Campaign run ----------

export interface CampaignBrief {
  goal: string;
  offerId?: string; // empty = let the planner choose
  audienceId?: string;
  channels: Channel[];
  variantsPerChannel: number;
  dailyBudget: number;
}

export interface Angle {
  id: string;
  name: string;
  hypothesis: string;
}

export interface CampaignPlan {
  name: string;
  objective: string;
  offerId: string;
  audienceId: string;
  modelIds: string[];
  angles: Angle[];
  rationale: string;
  citations: string[];
}

export type CreativeStatus =
  | "needs_revision"
  | "blocked"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "live"
  | "paused";

export interface CreativeCopy {
  channel: Channel;
  angleId: string;
  headline: string;
  primaryText: string; // empty for Google Search
  description: string;
  cta: string;
  disclaimer: string;
  imagePrompt: string;
  citations: string[];
}

export interface ComplianceIssue {
  ruleId: string;
  severity: "error" | "warning";
  message: string;
}

export interface ComplianceReport {
  passed: boolean;
  issues: ComplianceIssue[];
  brandScore: number; // 0-100
  brandNotes: string;
}

export interface Revision {
  version: number;
  copy: CreativeCopy;
  report: ComplianceReport;
}

export interface Metrics {
  impressions: number;
  clicks: number;
  leads: number;
  spend: number;
}

export interface Creative extends CreativeCopy {
  id: string;
  version: number;
  status: CreativeStatus;
  compliance: ComplianceReport;
  history: Revision[]; // earlier versions that failed checks
  platformAdId?: string;
  metrics?: Metrics;
  features: CopyFeature[];
}

export type AgentName = "brain" | "planner" | "creative" | "compliance" | "human" | "launcher" | "optimizer";

export interface TraceEvent {
  ts: string;
  agent: AgentName;
  message: string;
}

export type RunStatus =
  | "planning"
  | "generating"
  | "checking"
  | "awaiting_approval"
  | "launching"
  | "live"
  | "optimized"
  | "error";

export interface OptimizerDecision {
  creativeId: string;
  action: "pause" | "scale" | "keep";
  reason: string;
}

export interface Run {
  id: string;
  round: number;
  parentRunId?: string;
  createdAt: string;
  status: RunStatus;
  brief: CampaignBrief;
  plan?: CampaignPlan;
  creatives: Creative[];
  trace: TraceEvent[];
  contextChunkIds: string[];
  learningsUsed: string[];
  learningsWritten: Learning[];
  decisions: OptimizerDecision[];
  daysLive: number;
  error?: string;
}

export interface HealthInfo {
  mode: "claude" | "gemini" | "mock";
  model: string | null;
}

export const cpl = (m?: Metrics) => (m && m.leads > 0 ? m.spend / m.leads : null);
export const ctr = (m?: Metrics) => (m && m.impressions > 0 ? m.clicks / m.impressions : 0);
