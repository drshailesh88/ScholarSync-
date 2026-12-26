import { describe, expect, it } from "vitest";
import { dataset, planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisSpec } from "../../types";
import { expectedValues } from "../expected";
import { datasetToCsv, generateRScript } from "../generate";

const spec: AnalysisSpec = { id: "a1", title: "By arm", type: "compare_groups", group: "arm", variables: ["age", "relief"] };

describe("datasetToCsv", () => {
  it("quotes what needs quoting and leaves blanks empty", () => {
    const data = dataset([{ id: "x", label: "X", kind: "nominal" }, { id: "y", label: "Y", kind: "continuous" }], [{ x: 'a,"b"', y: 1.5 }, { x: null, y: null }]);
    expect(datasetToCsv(data)).toBe('x,y\n"a,""b""",1.5\n,\n');
  });
});

describe("generateRScript", () => {
  it("loads only the packages it needs", () => {
    const plan = planOf([spec]);
    expect(generateRScript(trial(), plan, runPlan(trial(), plan))).not.toMatch(/library\(/);
    const survival = planOf([{ id: "a1", title: "Survival", type: "survival", time: "months", event: "died" }]);
    expect(generateRScript(trial(), survival, runPlan(trial(), survival))).toMatch(/library\(survival\)/);
  });
  it("cannot be broken by text from the spreadsheet or the plan", () => {
    const data = trial();
    data.columns[1].label = 'Age"); system("echo hi"); ("';
    const plan = planOf([{ ...spec, title: 'x\nsystem("echo hi")' }]);
    const code = generateRScript(data, plan, runPlan(data, plan)).split("\n").filter((l) => !l.trimStart().startsWith("#")).join("\n");
    expect(code).not.toMatch(/(^|[^\\])"\); system\(|^system\(/m);
  });
});

it("gives every expected number a name of its own", () => {
  const ids = runPlan(trial(), planOf([spec])).flatMap((o) => expectedValues(o)).map((e) => e.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain("a1.age.p");
});
