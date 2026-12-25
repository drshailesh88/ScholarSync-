/**
 * Runs every standard dataset through the engine, the generated R script and the
 * chapter. Needs Rscript with survival, pROC, lme4, lmerTest and car; the R half is
 * skipped where R is missing. Reports: node_modules/.bin/tsx eval/results-chapter/r-roundtrip/report.ts
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkProse, writeChapter } from "@/lib/results-chapter/write";
import { runPlan } from "@/lib/results-chapter/run";
import type { AnalysisSpec } from "@/lib/results-chapter/types";
import { cases } from "./cases";
import { roundTrip } from "./roundtrip";

const all = cases();
const packages = ["survival", "pROC", "lme4", "lmerTest", "car"];
const hasR = spawnSync("Rscript", ["-e", `cat(all(c(${packages.map((p) => `"${p}"`).join(",")}) %in% rownames(installed.packages())))`], { encoding: "utf8" }).stdout?.includes("TRUE") ?? false;

it("covers every kind of analysis", () => {
  const every: Record<AnalysisSpec["type"], true> = { describe: true, compare_groups: true, paired: true, correlation: true, regression: true, survival: true, roc: true, diagnostic: true, agreement: true };
  expect(new Set(all.flatMap((c) => c.plan.analyses.map((a) => a.type)))).toEqual(new Set(Object.keys(every)));
});

describe.skipIf(!hasR)("R gives the same numbers", () => {
  const folder = hasR ? mkdtempSync(join(tmpdir(), "roundtrip-")) : "";
  it.each(all.map((c) => [c.name, c] as const))("%s", (name, c) => {
    const r = roundTrip(c, join(folder, name.replace(/\W+/g, "_")));
    expect(r.problems).toEqual([]);
    expect(r.compared).toBeGreaterThan(20);
  }, 120_000);
});

describe("the chapter", () => {
  it.each(all.map((c) => [c.name, c] as const))("%s: every number can be traced", (_, c) => {
    const outputs = runPlan(c.dataset, c.plan);
    const chapter = writeChapter(c.dataset, c.plan, outputs);
    for (const b of chapter.blocks) if (b.type === "paragraph") expect(checkProse(b.text, outputs).problems, b.text).toEqual([]);
    expect(chapter.teaching).toHaveLength(outputs.filter((o) => o.results.some((r) => r.result.status === "ok")).length);
    const text = JSON.stringify([chapter.blocks, chapter.tables, chapter.methodsParagraph, chapter.teaching]);
    expect(text).not.toMatch(/undefined|NaN|\[object|"0\.000"/);
  }, 60_000);
});
