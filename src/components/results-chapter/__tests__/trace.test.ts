import { beforeAll, describe, expect, it } from "vitest";
import type { TableCell } from "@/lib/results-chapter/types";
import { createLocalEngine, type FinishedRun } from "../engine";
import { labelOf, planColumns } from "../plan-words";
import { SAMPLE_STUDY } from "../sample/study";
import { traceCell, traceIndex, traceProse, type Entry } from "../trace";

describe("finding the test behind a printed number", () => {
  let run: FinishedRun;
  let entriesOf: (analysisId: string) => Entry[];

  beforeAll(async () => {
    const engine = createLocalEngine();
    await engine.adopt(SAMPLE_STUDY.workbook);
    const { dataset } = await engine.clean(SAMPLE_STUDY.overrides);
    run = await engine.run(SAMPLE_STUDY.overrides, SAMPLE_STUDY.plan, () => {});
    const columns = planColumns(dataset, SAMPLE_STUDY.plan.derivations);
    const index = traceIndex(run.outputs, (id) => labelOf(columns, id));
    entriesOf = (id) => index.get(run.outputs.find((o) => o.spec.id === id)!) ?? [];
  });

  const prose = (text: string, analysisId: string) =>
    traceProse(text, text, 0, entriesOf(analysisId)).flatMap((s) => (s.trace ? [{ text: s.text, id: s.trace.entries[0].id, value: s.trace.entries[0].value, code: s.trace.code }] : []));

  it("runs every analysis in the sample without refusing one", () => {
    expect(run.outputs).toHaveLength(SAMPLE_STUDY.plan.analyses.length);
    expect(run.outputs.flatMap((o) => o.results).every(({ result }) => result.status !== "refused")).toBe(true);
  });

  it("tells a coefficient from an equal limit in the sentence beside it", () => {
    const text = "a correlation between serum ferritin and height Z score (ρ = −0.62; 95% CI −0.74 to −0.46; P <0.001; n = 90)";
    const found = prose(text, "ferritin_growth");
    expect(found.map((f) => f.text)).toEqual(["0.62", "0.74", "0.46", "0.001", "90"]);
    expect(found[0].id).toMatch(/\.e1$/);
    expect(found[1].id).toMatch(/\.low$/);
    expect(found[2].id).toMatch(/\.high$/);
    expect(found[3].value).toBeLessThan(0.001);
    expect(found.every((f) => f.code !== null)).toBe(true);
  });

  it("matches a percentage to the share the script reports", () => {
    const [sensitivity, low] = prose("a sensitivity of 76.3% (95% CI 60.8 to 87.0)", "ferritin_cutoff");
    expect(sensitivity.value).toBeCloseTo(0.763, 3);
    expect(low.id).toMatch(/\.low$/);
  });

  it("leaves table numbers, the 95 of a confidence interval and invented values alone", () => {
    expect(prose("Table 5.2 gives the 95% CI and a mean of 123.456", "short_vs_not")).toEqual([]);
  });

  it("does not guess whole numbers in text that belongs to no analysis", () => {
    const text = "Values were missing for vitamin D (11) and height Z score (1).";
    expect(traceProse(text, text, 0, entriesOf("children"), false)).toEqual([{ text }]);
  });

  it("traces nearly every number printed in the tables", () => {
    let printed = 0;
    let traced = 0;
    for (const output of run.outputs) {
      for (const table of output.tables) {
        for (const row of table.rows) {
          row.slice(1).forEach((cell: TableCell) => {
            if (!/\d/.test(cell.text)) return;
            printed += 1;
            if (traceCell(cell, `${row[0].text} ${table.title}`, entriesOf(output.spec.id))) traced += 1;
          });
        }
      }
    }
    expect(printed).toBeGreaterThan(80);
    expect(traced / printed).toBeGreaterThan(0.95);
  });
});
