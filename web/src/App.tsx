import { useCallback, useEffect, useState } from "react";
import type { BrainSnapshot, HealthInfo, Run } from "../../shared/types";
import { api } from "./api";
import { BrainPanel } from "./components/BrainPanel";
import { BriefForm } from "./components/BriefForm";
import { CreativeGrid } from "./components/CreativeGrid";
import { PlanView } from "./components/PlanView";
import { Results } from "./components/Results";
import { Stepper } from "./components/Stepper";
import { Trace } from "./components/Trace";

const WORKING = new Set(["planning", "generating", "checking", "launching"]);

const upsert = (runs: Run[], r: Run) => (runs.some((x) => x.id === r.id) ? runs.map((x) => (x.id === r.id ? r : x)) : [r, ...runs]);

export function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [brain, setBrain] = useState<BrainSnapshot | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = runs.find((r) => r.id === runId) ?? null;
  const parent = run?.parentRunId ? runs.find((r) => r.id === run.parentRunId) : undefined;

  const refresh = useCallback(async () => {
    const [rs, b] = await Promise.all([api.runs(), api.brain()]);
    setRuns(rs);
    setBrain(b);
  }, []);

  // Initial load, retried while the API server boots.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (let attempt = 0; attempt < 20 && !cancelled; attempt++) {
        try {
          setHealth(await api.health());
          await refresh();
          setError(null);
          return;
        } catch (e) {
          if (attempt === 19) setError(e instanceof Error ? e.message : String(e));
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // Poll while the agents are working.
  const working = !!run && WORKING.has(run.status);
  useEffect(() => {
    if (!working || !runId) return;
    const t = setInterval(async () => {
      try {
        const r = await api.run(runId);
        setRuns((rs) => upsert(rs, r));
        if (!WORKING.has(r.status)) void refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 600);
    return () => clearInterval(t);
  }, [working, runId, refresh]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      const r = await fn();
      if (r && typeof r === "object" && "trace" in r) {
        setRuns((rs) => upsert(rs, r as Run));
        setRunId((r as Run).id);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const reset = () =>
    act("Resetting", async () => {
      await api.reset();
      setRunId(null);
    });

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden>
            <svg viewBox="0 0 24 24" width="18" height="18"><path d="M3 19 L9.5 8 L13 13.5 L15.5 10 L21 19 Z" fill="currentColor" /></svg>
          </div>
          <div>
            <h1>Ad Engine</h1>
            <p>Knowledge base in, compliant ads out, results back into the knowledge base.</p>
          </div>
        </div>
        <div className="topbar-right">
          {health && (
            <span className={`mode ${health.mode}`} title={health.mode === "mock" ? "Set GEMINI_API_KEY or ANTHROPIC_API_KEY to use a real model" : undefined}>
              {health.mode === "mock" ? "Mock mode (offline)" : `${health.mode === "gemini" ? "Gemini" : "Claude"} · ${health.model}`}
            </span>
          )}
          <button className="ghost" onClick={reset} disabled={!!busy}>
            Reset demo
          </button>
        </div>
      </header>

      <Stepper run={run} />

      {error && (
        <div className="banner error" role="alert">
          {error}
          <button className="link" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      <div className="layout">
        <main>
          <BrainPanel brain={brain} newIds={run?.learningsWritten.map((l) => l.id) ?? []} />

          <BriefForm brain={brain} disabled={!!busy || working} onSubmit={(b) => act("Starting", () => api.start(b))} />

          {runs.length > 0 && (
            <nav className="run-tabs" aria-label="Campaign rounds">
              {[...runs].reverse().map((r) => (
                <button key={r.id} className={r.id === runId ? "active" : ""} onClick={() => setRunId(r.id)}>
                  Round {r.round}
                  <span>{r.plan?.name ?? r.brief.goal}</span>
                </button>
              ))}
            </nav>
          )}

          {run?.status === "error" && <div className="banner error">Run failed: {run.error}</div>}
          {run && !run.plan && run.status !== "error" && <div className="card muted pulse">Planner is reading the knowledge base…</div>}
          {run?.plan && brain && <PlanView run={run} brain={brain} />}
          {run && run.plan && !run.creatives.length && run.status !== "error" && (
            <div className="card muted pulse">Writing creatives and running compliance checks…</div>
          )}
          {run && run.creatives.length > 0 && brain && (
            <CreativeGrid
              run={run}
              brain={brain}
              busy={busy}
              onReview={(ids, d) => act(d === "approve" ? "Approving" : "Rejecting", () => api.review(run.id, ids, d))}
              onLaunch={() => act("Launching", () => api.launch(run.id))}
            />
          )}
          {run && (run.status === "live" || run.status === "optimized") && (
            <Results
              run={run}
              parent={parent}
              busy={busy}
              onSimulate={(d) => act("Simulating", () => api.simulate(run.id, d))}
              onOptimize={() => act("Optimizing", () => api.optimize(run.id))}
              onNextRound={() => act("Starting next round", () => api.nextRound(run.id))}
            />
          )}
        </main>
        <aside>
          <Trace run={run} />
        </aside>
      </div>
    </div>
  );
}
