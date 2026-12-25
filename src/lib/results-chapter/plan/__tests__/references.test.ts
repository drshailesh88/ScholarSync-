import { describe, expect, it } from "vitest";
import { cleanWorkbook, profileDataset, readWorkbook } from "../../ingest";
import { runPlan } from "../../run/runAnalysis";
import type { AnalysisSpec, Dataset } from "../../types";
import { autoPlan } from "../autoplan";
import { makePlan } from "../planLoop";
import { settleReferences } from "../references";
import { reviewPlan } from "../schema";
import { asProfile, category, cohort, plan } from "./fixtures";

type Regression = Extract<AnalysisSpec, { type: "regression" }>;
const levels = (counts: number[]) => counts.map((count, i) => ({ value: i + 1, label: `grade ${i + 1}`, count }));
const graded = { ...cohort, columns: cohort.columns.map((c) => (c.id === "asa_grade" ? { ...c, levels: levels([2, 38, 60]) } : c)) };
const model: Regression = { id: "m", title: "t", type: "regression", family: "logistic", outcome: "infection", predictors: ["asa_grade", "age"], rationale: "Why." };
const only = (p: ReturnType<typeof plan>) => p.analyses[0] as Regression;

describe("settleReferences", () => {
  it("moves off a nearly empty first category and says so", () => {
    const spec = only(settleReferences(plan([model]), graded));
    expect(spec.reference).toEqual({ asa_grade: 2 });
    expect(spec.rationale).toMatch(/^Why\. asa grade: compared with "grade 2", because "grade 1" has fewer than 5 patients\.$/);
  });

  it("keeps a sound reference untouched, and a thin one that the Methods name", () => {
    expect(only(settleReferences(plan([model]), cohort))).toEqual(model);
    const asked = { ...model, reference: { asa_grade: 1 } };
    const kept = settleReferences(plan([asked]), graded, "Logistic regression was used with grade 1 as the reference category.");
    expect(only(kept).reference).toEqual({ asa_grade: 1 });
    expect(only(kept).rationale).toMatch(/kept as asked/);
    expect(reviewPlan(kept, graded).map((i) => i.message).join()).toMatch(/fewer than 5 patients, so ratios against it are unreliable/);
    expect(only(settleReferences(plan([asked]), graded, "Logistic regression was used.")).reference).toEqual({ asa_grade: 2 });
  });

  it("takes the largest category when there is no order", () => {
    const sites = { ...cohort, columns: cohort.columns.map((c) => (c.id === "site" ? { ...category("site", [1, 2, 3]), levels: levels([3, 30, 67]) } : c)) };
    expect(only(settleReferences(plan([{ ...model, predictors: ["site"] }]), sites)).reference).toEqual({ site: 3 });
  });

  it("avoids a category without events when the rows are there to count, within the filter", () => {
    // Stage 1 has 10 patients and no deaths; stage 2 has deaths only among women.
    const rows = Array.from({ length: 60 }, (_, i) => ({ stage: 1 + (i % 3), death: i % 3 > 0 && i % 2 === 0 ? 1 : 0, sex: i % 4 < 2 ? "F" : "M" }));
    const data: Dataset = {
      name: "d", rows,
      columns: [
        { id: "stage", label: "Stage", kind: "ordinal", levels: [1, 2, 3].map((value) => ({ value, label: `stage ${value}` })), missing: 0, sourceIndex: 0 },
        { id: "death", label: "Death", kind: "binary", levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }], missing: 0, sourceIndex: 1 },
        { id: "sex", label: "Sex", kind: "binary", levels: [{ value: "F", label: "F" }, { value: "M", label: "M" }], missing: 0, sourceIndex: 2 },
      ],
    };
    const spec: Regression = { id: "m", title: "t", type: "regression", family: "logistic", outcome: "death", predictors: ["stage"] };
    expect(only(settleReferences(plan([spec]), data)).reference).toEqual({ stage: 2 });
    expect(only(settleReferences(plan([spec]), profileDataset(data))).reference).toBeUndefined();
  });

  it("is applied by autoPlan and to a model's plan", async () => {
    const auto = autoPlan(graded, "Predictors of infection after surgery by asa grade");
    const made = auto.analyses.find((a) => a.type === "regression");
    expect(made).toMatchObject({ reference: { asa_grade: 2 } });
    const result = await makePlan({ question: "What predicts infection?", profile: asProfile(graded) }, () => Promise.resolve(JSON.stringify(plan([{ ...model, reference: { asa_grade: 1 } }]))));
    expect(only(result.plan).reference).toEqual({ asa_grade: 2 });
  });
});

describe("groups coded with bare numbers", () => {
  async function sheet(head: string, codes: number[]): Promise<Dataset> {
    const rows = Array.from({ length: 60 }, (_, i) => [i + 1, codes[i % codes.length], 30 + ((i * 7) % 40), i % 5 < 3 ? "M" : "F", 3 + ((i * 13) % 9) + (i % 2) * 2].join(","));
    const text = [["Sl No", head, "Age", "Sex", "Hospital stay (days)"].join(","), ...rows].join("\n");
    const bytes = new TextEncoder().encode(text);
    const raw = await readWorkbook("master.csv", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    return cleanWorkbook(raw, {}).dataset;
  }

  it.each([["Group", [1, 2]], ["Group", [0, 1]], ["Arm", [1, 2]], ["Treatment", [0, 1]], ["Group", [1, 2, 3]], ["Feeding", [1, 2]]])("%s %j is compared, labelled by its code, and asked about", async (head, codes) => {
    const data = await sheet(head, codes);
    const made = autoPlan(data, "Does early feeding shorten hospital stay after surgery?");
    const id = head.toLowerCase();
    expect(made.analyses).toContainEqual(expect.objectContaining({ type: "compare_groups", group: id, variables: [data.columns[4].id] }));
    const question = made.questions.find((q) => q.id === `codes_${id}`);
    expect(question?.question).toBe(`What do the codes ${codes.slice(0, -1).join(", ")} and ${codes[codes.length - 1]} in "${head}" stand for?`);
    expect(question?.assumed).toContain(`"${head} = ${codes[0]}"`);

    const outputs = runPlan(data, made);
    expect(outputs.flatMap((o) => o.results).filter((r) => r.result.status !== "ok")).toEqual([]);
    const compared = outputs.find((o) => o.spec.type === "compare_groups");
    const header = JSON.stringify(compared?.tables[0].header);
    for (const code of codes) expect(header).toMatch(new RegExp(`${head}(:| =) ${code}\\b`));
  });

  it("adds the question to a model's plan unless the model asked it", async () => {
    const data = await sheet("Group", [1, 2]);
    const compare = plan([{ id: "a", type: "compare_groups", title: "Hospital stay by group", group: "group", variables: [data.columns[4].id] }]);
    const run = (questions: typeof compare.questions) => makePlan({ question: "Does feeding shorten stay?", profile: profileDataset(data) }, () => Promise.resolve(JSON.stringify({ ...compare, questions })));
    expect((await run([])).plan.questions.map((q) => q.id)).toEqual(["codes_group"]);
    const own = { id: "arms", question: 'Which arm does code 1 in "Group" mean?', options: ["Early", "Late"], assumed: "Early" };
    expect((await run([own])).plan.questions[0]).toEqual({ ...own, id: "codes_group", options: ["Early", "Late", "I am not sure"] });
  });
});
