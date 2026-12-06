import { FEATURE_LABELS, cpl, ctr, type Creative, type Metrics, type Run } from "../../../shared/types";

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const usd2 = (n: number | null) => (n == null ? "—" : `$${n.toFixed(2)}`);

function totals(creatives: Creative[]): Metrics {
  return creatives.reduce<Metrics>(
    (t, c) => ({
      impressions: t.impressions + (c.metrics?.impressions ?? 0),
      clicks: t.clicks + (c.metrics?.clicks ?? 0),
      leads: t.leads + (c.metrics?.leads ?? 0),
      spend: t.spend + (c.metrics?.spend ?? 0),
    }),
    { impressions: 0, clicks: 0, leads: 0, spend: 0 },
  );
}

export function Results({
  run,
  parent,
  busy,
  onSimulate,
  onOptimize,
  onNextRound,
}: {
  run: Run;
  parent?: Run;
  busy: string | null;
  onSimulate: (days: number) => void;
  onOptimize: () => void;
  onNextRound: () => void;
}) {
  const launched = run.creatives.filter((c) => c.platformAdId);
  const t = totals(launched);
  const runCpl = cpl(t);
  const parentCpl = parent ? cpl(totals(parent.creatives.filter((c) => c.platformAdId))) : null;
  const delta = runCpl != null && parentCpl != null ? (runCpl - parentCpl) / parentCpl : null;
  const maxCpl = Math.max(...launched.map((c) => cpl(c.metrics) ?? 0), 1);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Results &amp; learning · Round {run.round}</h2>
          <p className="sub">
            Simulated delivery: performance depends on each ad's copy features plus noise. Day {run.daysLive}.
          </p>
        </div>
        <div className="toolbar">
          <button disabled={!!busy} onClick={() => onSimulate(7)}>Run 7 days</button>
          <button className="primary" disabled={!!busy || run.daysLive === 0 || run.status === "optimized"} onClick={onOptimize}>
            Optimize &amp; learn
          </button>
          <button className="primary" disabled={!!busy || run.status !== "optimized"} onClick={onNextRound}>
            Start round {run.round + 1} with learnings
          </button>
        </div>
      </div>

      <div className="kpis">
        <div><small>Spend</small><b>{usd(t.spend)}</b></div>
        <div><small>Leads</small><b>{t.leads}</b></div>
        <div><small>CTR</small><b>{(ctr(t) * 100).toFixed(2)}%</b></div>
        <div>
          <small>Cost per lead</small>
          <b>{usd2(runCpl)}</b>
          {delta != null && (
            <span className={`delta ${delta < 0 ? "good" : "bad"}`}>
              {delta < 0 ? "▼" : "▲"} {Math.abs(delta * 100).toFixed(0)}% vs round {parent!.round}
            </span>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table className="results">
          <thead>
            <tr>
              <th>Ad</th><th>Status</th><th className="num">Clicks</th><th className="num">Leads</th><th className="num">Spend</th><th>Cost per lead</th><th>Optimizer</th>
            </tr>
          </thead>
          <tbody>
            {launched.map((c) => {
              const v = cpl(c.metrics);
              const d = run.decisions.find((x) => x.creativeId === c.id);
              return (
                <tr key={c.id}>
                  <td>
                    <b>{c.headline}</b>
                    <div className="fine">{c.channel === "meta" ? "Meta" : "Google"} · {c.angleId} · {c.features.map((f) => FEATURE_LABELS[f]).join(", ") || "no tracked features"}</div>
                  </td>
                  <td><span className={`pill ${c.status === "live" ? "accent" : ""}`}>{c.status}</span></td>
                  <td className="num">{c.metrics?.clicks ?? 0}</td>
                  <td className="num">{c.metrics?.leads ?? 0}</td>
                  <td className="num">{usd(c.metrics?.spend ?? 0)}</td>
                  <td>
                    <div className="bar-cell">
                      <span className="bar" style={{ width: `${((v ?? 0) / maxCpl) * 100}%` }} />
                      <span>{usd2(v)}</span>
                    </div>
                  </td>
                  <td>{d ? <span className={`pill ${d.action === "pause" ? "bad" : d.action === "scale" ? "ok" : ""}`} title={d.reason}>{d.action}</span> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {run.decisions.length > 0 && (
        <ul className="decisions">
          {run.decisions.filter((d) => d.action !== "keep").map((d) => (
            <li key={d.creativeId}><b>{d.action === "pause" ? "Paused" : "Scaled"} {d.creativeId}</b>: {d.reason}</li>
          ))}
        </ul>
      )}

      {run.status === "optimized" && (
        <>
          <h3>Written back to the knowledge base</h3>
          {run.learningsWritten.length ? (
            <ul className="learnings">
              {run.learningsWritten.map((l) => (
                <li key={l.id} className="new">
                  <div className="learning-top">
                    {l.feature && (
                      <span className={`pill ${l.direction === "positive" ? "ok" : "bad"}`}>
                        {l.direction === "positive" ? "▲ do" : "▼ avoid"}: {FEATURE_LABELS[l.feature]}
                      </span>
                    )}
                  </div>
                  <p>{l.insight}</p>
                  <p className="fine">{l.evidence}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="fine">No copy feature moved cost per lead by 15% or more, so nothing was written.</p>
          )}
        </>
      )}
    </section>
  );
}
