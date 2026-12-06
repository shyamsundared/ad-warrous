import type { Run } from "../../../shared/types";

const STEPS = [
  { label: "Brain", hint: "Load and retrieve knowledge" },
  { label: "Plan", hint: "Offer, audience, angles" },
  { label: "Create", hint: "Write variants per channel" },
  { label: "Comply", hint: "Rules + brand check, auto-revise" },
  { label: "Approve", hint: "Human in the loop" },
  { label: "Launch", hint: "Push to ad platforms" },
  { label: "Learn", hint: "Optimize, write learnings back" },
];

function activeIndex(run: Run | null): number {
  if (!run) return 0;
  switch (run.status) {
    case "planning":
      return 1;
    case "generating":
      return 2;
    case "checking":
      return 3;
    case "awaiting_approval":
      return 4;
    case "launching":
      return 5;
    case "live":
      return 6;
    case "optimized":
      return 7;
    default:
      return 0;
  }
}

export function Stepper({ run }: { run: Run | null }) {
  const at = activeIndex(run);
  return (
    <ol className="stepper">
      {STEPS.map((s, i) => (
        <li key={s.label} className={i < at ? "done" : i === at ? "active" : ""}>
          <span className="num">{i < at ? "✓" : i + 1}</span>
          <span className="txt">
            <b>{s.label}</b>
            <small>{s.hint}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}
