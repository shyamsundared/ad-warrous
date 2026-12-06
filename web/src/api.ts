import type { BrainSnapshot, CampaignBrief, HealthInfo, Run } from "../../shared/types";

async function call<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  health: () => call<HealthInfo>("GET", "/api/health"),
  brain: () => call<BrainSnapshot>("GET", "/api/brain"),
  runs: () => call<Run[]>("GET", "/api/runs"),
  run: (id: string) => call<Run>("GET", `/api/runs/${id}`),
  start: (brief: CampaignBrief) => call<Run>("POST", "/api/runs", brief),
  review: (id: string, creativeIds: string[], decision: "approve" | "reject") =>
    call<Run>("POST", `/api/runs/${id}/review`, { creativeIds, decision }),
  launch: (id: string) => call<Run>("POST", `/api/runs/${id}/launch`),
  simulate: (id: string, days: number) => call<Run>("POST", `/api/runs/${id}/simulate`, { days }),
  optimize: (id: string) => call<Run>("POST", `/api/runs/${id}/optimize`),
  nextRound: (id: string) => call<Run>("POST", `/api/runs/${id}/next-round`),
  reset: () => call<{ ok: boolean }>("POST", "/api/reset"),
};
