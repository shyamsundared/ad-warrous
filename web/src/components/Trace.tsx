import { useEffect, useRef } from "react";
import type { Run } from "../../../shared/types";

export function Trace({ run }: { run: Run | null }) {
  const end = useRef<HTMLDivElement>(null);
  const n = run?.trace.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [n]);

  return (
    <section className="card trace">
      <h2>Agent trace</h2>
      <p className="sub">Every step each agent took{run ? ` in round ${run.round}` : ""}.</p>
      {!run && <p className="fine">Generate a campaign to see the agents work.</p>}
      <ol>
        {run?.trace.map((t, i) => (
          <li key={i}>
            <span className={`agent ${t.agent}`}>{t.agent}</span>
            <time>{new Date(t.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
            <p>{t.message}</p>
          </li>
        ))}
      </ol>
      <div ref={end} />
    </section>
  );
}
