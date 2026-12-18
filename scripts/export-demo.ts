/**
 * Exports the deterministic demo dataset (the same one the mock API uses)
 * to backend/crm/fixtures/demo.json so Django can seed identical data.
 *
 *   npm run export-demo
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generateDatabase } from "../src/mock-data/generate";
import { CLINIC } from "../src/mock-data/seeds";

const out = resolve(__dirname, "../backend/crm/fixtures/demo.json");
const db = generateDatabase(new Date());
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ clinic: CLINIC, ...db }));
console.log(`Wrote ${out}`);
console.log(
  Object.entries(db)
    .filter(([, v]) => Array.isArray(v))
    .map(([k, v]) => `${k}: ${(v as unknown[]).length}`)
    .join(" · "),
);
