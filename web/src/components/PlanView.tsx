import type { BrainSnapshot, Run } from "../../../shared/types";
import { Citations } from "./Citations";

export function PlanView({ run, brain }: { run: Run; brain: BrainSnapshot }) {
  const plan = run.plan!;
  const offer = brain.offers.find((o) => o.id === plan.offerId);
  const audience = brain.audiences.find((a) => a.id === plan.audienceId);
  const models = plan.modelIds.map((id) => brain.inventory.find((i) => i.id === id)?.model ?? id);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Plan · Round {run.round}</h2>
          <p className="sub">{plan.name}</p>
        </div>
        {run.round > 1 && <span className="pill accent">Uses {run.learningsUsed.length} learnings</span>}
      </div>
      <dl className="facts">
        <div><dt>Offer</dt><dd>{offer?.title ?? plan.offerId}</dd></div>
        <div><dt>Audience</dt><dd>{audience?.name ?? plan.audienceId}</dd></div>
        <div><dt>Models</dt><dd>{models.length ? models.join(", ") : "All units (service)"}</dd></div>
        <div><dt>Channels · budget</dt><dd>{run.brief.channels.join(", ")} · ${run.brief.dailyBudget}/day</dd></div>
      </dl>
      <p className="rationale">{plan.rationale}</p>
      <h3>Angles to A/B test</h3>
      <div className="angles">
        {plan.angles.map((a) => (
          <div key={a.id} className="mini">
            <span className="angle-id">{a.id}</span>
            <b>{a.name}</b>
            <p className="fine">{a.hypothesis}</p>
          </div>
        ))}
      </div>
      <Citations ids={plan.citations} brain={brain} />
    </section>
  );
}
