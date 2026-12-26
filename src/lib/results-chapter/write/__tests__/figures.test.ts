import { describe, expect, it } from "vitest";
import { planOf, trial } from "../../run/__tests__/fixtures";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisSpec } from "../../types";

const specs: AnalysisSpec[] = [
  { id: "f1", title: "Patients", type: "describe", variables: ["age"] },
  { id: "f2", title: "By arm", type: "compare_groups", group: "arm", variables: ["after", "relief"] },
  { id: "f3", title: "Change", type: "paired", measures: ["before", "after"], group: "arm" },
  { id: "f4", title: "Correlation", type: "correlation", variables: ["before"], with: ["after"] },
  { id: "f5", title: "Relief", type: "regression", family: "logistic", outcome: "relief", predictors: ["arm", "age"], multivariable: true },
  { id: "f6", title: "Survival", type: "survival", time: "months", event: "died", group: "arm" },
  { id: "f7", title: "Marker", type: "roc", outcome: "relief", markers: ["after"] },
  { id: "f8", title: "Agreement", type: "agreement", raters: ["before", "after"], method: "bland_altman" },
];

describe("figures", () => {
  const outputs = runPlan(trial(), planOf(specs));
  it.each(specs.map((s) => [s.type === "agreement" ? "bland_altman" : s.type, s.id]))("draws %s", (_, id) => {
    const figures = outputs.find((o) => o.spec.id === id)?.figures ?? [];
    expect(figures.length).toBeGreaterThan(0);
    for (const f of figures) {
      expect(f.svg).toMatch(/^<svg [^>]*viewBox="0 0 [\d.]+ [\d.]+"/);
      expect(f.svg).toMatch(/<title>[^<]+<\/title>/);
      expect(f.svg).not.toMatch(/NaN|undefined|Infinity|<script|<image|https?:\/\/(?!www\.w3\.org)/);
    }
  });
  it("shows the number at risk under a Kaplan-Meier curve", () => {
    expect(outputs.find((o) => o.spec.id === "f6")?.figures[0].svg).toContain("Number at risk");
  });
  it("escapes text taken from the spreadsheet", () => {
    const data = trial();
    data.columns.forEach((c) => { if (c.id === "after") c.label = "Pain <script>alert(1)</script> & \"more\""; });
    const [out] = runPlan(data, planOf([specs[1]]));
    expect(out.figures.map((f) => f.svg).join()).not.toContain("<script");
  });
  it("chooses what to draw from the plan, never from the results", () => {
    const variables = ["age", "hb", "before", "after", "relief"];   // only the last two differ between the arms
    const spec: AnalysisSpec = { id: "f9", title: "By arm", type: "compare_groups", group: "arm", variables };
    const drawn = (primaryOutcome?: string) => runPlan(trial(), { ...planOf([spec]), primaryOutcome })[0].figures.map((f) => f.id);
    expect(drawn()).toEqual(["f9_age_figure", "f9_hb_figure", "f9_before_figure"]);
    expect(drawn("relief")).toEqual(["f9_relief_figure", "f9_age_figure", "f9_hb_figure"]);
  });
});
