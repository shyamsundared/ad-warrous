import "./env";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import type { HealthInfo } from "../shared/types";
import { loadBrain, resetLearnings } from "./brain/brain";
import { createLLM } from "./llm/llm";
import { Engine } from "./pipeline";

const llm = createLLM();
const engine = new Engine(llm);
const app = express();
app.use(express.json());

app.get("/api/health", (_req, res) => {
  const info: HealthInfo = { mode: llm?.provider ?? "mock", model: llm?.model ?? null };
  res.json(info);
});

app.get("/api/brain", (_req, res) => {
  res.json(loadBrain());
});

app.get("/api/runs", (_req, res) => {
  res.json(engine.list());
});

app.post("/api/runs", (req, res) => {
  res.status(202).json(engine.start(req.body));
});

app.get("/api/runs/:id", (req, res) => {
  res.json(engine.get(req.params.id));
});

app.post("/api/runs/:id/review", (req, res) => {
  const { creativeIds, decision } = req.body as { creativeIds: string[]; decision: "approve" | "reject" };
  res.json(engine.review(req.params.id, creativeIds ?? [], decision === "reject" ? "reject" : "approve"));
});

app.post("/api/runs/:id/launch", async (req, res) => {
  res.json(await engine.launch(req.params.id));
});

app.post("/api/runs/:id/simulate", async (req, res) => {
  res.json(await engine.simulate(req.params.id, Number(req.body?.days) || 7));
});

app.post("/api/runs/:id/optimize", async (req, res) => {
  res.json(await engine.optimize(req.params.id));
});

app.post("/api/runs/:id/next-round", (req, res) => {
  res.status(202).json(engine.nextRound(req.params.id));
});

app.post("/api/reset", (_req, res) => {
  resetLearnings();
  engine.reset();
  res.json({ ok: true });
});

// Serve the built dashboard when it exists (npm start).
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status ?? 500).json({ error: err.message });
});

const port = Number(process.env.API_PORT ?? 8787);
app.listen(port, () => {
  console.log(`Ad engine API on http://localhost:${port} (${llm ? `${llm.provider}: ${llm.model}` : "mock mode"})`);
});
