/** Faults found by the final test: one bad column, items read two ways, yes/no scales and codes with other names. */
import { describe, expect, it } from "vitest";
import type { AnalysisSpec, Column, Dataset, Derivation, Level, Row } from "../../types";
import { runPlan } from "../runAnalysis";
import { dataset, noYes, planOf, random, trial } from "./fixtures";

const bad: Derivation = { id: "stage", label: "Stage of disease", kind: "ordinal", expression: 'if(sex == "Man", 1, 2)' };
const one = (spec: AnalysisSpec, data: Dataset = trial(), derivations: Derivation[] = [bad]) => runPlan(data, planOf([spec], derivations))[0];
const ok = (spec: AnalysisSpec, data?: Dataset): string[] => one(spec, data).results.filter((r) => r.result.status === "ok").map((r) => r.key);
const refusal = (spec: AnalysisSpec, data?: Dataset): string | undefined => { const o = one(spec, data); return o.results.length === 1 && o.results[0].key === "analysis" ? o.results[0].result.refusal : undefined; };

describe("a new column that could not be made", () => {
  it("drops out alone and leaves the other results as they would have been", () => {
    const whole = one({ id: "a", title: "T", type: "compare_groups", group: "arm", variables: ["age", "sex"] });
    const out = one({ id: "a", title: "T", type: "compare_groups", group: "arm", variables: ["age", "stage", "sex"], tests: { stage: "fisher" } });
    expect(out.results.map((r) => ({ key: r.key, p: r.result.p }))).toEqual(whole.results.map((r) => ({ key: r.key, p: r.result.p })));
    expect(out.spec).toMatchObject({ variables: ["age", "sex"], tests: {} });
    expect(out.results[0].result.details.sample).toMatchObject({ dropped: [{ id: "stage", label: "Stage of disease", why: 'its formula looks for "Man" in "Sex", and that answer is not in the data' }] });
    expect(out.tables[0].footnotes.join(" ")).toContain('"Stage of disease" could not be made and is not in this table.');
    expect(out.rCode).not.toContain("stage");
  });
  it.each<[string, AnalysisSpec, string[]]>([
    ["describe", { id: "a", title: "T", type: "describe", variables: ["stage", "age"] }, ["age"]],
    ["correlation", { id: "a", title: "T", type: "correlation", variables: ["stage", "age"], with: ["before", "after"] }, ["age__before", "age__after"]],
    ["regression", { id: "a", title: "T", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age", "stage"] }, ["uni_arm", "uni_age", "multi"]],
    ["roc", { id: "a", title: "T", type: "roc", outcome: "relief", markers: ["after", "stage"], models: [{ label: "Both", predictors: ["after", "stage"] }] }, ["after"]],
    ["diagnostic", { id: "a", title: "T", type: "diagnostic", reference: "relief", tests: ["died", "stage"] }, ["died"]],
  ])("goes on with the rest of a %s", (_, spec, keys) => { expect(ok(spec)).toEqual(expect.arrayContaining(keys)); expect(one(spec).results).toHaveLength(keys.length); });
  it.each<[string, AnalysisSpec]>([
    ["the group", { id: "a", title: "T", type: "compare_groups", group: "stage", variables: ["age"] }],
    ["the outcome", { id: "a", title: "T", type: "regression", family: "linear", outcome: "stage", predictors: ["age"] }],
    ["the outcome of a ROC curve", { id: "a", title: "T", type: "roc", outcome: "stage", markers: ["age"] }],
    ["part of the filter", { id: "a", title: "T", type: "describe", variables: ["age"], filter: [{ columnId: "stage", op: "==", value: 1 }] }],
    ["one of the occasions", { id: "a", title: "T", type: "paired", measures: ["before", "after", "stage"] }],
    ["an item of a scale", { id: "a", title: "T", type: "agreement", raters: ["before", "after", "stage"], method: "cronbach" }],
    ["the groups of a correlation", { id: "a", title: "T", type: "correlation", variables: ["before", "after"], by: "stage" }],
    ["the only variable", { id: "a", title: "T", type: "describe", variables: ["stage"] }],
    ["one side of a correlation", { id: "a", title: "T", type: "correlation", variables: ["age", "before"], with: ["stage"] }],
    ["the factor studied, when only the adjusting ones are left", { id: "a", title: "T", type: "regression", family: "linear", outcome: "after", predictors: ["stage"], keep: ["age"] }],
  ])("still refuses the analysis when it is %s", (_, spec) => { expect(refusal(spec)).toMatch(/^It needs the new column "stage", which could not be made: /); });
  it("names the column behind a chain of failures", () => {
    const next: Derivation = { id: "late", label: "Late stage", kind: "binary", expression: "stage >= 2" };
    const out = one({ id: "a", title: "T", type: "describe", variables: ["age", "late"] }, trial(), [bad, next]);
    expect(out.results[0].result.details.sample).toMatchObject({ dropped: [{ label: "Late stage", why: 'it is made from "Stage of disease", which could not be made either' }] });
  });
});

/** Six items answered 1 to 5; the ids in `asNumbers` were read as numbers. */
function scale(asNumbers: string[], over: Partial<Record<string, Partial<Column>>> = {}, change: (row: Row, i: number) => void = () => {}): Dataset {
  const next = random(5);
  const rows = Array.from({ length: 60 }, (_, i): Row => {
    const own = 1 + 4 * next();
    const row = Object.fromEntries([1, 2, 3, 4].map((j) => [`q${j}`, Math.min(5, Math.max(1, Math.round(own + 1.6 * (next() - 0.5))))]));
    change(row, i);
    return row;
  });
  return dataset([1, 2, 3, 4].map((j) => ({
    id: `q${j}`, label: `Item ${j}`, ...(asNumbers.includes(`q${j}`) ? { kind: "continuous" as const } : { kind: "ordinal" as const, levels: [1, 2, 3, 4, 5].map((v) => ({ value: v, label: String(v) })) }), ...over[`q${j}`],
  })), rows);
}
describe("Cronbach's alpha for items read in two ways", () => {
  const alpha: AnalysisSpec = { id: "a", title: "T", type: "agreement", raters: ["q1", "q2", "q3", "q4"], method: "cronbach" };
  it("is the same whether an item was read as a number or as a category", () => {
    const mixed = one(alpha, scale(["q2"])).results[0].result, pure = one(alpha, scale([])).results[0].result;
    expect(mixed.status).toBe("ok");
    expect(mixed.estimates).toEqual(pure.estimates);
  });
  it.each<[string, Dataset, RegExp]>([
    ["an item in words", scale(["q2"], { q3: { kind: "ordinal", levels: ["1", "2", "3", "4", "5"].map((v) => ({ value: `a${v}`, label: `Answer ${v}` })) } }, (r) => { r.q3 = `a${r.q3}`; }), /"Item 3" is recorded in words/],
    ["an item on another scale", scale(["q2"], {}, (r) => { r.q2 = Number(r.q2) * 10; }), /"Item 2" runs from 10 to 50, while the items read as categories run from 1 to 5/],
    ["an item with fractions", scale(["q2"], {}, (r, i) => { if (i === 0) r.q2 = 2.5; }), /"Item 2" is not in whole steps/],
    ["a yes/no item", scale(["q2"], { q3: { kind: "binary", levels: noYes } }, (r) => { r.q3 = Number(r.q3) > 3 ? 1 : 0; }), /"Item 3" is a yes\/no answer/],
    ["an item whose codes are names", scale(["q2"], { q3: { kind: "nominal", levels: ["A", "B", "AB", "O", "None"].map((label, i) => ({ value: i + 1, label })) } }), /The codes of "Item 3" stand for names/],
  ])("is refused in plain words with %s", (_, data, words) => { expect(refusal(alpha, data)).toMatch(words); });
});

const yesFirst: Level[] = [{ value: 1, label: "Yes" }, { value: 2, label: "No" }];
describe("correlation of two-category columns", () => {
  const pair = (levels: Level[], kind: Column["kind"] = "binary") => {
    const next = random(9);
    const rows = Array.from({ length: 50 }, (_, i): Row => ({ age: 30 + i, flag: levels[next() < i / 50 ? levels.length - 1 : 0].value }));
    return one({ id: "a", title: "T", type: "correlation", variables: ["age", "flag"], method: "spearman" }, dataset([{ id: "age", label: "Age", kind: "continuous" }, { id: "flag", label: "Flag", kind, levels }], rows));
  };
  it("counts the yes as higher, wherever it stands in the list", () => {
    const [up, down] = [pair(noYes), pair(yesFirst)];
    expect(up.results[0].result.status).toBe("ok");
    expect(up.results[0].result.estimates[0].value).toBeGreaterThan(0.2);
    expect(down.results[0].result.estimates[0].value).toBeCloseTo(-up.results[0].result.estimates[0].value, 12);
    expect(up.tables[0].footnotes).toContain('"Yes" counts as higher than "No" for flag.');
    expect(down.results[0].result.choices).toContain('"Yes" counts as higher than "No" for flag');
    expect(down.rCode).toContain("3 - as.integer(");
  });
  it("draws no scatter plot of a yes and a no", () => { expect(pair(noYes).figures).toEqual([]); });
  it.each<[string, string, string]>([["Low", "High", "High"], ["Uncontrolled", "Controlled", "Controlled"], ["≥ 60", "< 60", "≥ 60"], ["Alive", "Died", "Died"], ["0", "1", "1"]])("takes %s and %s in their order", (a, b, high) => {
    expect(pair([{ value: 0, label: a }, { value: 1, label: b }]).tables[0].footnotes.join(" ")).toContain(`"${high}" counts as higher than`);
  });
  it.each<[string, Level[], Column["kind"]]>([
    ["two names", [{ value: 1, label: "Male" }, { value: 2, label: "Female" }], "binary"],
    ["three names", ["A", "B", "O"].map((label, value) => ({ value, label })), "nominal"],
  ])("still refuses %s", (_, levels, kind) => { expect(pair(levels, kind).results[0].result.refusal).toMatch(/not a measurement or an ordered scale/); });
});

describe("a before-after comparison of columns with other names for the same codes", () => {
  const twice = (a: Level[], b: Level[], test: "mcnemar" | "auto" = "auto") => {
    const next = random(21);
    const [no, yes] = [...a].sort((x, y) => Number(x.value) - Number(y.value)).map((l) => l.value);
    const rows = Array.from({ length: 60 }, (): Row => ({ before: next() < 0.3 ? yes : no, after: next() < 0.6 ? yes : no }));
    return one({ id: "a", title: "T", type: "paired", measures: ["before", "after"], test }, dataset([{ id: "before", label: "Before", kind: "binary", levels: a }, { id: "after", label: "After", kind: "binary", levels: b }], rows));
  };
  const named = (zero: string, first: string): Level[] => [{ value: 0, label: zero }, { value: 1, label: first }];
  const test = (o: ReturnType<typeof twice>) => o.results.find((r) => r.key === "test")?.result;
  it("matches them by code and says how", () => {
    const same = test(twice(named("Partial or non-adherent", "Adherent"), named("Partial or non-adherent", "Adherent")));
    const o = twice(named("Partial or non-adherent", "Adherent"), named("Partial adherent", "Adherent"));
    expect(test(o)).toMatchObject({ status: "ok", p: same?.p, warnings: same?.warnings });
    expect(o.tables[0].footnotes).toContain('The columns name their categories differently, so they were matched by code: 0 is "Partial or non-adherent" (Before) and "Partial adherent" (After); 1 is "Adherent" in both.');
  });
  it("does so whatever the order of the list", () => {
    const same = test(twice(noYes, noYes)), turned = twice(noYes, [...named("Absent", "Present")].reverse());
    expect(test(turned)?.p).toBe(same?.p);
    expect(test(turned)?.estimates).toEqual(same?.estimates);
    expect(turned.rCode).toContain('used$after <- factor(used$after, levels = c("Absent", "Present"))');
  });
  it("asks for a check when nothing in the names shows that they mean the same", () => {
    expect(test(twice(named("Drug", "Surgery"), named("Mild", "Severe")))?.warnings.join(" ")).toMatch(/Check that each code means the same/);
  });
  it.each<[string, Level[], Level[]]>([
    ["yes against no", named("No", "Yes"), named("Yes", "No")],
    ["positive against absent", named("Negative", "Positive"), named("Present", "Absent")],
    ["a word against its opposite", named("Uncontrolled", "Controlled"), named("Adequate control", "Uncontrolled")],
    ["low against high", named("Low", "High"), named("Above normal", "Below normal")],
  ])("never matches %s", (_, a, b) => {
    expect(twice(a, b).results[0]).toMatchObject({ key: "analysis", result: { status: "refused", refusal: expect.stringMatching(/^The same code means different things: /) } });
  });
  it("still refuses columns with other codes", () => {
    expect(twice(noYes, [{ value: 0, label: "None" }, { value: 1, label: "Some" }, { value: 2, label: "All" }]).results[0].result.refusal).toMatch(/do not use the same categories/);
  });
});
