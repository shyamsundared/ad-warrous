import { useState } from "react";
import { CHANNELS, type BrainSnapshot, type CampaignBrief, type Channel } from "../../../shared/types";

const PRESETS = [
  "Sell more ATVs and side-by-sides this winter with the financing offer",
  "Push the snowmobile rebate before the first big snowfall",
  "Fill the service bay: winterization for current owners",
];

export function BriefForm({
  brain,
  disabled,
  onSubmit,
}: {
  brain: BrainSnapshot | null;
  disabled: boolean;
  onSubmit: (b: CampaignBrief) => void;
}) {
  const [goal, setGoal] = useState(PRESETS[0]);
  const [offerId, setOfferId] = useState("");
  const [audienceId, setAudienceId] = useState("");
  const [channels, setChannels] = useState<Channel[]>([...CHANNELS]);
  const [variants, setVariants] = useState(4);
  const [budget, setBudget] = useState(200);

  const toggle = (c: Channel) => setChannels((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>Campaign brief</h2>
          <p className="sub">What a marketer types. Leave offer and audience on "Planner decides" to let the agent choose from the knowledge base.</p>
        </div>
      </div>
      <form
        className="brief"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ goal, offerId: offerId || undefined, audienceId: audienceId || undefined, channels, variantsPerChannel: variants, dailyBudget: budget });
        }}
      >
        <label className="full">
          Goal
          <textarea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} />
        </label>
        <div className="presets full">
          {PRESETS.map((p) => (
            <button type="button" key={p} className={`chip ${p === goal ? "on" : ""}`} onClick={() => setGoal(p)}>
              {p}
            </button>
          ))}
        </div>
        <label>
          Offer
          <select value={offerId} onChange={(e) => setOfferId(e.target.value)}>
            <option value="">Planner decides</option>
            {brain?.offers.map((o) => {
              const expired = !(o.validFrom <= brain.today && brain.today <= o.validTo);
              return (
                <option key={o.id} value={o.id}>
                  {o.title}{expired ? " (expired)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <label>
          Audience
          <select value={audienceId} onChange={(e) => setAudienceId(e.target.value)}>
            <option value="">Planner decides</option>
            {brain?.audiences.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Channels</legend>
          {CHANNELS.map((c) => (
            <label key={c} className="check">
              <input type="checkbox" checked={channels.includes(c)} onChange={() => toggle(c)} />
              {brain?.channels[c].label.split(" (")[0] ?? c}
            </label>
          ))}
        </fieldset>
        <div className="row2">
          <label>
            Variants per channel
            <input type="number" min={1} max={4} value={variants} onChange={(e) => setVariants(Number(e.target.value))} />
          </label>
          <label>
            Daily budget ($)
            <input type="number" min={10} step={10} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
          </label>
        </div>
        <div className="full actions">
          <button className="primary" type="submit" disabled={disabled || !channels.length || !goal.trim()}>
            Generate campaign
          </button>
        </div>
      </form>
    </section>
  );
}
