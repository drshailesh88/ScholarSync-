import { describe, expect, it } from "vitest";
import { REFUSED_KEY, runPlan } from "../runAnalysis";
import type { AnalysisSpec, Row } from "../../types";
import { dataset, noYes, planOf, random, trial } from "./fixtures";

const run = (specs: AnalysisSpec[], data = trial()) => runPlan(data, planOf(specs));
const compare = (over: Partial<Extract<AnalysisSpec, { type: "compare_groups" }>> = {}): AnalysisSpec =>
  ({ id: "a1", title: "By arm", type: "compare_groups", group: "arm", variables: ["age", "relief"], ...over });

describe("runPlan", () => {
  it("chooses a test for each variable and says why", () => {
    const [out] = run([compare({ variables: ["age", "relief", "rare", "grade"] })]);
    const of = (key: string) => out.results.find((r) => r.key === key)?.result;
    expect(of("age")?.method).toMatch(/^(students?_t|welch_t)$/);
    expect(of("age")?.choices.join()).toMatch(/because the values were roughly normal/);
    expect(of("age")?.assumptions.map((a) => a.detail).join()).toMatch(/Shapiro-Wilk/);
    expect(of("relief")?.method).toBe("chi_square");
    expect(of("rare")?.method).toBe("fisher");
    expect(of("rare")?.choices.join()).toMatch(/below 5/);
    expect(of("grade")?.status).toBe("ok");
  });

  describe("pairs of groups for a category", () => {
    // Relief in 27, 15 and 6 of 30; the sexes are spread evenly.
    const three = () => dataset([
      { id: "ward", label: "Ward", kind: "nominal", levels: ["A", "B", "C"].map((v) => ({ value: v, label: v })) },
      { id: "relief", label: "Pain relief", kind: "binary", levels: noYes },
      { id: "even", label: "Even", kind: "binary", levels: noYes },
    ], Array.from({ length: 90 }, (_, i): Row => ({ ward: "ABC"[i % 3], relief: Math.floor(i / 3) < [27, 15, 6][i % 3] ? 1 : 0, even: Math.floor(i / 3) % 2 })));
    const pairs = (over: Partial<Extract<AnalysisSpec, { type: "compare_groups" }>> = {}, id = "relief") => {
      const [out] = run([compare({ group: "ward", variables: [id], ...over })], three());
      return { out, r: out.results.find((x) => x.key === `${id}_posthoc`)?.result };
    };
    type Pair = { a: string; b: string; p: number; pAdjusted: number };

    it("follows a significant overall test with the same test, corrected by Holm's method", () => {
      const { out, r } = pairs();
      expect(r?.method).toBe("pairwise_chi_square");
      const list = r?.details.comparisons as Pair[];
      expect(list.map((c) => c.a + c.b)).toEqual(["BA", "CA", "CB"]);
      // R: p.adjust(c(chisq 27/30 v 15/30, 27/30 v 6/30, 15/30 v 6/30, correct = FALSE), "holm")
      expect(list.map((c) => c.p)).toEqual([expect.closeTo(0.00072323, 7), expect.closeTo(5.05137e-8, 12), expect.closeTo(0.0148509, 6)]);
      expect(list.map((c) => c.pAdjusted)).toEqual([expect.closeTo(0.00144647, 7), expect.closeTo(1.515412e-7, 12), expect.closeTo(0.0148509, 6)]);
      expect(out.tables.some((t) => t.id === "a1_posthoc" && t.rows.length >= 3)).toBe(true);
      expect(out.rCode).toContain('adjust = "holm"');
    });
    it("uses the correction the plan names, and none when the plan says so", () => {
      expect((pairs({ posthoc: "bonferroni" }).r?.details.comparisons as Pair[])[2].pAdjusted).toBeCloseTo(3 * 0.0148509, 5);
      expect(pairs({ posthoc: "none" }).r).toBeUndefined();
    });
    it("stays quiet when the overall test is not significant", () => {
      expect(pairs({}, "even").r).toBeUndefined();
    });
    it("uses Fisher's exact test for every pair when it was used overall", () => {
      expect(pairs({ test: "fisher" }).r?.method).toBe("pairwise_fisher");
    });
  });

  it("uses ranks when the values are skewed", () => {
    const next = random(3);
    const data = trial();
    data.rows.forEach((r) => { r.hb = Number(Math.exp(3 * next()).toFixed(2)) + (next() < 0.1 ? 90 : 0); });
    const [out] = run([compare({ variables: ["hb"] })], data);
    expect(out.results.find((r) => r.key === "hb")?.result.method).toBe("mann_whitney");
  });

  it("uses the test named in the plan, whatever the data look like", () => {
    const [out] = run([compare({ variables: ["age"], test: "mann_whitney" })]);
    expect(out.results.find((r) => r.key === "age")?.result.method).toBe("mann_whitney");
  });

  it("keeps the other analyses when one cannot be done", () => {
    const [bad, good] = run([compare({ group: "nothing" }), compare({ id: "a2" })]);
    expect(bad.results).toHaveLength(1);
    expect(bad.results[0]).toMatchObject({ key: REFUSED_KEY, result: { status: "refused" } });
    expect(bad.results[0].result.refusal).toMatch(/no column called "nothing"/);
    expect(bad.tables).toEqual([]);
    expect(good.results.some((r) => r.result.status === "ok")).toBe(true);
  });

  it("refuses an incomplete analysis from a careless planner instead of stopping", () => {
    const broken = { id: "a0", title: "Broken", type: "correlation" } as unknown as AnalysisSpec;
    const [bad, good] = run([broken, compare()]);
    expect(bad.results[0].result.status).toBe("refused");
    expect(good.results.some((r) => r.result.status === "ok")).toBe(true);
  });

  it("explains that a new column failed when an analysis needs it", () => {
    const [out] = runPlan(trial(), planOf([compare({ variables: ["ratio"] })], [{ id: "ratio", label: "Ratio", expression: "age / nonsense", kind: "continuous" }]));
    expect(out.results[0].result.refusal).toMatch(/new column "ratio", which could not be made/);
  });

  it("applies derivations before filters", () => {
    const [out] = runPlan(trial(), planOf(
      [compare({ variables: ["change"], filter: [{ columnId: "older", op: "==", value: 1 }] })],
      [{ id: "change", label: "Fall in pain", expression: "before - after", kind: "continuous" }, { id: "older", label: "Aged 50 or more", expression: "age >= 50", kind: "binary" }],
    ));
    const r = out.results.find((x) => x.key === "change")?.result;
    const older = trial().rows.filter((row) => Number(row.age) >= 50);
    expect(r?.n).toBe(older.length);
    expect(r?.details.sample).toMatchObject({ records: 80, included: older.length });
  });

  it("gives the same numbers one analysis at a time as all together", () => {
    const specs = [compare(), compare({ id: "a2", variables: ["hb"] })];
    const together = run(specs);
    const alone = specs.flatMap((s) => run([s]));
    expect(alone).toEqual(together);
    const ids = together.flatMap((o) => [...o.tables, ...o.figures].map((x) => x.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives repeated ids a number of their own", () => {
    expect(run([compare(), compare()]).map((o) => o.spec.id)).toEqual(["a1", "a1_2"]);
  });

  it("does not change the data it is given", () => {
    const data = trial();
    const before = JSON.stringify(data);
    runPlan(data, planOf([compare()], [{ id: "x", label: "X", expression: "age + 1", kind: "continuous" }]));
    expect(JSON.stringify(data)).toBe(before);
  });

  it("compares a group of one by ranks, and warns", () => {
    const [out] = run([compare({ group: "rare", variables: ["age"] })]);
    const r = out.results.find((x) => x.key === "age")?.result;
    expect(r?.method).toBe("mann_whitney");
    expect(r?.warnings.join()).toMatch(/only one patient/);
  });

  it("refuses nine predictors for three events", () => {
    const next = random(5);
    const names = Array.from({ length: 9 }, (_, i) => `x${i + 1}`);
    const rows = Array.from({ length: 60 }, (_, i): Row => ({ y: i % 20 === 0 ? 1 : 0, ...Object.fromEntries(names.map((n) => [n, Math.round(next() * 100)])) }));
    const data = dataset([{ id: "y", label: "Death", kind: "binary", levels: noYes }, ...names.map((id) => ({ id, label: id, kind: "continuous" as const }))], rows);
    const [out] = run([{ id: "a1", title: "Predictors", type: "regression", family: "logistic", outcome: "y", predictors: names, multivariable: true }], data);
    const multi = out.results.find((r) => r.key === "multi")?.result;
    expect(multi?.status).toBe("refused");
    expect(multi?.refusal).toMatch(/odds ratio would be infinite|events/);
  });

  it("refuses a perfect model on a small sample", () => {
    const rows = Array.from({ length: 14 }, (_, i): Row => ({ y: i < 7 ? 0 : 1, x: i }));
    const data = dataset([{ id: "y", label: "Death", kind: "binary", levels: noYes }, { id: "x", label: "Score", kind: "continuous" }], rows);
    const [out] = run([{ id: "a1", title: "Perfect", type: "regression", family: "logistic", outcome: "y", predictors: ["x"], multivariable: false }], data);
    const model = out.results[0].result;
    // Either it is refused, or the penalised method that can handle separation is named.
    if (model.status === "ok") expect(model.method).toMatch(/firth/);
    else expect(model.refusal).toBeTruthy();
  });

  it("gives an endless limit as ∞ when a cell is empty, not a blank", () => {
    const [out] = run([compare({ variables: ["rare"] })]);
    const risk = out.results.find((r) => r.key === "rare")?.result;
    const text = JSON.stringify(out.tables);
    expect(risk?.status).toBe("ok");
    expect(text).not.toMatch(/NaN|Infinity|undefined/);
  });
});
