/**
 * plan → outputs → R script → R → compare. Every statistic the engine produced
 * must be printed by the generated script under the same name and agree.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expectedValues } from "@/lib/results-chapter/r/expected";
import { datasetToCsv, generateRScript } from "@/lib/results-chapter/r/generate";
import { prepare, runPlan } from "@/lib/results-chapter/run";
import type { AnalysisOutput } from "@/lib/results-chapter/types";
import type { Case } from "./cases";

/** Relative difference allowed. Iterative fits stop at slightly different points, hence not zero. */
export const TOLERANCE = 1e-6;

export interface Comparison {
  name: string;
  outputs: AnalysisOutput[];
  compared: number;
  /** Largest relative difference. */
  worst: { id: string; difference: number };
  problems: string[];
  /** Analyses or parts the engine refused, with the reason. */
  refused: string[];
}

export function roundTrip(c: Case, folder: string): Comparison {
  const outputs = runPlan(c.dataset, c.plan);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "clean_data.csv"), datasetToCsv(c.dataset));
  writeFileSync(join(folder, "analysis.R"), generateRScript(c.dataset, c.plan, outputs));
  const r = spawnSync("Rscript", ["analysis.R"], { cwd: folder, encoding: "utf8", env: { ...process.env, DIGITS: "15" }, timeout: 120_000 });
  const problems: string[] = [];
  if (r.status !== 0) problems.push(`R stopped: ${(r.stderr || r.error?.message || "").trim().split("\n").slice(-6).join(" | ")}`);
  const printed = new Map<string, number>();
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = /^([a-z][\w.]*\.\S+)\s+(-?(?:\d[\d.]*(?:e[+-]?\d+)?|Inf)|NaN|NA)(?:\s|$)/.exec(line);
    if (!m) continue;
    if (printed.has(m[1])) problems.push(`${m[1]} was printed twice`);
    printed.set(m[1], m[2] === "Inf" ? Infinity : m[2] === "-Inf" ? -Infinity : Number(m[2]));
  }
  const expected = outputs.flatMap((o) => expectedValues(o, true));
  const worst = { id: "", difference: 0 };
  let compared = 0;
  for (const { id, value, tolerance = TOLERANCE } of expected) {
    const found = printed.get(id);
    if (found === undefined) { problems.push(`${id} = ${value} is not printed by R`); continue; }
    compared++;
    const difference = found === value ? 0 : Math.abs(found - value) / Math.max(Math.abs(value), /\.(p|statistic)$/.test(id) ? 1e-300 : 1e-3);   // near 0, compare the absolute gap
    if (difference > worst.difference && tolerance === TOLERANCE) Object.assign(worst, { id, difference });
    if (!(difference <= tolerance)) problems.push(`${id}: engine ${value}, R ${found}`);
  }
  const known = new Set(expected.map((e) => e.id));
  for (const [id, value] of printed) if (!known.has(id) && !Number.isNaN(value)) problems.push(`${id} = ${value} is printed by R but not checked`);
  const refused = outputs.flatMap((o) => o.results.filter((x) => x.result.status === "refused").map((x) => `${o.spec.id}.${x.key}: ${x.result.refusal ?? ""}`));
  return { name: c.name, outputs, compared, worst, problems, refused };
}
export { prepare };
