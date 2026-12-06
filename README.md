<img width="1106" height="782" alt="Screenshot 2026-12-07 at 5 05 06 AM" src="https://github.com/user-attachments/assets/6b6e865f-77bd-4b37-bc4a-dc9362a3f1a5" />




# Ad Engine

A working prototype of **knowledge base → automated ad creatives → compliance → launch → learning loop**, built for a dealership marketing context (automotive / powersports).

You give it a brief ("sell more ATVs this winter with the financing offer"). Agents read the dealer's knowledge base, plan the campaign, write Meta and Google Search ads, check every ad against legal and brand rules (auto-revising failures), wait for a human to approve, launch, read results, pause losers and scale winners. Then they write what they learned back into the knowledge base, so the next round is better.

## Run it

```bash
npm install
npm run dev          # API on :8787, dashboard on http://localhost:5173
```

Runs offline by default (**mock mode**: deterministic agents, no API key needed). To use a real model for planning, copywriting, brand review and insight writing, copy `.env.example` to `.env` and set one key:

| Provider | Key | Default model | Notes |
|---|---|---|---|
| **Gemini** (free tier) | `GEMINI_API_KEY` from [AI Studio](https://aistudio.google.com/apikey) | `gemini-3.5-flash-lite` | Set `GEMINI_MODEL=gemini-3.8-flash` for better copy if your project has quota. Calls are limited to 2 at a time and 429s are retried with backoff. A full round makes ~20 calls, so on the free tier it can take a minute or two. |
| **Claude** | `ANTHROPIC_API_KEY` | `claude-opus-5-5` | Structured outputs via `messages.parse`, adaptive thinking with per-step effort, server-side refusal fallback. |

If both keys are set, Gemini wins unless you set `AD_ENGINE_MODE=claude`. Both providers implement the same `LLM` interface (`server/llm/`), so the agents don't know which one they're talking to.

Other settings: `AD_ENGINE_MODE=mock|gemini|claude`, `AD_ENGINE_MODEL` (Claude model), `GEMINI_MAX_CONCURRENCY`, `AD_ENGINE_TODAY` (demo date, default `2026-12-07` so the seeded offers are active), `API_PORT`.

```bash
npm test            # compliance rules + full pipeline + learning-loop tests
npm run typecheck
npm start           # production build served from the API on :8787
```

## How it works

```mermaid
flowchart LR
  KB[(Knowledge base<br/>brand, offers, inventory,<br/>audiences, rules, learnings)] --> R[Retriever]
  R --> P[Planner agent]
  P --> C[Creative agent]
  C --> Q{Compliance agent<br/>rules + brand judge}
  Q -- fails --> C
  Q -- passes --> H[Human approval]
  H --> L[Launcher → Ad platform adapters]
  L --> M[Metrics]
  M --> O[Optimizer agent<br/>pause / scale]
  O -- learnings --> KB
```

| Piece | File | What it does |
|---|---|---|
| Knowledge base | `knowledge-base/` | Brand guide, offers (with disclaimers and dates), inventory, audiences, channel specs, compliance rules, learnings. Plain files so anyone can read them. |
| Brain loader + retriever | `server/brain/` | Turns the files into ~30 citable chunks; BM25 retrieval builds each agent's grounding context. |
| Planner | `server/agents/planner.ts` | Picks offer, audience, in-stock models and N angles to A/B test. Output is validated against the KB (expired offer → swapped, out-of-stock model → dropped). |
| Creative | `server/agents/creative.ts` | Writes one variant per angle per channel, with exact disclaimers, an image brief, and citations to KB chunks. Revises when compliance sends it back. |
| Compliance | `server/agents/compliance.ts` | **Deterministic rules** for anything legal (character limits, offer disclaimer word for word, every $ and % must match an active offer or MSRP, expired offers, banned phrases, ATV safety line, out-of-stock models, citations) plus an **LLM brand-voice judge**. Up to 2 auto-revisions, then blocked. |
| Ad platforms | `server/adapters/` | `AdPlatform` interface (`createAd`, `setStatus`, `setDailyBudget`, `getInsights`). Ships a simulator where performance depends on copy features plus seeded noise. |
| Optimizer | `server/agents/optimizer.ts` | Pauses ads with CPL > 1.35× median, scales < 0.8×. Computes pooled CPL with vs without each copy feature; features that move CPL ≥ 15% become learnings written back to `knowledge-base/learnings.json`. |
| Orchestrator | `server/pipeline.ts` | Plain-code control flow; the LLM is only used inside steps. Full agent trace per run. |
| Dashboard | `web/` | Brief form, plan, Meta/Google ad previews with compliance results and revision history, approval, results and learnings. |

## Design decisions worth talking about

- **Rules gate, LLM writes.** An LLM never decides whether a legal disclaimer is present or a price is right. Those are code, parameterized by the knowledge base, so legal can change a rule without a deploy. The LLM judges voice, which is subjective.
- **Grounding and citations.** Every creative cites the KB chunks it used. Prices and rates are checked against the KB, so a hallucinated "$500 off" can't ship.
- **Learnings are computed, not invented.** The optimizer computes the statistics in code. Claude only phrases them, and the evidence string attached to each learning is always the computed one.
- **Human in the loop.** Nothing launches without approval. Real adapters should create ads paused and activate only after approval.
- **Swappable edges.** `LLM` interface (Claude or mock), `AdPlatform` interface (simulator or real APIs), retriever (BM25 or vectors). The agents don't change.
- **Structured outputs, either provider.** Every LLM call returns JSON validated against a Zod schema: Claude via `client.beta.messages.parse` + `betaZodOutputFormat` (with server-side refusal fallback), Gemini via `responseJsonSchema` and a Zod parse of the reply.

## Demo script (5 minutes)

1. **Knowledge base**: show Offers (note the expired Black Friday offer), Rules, and Learnings (one historical learning).
2. **Generate** with the default brief. In the trace, watch compliance send back drafts: the ATV safety line missing, "guaranteed approval", a Google headline over 30 characters. Open "Show rejected draft" on a card.
3. Hover a citation chip to show grounding. Point out the brand score.
4. **Approve all → Launch → Run 7 days twice → Optimize & learn.** Losers paused, winners scaled, learnings written (the Learnings tab highlights them).
5. **Start round 2.** The planner reorders angles and the copy applies the learnings (prices in more ads, no question hooks, shorter text). Run 14 days: cost per lead drops ~18% vs round 1.
6. Bonus: pick the expired Black Friday offer in the brief. The planner refuses it and switches offers.

## What's simulated vs real

- **Simulated:** ad delivery and results (`server/adapters/simulator.ts`; the effect sizes are invented), the dealer and brands (fictional), and the mock copywriter (it plants a few mistakes on the first draft so the revision loop is visible).
- **Real:** the orchestration, the rule engine, retrieval, the optimizer math, the knowledge-base write-back, and the Gemini or Claude integration when a key is set.

## Path to production

1. **Data in:** sync inventory from the DMS, offers from OEM incentive feeds, audiences from the CRM/CDP. Move chunks to a vector store.
2. **Real adapters:** Meta Marketing API (campaign → ad set → creative → ad, created `PAUSED`), Google Ads API (responsive search ads). Pull insights on a schedule instead of "Run 7 days".
3. **Images:** send `imagePrompt` to an image model or a template renderer with real unit photos; run a vision check for helmet/safety rules.
4. **Attribution:** measure on matched sales and service ROs, not just leads, with holdout groups.
5. **Statistics:** replace the ±15% threshold with a proper test (Bayesian or bandit allocation) and minimum sample sizes.
6. **Ops:** a database for runs (in-memory today), approval roles and an audit log, multi-dealer tenancy, per-OEM co-op rule packs.
