import { useState } from "react";
import { FEATURE_LABELS, type BrainSnapshot, type Creative, type Run } from "../../../shared/types";
import { Citations } from "./Citations";

const STATUS_LABEL: Record<Creative["status"], string> = {
  needs_revision: "Needs revision",
  blocked: "Blocked",
  pending_approval: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
  live: "Live",
  paused: "Paused",
};
const STATUS_TONE: Record<Creative["status"], string> = {
  needs_revision: "warn",
  blocked: "bad",
  pending_approval: "warn",
  approved: "ok",
  rejected: "bad",
  live: "accent",
  paused: "",
};

function MetaPreview({ c, brain }: { c: Creative; brain: BrainSnapshot }) {
  const model = brain.inventory.find((i) => c.citations.includes(`inventory:${i.id}`));
  const spec = brain.channels.meta;
  const cut = c.primaryText.length > spec.primaryTextTruncateAt;
  return (
    <div className="fb">
      <div className="fb-head">
        <div className="avatar">SR</div>
        <div>
          <b>Summit Ridge Powersports</b>
          <small>Sponsored</small>
        </div>
      </div>
      <p className="fb-text">
        {cut ? c.primaryText.slice(0, spec.primaryTextTruncateAt).trimEnd() : c.primaryText}
        {cut && <span className="see-more">… See more</span>}
      </p>
      <div className={`fb-img ${model?.category ?? "service"}`} title={c.imagePrompt}>
        <span>{model?.model ?? "Service department"}</span>
        <small>Image brief: {c.imagePrompt}</small>
      </div>
      <div className="fb-foot">
        <div>
          <small>SUMMITRIDGE.EXAMPLE</small>
          <b>{c.headline}</b>
          <span>{c.description}</span>
        </div>
        <button type="button" tabIndex={-1}>{c.cta}</button>
      </div>
    </div>
  );
}

function GooglePreview({ c }: { c: Creative }) {
  return (
    <div className="gad">
      <div className="g-top">
        <b>Sponsored</b>
        <span>summitridge.example › offers</span>
      </div>
      <div className="g-h">{c.headline} | Summit Ridge Powersports</div>
      <p>{c.description}</p>
    </div>
  );
}

function CreativeCard({
  c,
  brain,
  onReview,
  busy,
}: {
  c: Creative;
  brain: BrainSnapshot;
  onReview: (ids: string[], d: "approve" | "reject") => void;
  busy: boolean;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const errors = c.compliance.issues.filter((i) => i.severity === "error");
  const warnings = c.compliance.issues.filter((i) => i.severity === "warning");
  const reviewable = ["pending_approval", "approved", "rejected"].includes(c.status);

  return (
    <article className={`creative ${c.status}`}>
      <header>
        <div>
          <span className="angle-id">{c.angleId}</span>
          <span className="cid">{c.id} · v{c.version}</span>
        </div>
        <span className={`pill ${STATUS_TONE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
      </header>

      {c.channel === "meta" ? <MetaPreview c={c} brain={brain} /> : <GooglePreview c={c} />}
      {c.disclaimer && <p className="disclaimer">{c.disclaimer}</p>}

      <div className="check">
        <div className="check-row">
          <span className={`pill ${c.compliance.passed ? "ok" : "bad"}`}>{c.compliance.passed ? "Rules passed" : `${errors.length} rule error(s)`}</span>
          <span className="score" title={c.compliance.brandNotes}>
            Brand fit <b>{c.compliance.brandScore}</b>/100
          </span>
        </div>
        <p className="fine">{c.compliance.brandNotes}</p>
        {[...errors, ...warnings].map((i, k) => (
          <p key={k} className={`issue ${i.severity}`}>
            <b>{i.ruleId}</b> {i.message}
          </p>
        ))}
        {c.history.length > 0 && (
          <>
            <button className="link" onClick={() => setShowHistory(!showHistory)}>
              {showHistory ? "Hide" : "Show"} {c.history.length} rejected draft{c.history.length > 1 ? "s" : ""}
            </button>
            {showHistory &&
              c.history.map((h) => (
                <div key={h.version} className="history">
                  <small>v{h.version} sent back by compliance</small>
                  {h.report.issues
                    .filter((i) => i.severity === "error")
                    .map((i, k) => (
                      <p key={k} className="issue error"><b>{i.ruleId}</b> {i.message}</p>
                    ))}
                  <p className="fine strike">{h.copy.headline} · {h.copy.primaryText || h.copy.description}</p>
                </div>
              ))}
          </>
        )}
      </div>

      <div className="features">
        {c.features.map((f) => (
          <span key={f} className="feat">{FEATURE_LABELS[f]}</span>
        ))}
      </div>
      <Citations ids={c.citations} brain={brain} />

      {reviewable && (
        <footer>
          <button className={c.status === "approved" ? "primary small" : "small"} disabled={busy || c.status === "approved"} onClick={() => onReview([c.id], "approve")}>
            {c.status === "approved" ? "Approved" : "Approve"}
          </button>
          <button className="ghost small" disabled={busy || c.status === "rejected"} onClick={() => onReview([c.id], "reject")}>
            Reject
          </button>
        </footer>
      )}
    </article>
  );
}

export function CreativeGrid({
  run,
  brain,
  busy,
  onReview,
  onLaunch,
}: {
  run: Run;
  brain: BrainSnapshot;
  busy: string | null;
  onReview: (ids: string[], d: "approve" | "reject") => void;
  onLaunch: () => void;
}) {
  const pending = run.creatives.filter((c) => c.status === "pending_approval");
  const approved = run.creatives.filter((c) => c.status === "approved");
  const revised = run.creatives.filter((c) => c.history.length > 0).length;
  const blocked = run.creatives.filter((c) => c.status === "blocked").length;
  const preLaunch = run.status === "awaiting_approval";

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Creatives</h2>
          <p className="sub">
            {run.creatives.length} variants · {revised} auto-revised after failing compliance · {blocked} blocked
          </p>
        </div>
        {preLaunch && (
          <div className="toolbar">
            <button disabled={!!busy || !pending.length} onClick={() => onReview(pending.map((c) => c.id), "approve")}>
              Approve all that passed ({pending.length})
            </button>
            <button className="primary" disabled={!!busy || !approved.length} onClick={onLaunch}>
              Launch {approved.length} approved
            </button>
          </div>
        )}
      </div>
      {run.brief.channels.map((ch) => (
        <div key={ch}>
          <h3>{brain.channels[ch].label}</h3>
          <div className="creative-grid">
            {run.creatives
              .filter((c) => c.channel === ch)
              .map((c) => (
                <CreativeCard key={c.id} c={c} brain={brain} onReview={onReview} busy={!!busy || !preLaunch} />
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}
