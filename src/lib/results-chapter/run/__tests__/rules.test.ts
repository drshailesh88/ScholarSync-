/** The written rules, the thresholds in the code and what the engine does must agree. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALPHA } from "../../write/format";
import type { AnalysisSpec, Dataset, Row, StatResult } from "../../types";
import { alternativesOf } from "../alternatives";
import { checkVariances, RULES } from "../choose";
import { leftOutOf } from "../groups";
import { runPlan } from "../runAnalysis";
import { dataset, noYes, planOf, random } from "./fixtures";

type Compare = Extract<AnalysisSpec, { type: "compare_groups" }>;
const results = (data: Dataset, over: Partial<Compare> = {}): Record<string, StatResult> =>
  Object.fromEntries(runPlan(data, planOf([{ id: "a1", title: "T", type: "compare_groups", group: "g", variables: ["x"], ...over }]))[0].results.map((r) => [r.key, r.result]));
/** Normal quantiles, so that every group passes the check of normality. */
function bell(n: number, mean: number, sd: number): number[] {
  const next = random(n * 7 + 1);
  const raw = Array.from({ length: n }, (_, i) => { const u = (i + 0.5) / n; return Math.log(u / (1 - u)) / 1.7 + 0.001 * next(); });
  const m = raw.reduce((a, b) => a + b, 0) / n;
  const s = Math.sqrt(raw.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  return raw.map((v) => Number((mean + (sd * (v - m)) / s).toFixed(4)));
}
const grouped = (groups: Record<string, number[]>): Dataset => dataset([
  { id: "g", label: "Group", kind: "nominal", levels: Object.keys(groups).map((v) => ({ value: v, label: v })) },
  { id: "x", label: "Age", kind: "continuous" },
], Object.entries(groups).flatMap(([g, xs]) => xs.map((x): Row => ({ g, x }))));

describe("RULES.md", () => {
  it("lists the thresholds of the code, all of them", () => {
    const page = readFileSync(join(__dirname, "..", "RULES.md"), "utf8");
    const listed = Object.fromEntries([...page.matchAll(/^\| ([A-Z][A-Z_]+) \| ([\d.]+) \|/gm)].map((m) => [m[1], Number(m[2])]));
    expect(listed).toEqual({ ...RULES });
    expect(RULES.SIGNIFICANT).toBe(ALPHA);
  });
});

describe("equal variances", () => {
  const equal = (...values: number[][]) => checkVariances(values.map((v, i) => ({ label: String(i), values: v })));
  it("are assumed when the spreads and sizes are similar", () => {
    expect(equal(bell(30, 5, 2), bell(30, 6, 2.1)).equal).toBe(true);
  });
  it("are not assumed when one SD is over twice another, even if Levene cannot tell", () => {
    const r = equal(bell(4, 5, 5), bell(4, 6, 2));
    expect(r.equal).toBe(false);
    expect(r.reason).toMatch(/twice the smallest/);
  });
  it("are not assumed for very unequal sizes with a small smallest group", () => {
    expect(equal(bell(5, 5, 2), bell(60, 6, 2)).reason).toMatch(/very unequal \(5 to 60\)/);
    expect(equal(bell(12, 5, 2), bell(60, 6, 2)).equal).toBe(true);
    expect(results(grouped({ A: bell(5, 5, 2), B: bell(60, 6, 2) })).x.method).toBe("welch_t");
  });
});

describe("small groups", () => {
  const data = grouped({ A: bell(12, 5, 2), B: bell(12, 6, 2), C: [7] });
  it("keeps a group of one in a rank test", () => {
    const { x } = results(data);
    expect(x.method).toBe("kruskal");
    expect(x.n).toBe(25);
  });
  it("leaves it out of a named test of means, and says so under the table", () => {
    const [out] = runPlan(data, planOf([{ id: "a1", title: "T", type: "compare_groups", group: "g", variables: ["x"], test: "welch_anova" }]));
    const x = out.results.find((r) => r.key === "x")?.result;
    expect(x?.n).toBe(24);
    expect(leftOutOf(x)?.labels).toEqual(["C"]);
    expect(out.tables[0].header.flat().map((c) => c.text).join()).toMatch(/C \(n = 1\)/);
    expect(out.tables[0].footnotes.join(" ")).toMatch(/For Age, the group "C" has only one patient with a recorded value, so the test leaves out that group/);
  });
});

describe("direction", () => {
  it("is second group minus first for a difference, and later minus earlier for pairs", () => {
    const two = results(grouped({ A: bell(20, 10, 2), B: bell(20, 14, 2) })).x;
    expect(two.estimates[0].value).toBeCloseTo(4, 2);
    expect(two.estimates[0].label).toMatch(/B − A/);
    const three = results(grouped({ A: bell(20, 10, 2), B: bell(20, 14, 2), C: bell(20, 20, 2) })).x_posthoc;
    expect(three.estimates.map((e) => [e.label, Math.round(e.value)])).toEqual([["B − A", 4], ["C − A", 10], ["C − B", 6]]);
    expect(three.estimates.every((e) => e.ci && e.ci.low < e.value && e.value < e.ci.high)).toBe(true);
  });
});

describe("the answer depends on the test", () => {
  const table = (a: number, n: number, b: number, m: number): Dataset => dataset([
    { id: "g", label: "Group", kind: "binary", levels: noYes }, { id: "x", label: "Death", kind: "binary", levels: noYes },
  ], [...Array.from({ length: n }, (_, i): Row => ({ g: 0, x: i < a ? 1 : 0 })), ...Array.from({ length: m }, (_, i): Row => ({ g: 1, x: i < b ? 1 : 0 }))]);
  it("keeps the test and names the other with its P value", () => {
    const { x } = results(table(12, 30, 5, 30));
    expect(x.method).toBe("chi_square");
    expect(x.p).toBeLessThan(0.05);
    const [other] = alternativesOf(x);
    expect(other.method).toBe("fisher");
    expect(other.p).toBeGreaterThan(0.05);
    expect(x.warnings.join()).toMatch(/The answer depends on the test/);
  });
  it("says nothing when the tests agree", () => {
    const { x } = results(table(20, 30, 5, 30));
    expect(alternativesOf(x)).toEqual([]);
    expect(x.warnings.join()).not.toMatch(/depends/);
  });
});

describe("codes without names", () => {
  const data = dataset([
    { id: "g", label: "Group", kind: "binary", levels: noYes },
    { id: "x", label: "Sites", kind: "nominal", levels: [0, 1, 2].map((v) => ({ value: v, label: String(v) })) },
  ], Array.from({ length: 60 }, (_, i): Row => ({ g: i % 2, x: (i * 7) % 3 })));
  it("are compared as an order, with a question", () => {
    const { x, x_summary } = results(data);
    expect(x.method).toBe("mann_whitney");
    expect(x.warnings.join()).toMatch(/tell us what they stand for/);
    expect(x_summary.details.kind).toBe("category");
  });
  it("are compared as proportions when the plan names chi-square", () => {
    expect(results(data, { test: "chi_square" }).x.method).toBe("chi_square");
  });
});

describe("alternatives with a tiny group", () => {
  it("offer no test of means when a group has fewer than 3 values", () => {
    // Two nearly equal values make Welch's ANOVA look significant for no good reason.
    const { x } = results(grouped({ A: bell(20, 5, 3), B: bell(12, 6, 3), C: [9, 9.1] }));
    expect(x.method).toBe("kruskal");
    expect(alternativesOf(x)).toEqual([]);
  });
});
