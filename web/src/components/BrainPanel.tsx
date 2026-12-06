import { useState } from "react";
import { FEATURE_LABELS, type BrainSnapshot } from "../../../shared/types";

const TABS = ["Offers", "Inventory", "Audiences", "Rules", "Learnings", "Brand"] as const;
type Tab = (typeof TABS)[number];

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

export function BrainPanel({ brain, newIds }: { brain: BrainSnapshot | null; newIds: string[] }) {
  const [tab, setTab] = useState<Tab>("Offers");
  const [open, setOpen] = useState(true);
  if (!brain) return <section className="card muted">Loading knowledge base…</section>;

  const counts: Record<Tab, number> = {
    Offers: brain.offers.length,
    Inventory: brain.inventory.length,
    Audiences: brain.audiences.length,
    Rules: brain.rules.length,
    Learnings: brain.learnings.length,
    Brand: brain.chunks.filter((c) => c.kind === "brand").length,
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Knowledge base</h2>
          <p className="sub">
            The "brain": {brain.chunks.length} citable chunks from <code>knowledge-base/</code>. Demo date {brain.today}.
          </p>
        </div>
        <button className="ghost small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Collapse" : "Expand"}
        </button>
      </div>
      {open && (
        <>
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
                {t} <span className="count">{counts[t]}</span>
              </button>
            ))}
          </div>
          <div className="tab-body">
            {tab === "Offers" && (
              <table>
                <thead>
                  <tr><th>Offer</th><th>Models</th><th>Valid</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {brain.offers.map((o) => {
                    const active = o.validFrom <= brain.today && brain.today <= o.validTo;
                    return (
                      <tr key={o.id}>
                        <td><b>{o.title}</b><div className="fine">{o.disclaimer}</div></td>
                        <td>{o.modelIds.length ? o.modelIds.map((id) => brain.inventory.find((i) => i.id === id)?.model ?? id).join(", ") : "All units"}</td>
                        <td className="nowrap">{o.validFrom} → {o.validTo}</td>
                        <td><span className={`pill ${active ? "ok" : "bad"}`}>{active ? "Active" : "Expired"}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {tab === "Inventory" && (
              <table>
                <thead>
                  <tr><th>Model</th><th>Category</th><th>MSRP</th><th>In stock</th></tr>
                </thead>
                <tbody>
                  {brain.inventory.map((i) => (
                    <tr key={i.id}>
                      <td><b>{i.model}</b><div className="fine">{i.highlights.join(" · ")}</div></td>
                      <td>{i.category}</td>
                      <td>{money(i.msrp)}</td>
                      <td><span className={`pill ${i.inStock > 0 ? "ok" : "bad"}`}>{i.inStock}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === "Audiences" && (
              <div className="grid2">
                {brain.audiences.map((a) => (
                  <div key={a.id} className="mini">
                    <b>{a.name}</b>
                    <p className="fine">{a.definition}</p>
                    <p><small>Wants:</small> {a.motivations.join(", ")}</p>
                    <p><small>Objections:</small> {a.objections.join(", ")}</p>
                  </div>
                ))}
              </div>
            )}
            {tab === "Rules" && (
              <ul className="rules">
                {brain.rules.map((r) => (
                  <li key={r.id}>
                    <span className="rule-id">{r.id}</span>
                    <div>
                      <b>{r.name}</b>
                      <p className="fine">{r.description}{r.phrases ? ` Banned: ${r.phrases.join(", ")}.` : ""}{r.text ? ` Required: "${r.text}"` : ""}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {tab === "Learnings" && (
              <ul className="learnings">
                {[...brain.learnings].reverse().map((l) => (
                  <li key={l.id} className={newIds.includes(l.id) ? "new" : ""}>
                    <div className="learning-top">
                      <span className="pill">{l.round === 0 ? "Historical" : `Round ${l.round}`}</span>
                      {l.feature && (
                        <span className={`pill ${l.direction === "positive" ? "ok" : "bad"}`}>
                          {l.direction === "positive" ? "▲ do" : "▼ avoid"}: {FEATURE_LABELS[l.feature]}
                        </span>
                      )}
                      {newIds.includes(l.id) && <span className="pill accent">just written</span>}
                    </div>
                    <p>{l.insight}</p>
                    <p className="fine">{l.evidence}</p>
                  </li>
                ))}
              </ul>
            )}
            {tab === "Brand" && (
              <div className="grid2">
                {brain.chunks.filter((c) => c.kind === "brand").map((c) => (
                  <div key={c.id} className="mini">
                    <b>{c.title.replace("Brand: ", "")}</b>
                    <p className="fine pre">{c.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
