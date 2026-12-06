// Load ad-engine/.env (if present) before anything reads process.env.
// Keys stay on this machine; .env is git-ignored.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
