import type { BrainSnapshot } from "../../../shared/types";

/** Knowledge-base citations; hover shows the chunk text the agent relied on. */
export function Citations({ ids, brain }: { ids: string[]; brain: BrainSnapshot }) {
  return (
    <div className="citations">
      {[...new Set(ids)].map((id) => {
        const chunk = brain.chunks.find((c) => c.id === id);
        return (
          <span key={id} className={`cite ${chunk ? chunk.kind : "unknown"}`} title={chunk ? `${chunk.title}\n\n${chunk.text}` : "Not in the knowledge base"}>
            {id}
          </span>
        );
      })}
    </div>
  );
}
