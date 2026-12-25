/** A made-up study that comes with the page, so anyone can see a finished chapter first. */
import type { AnalysisPlan, Cell, RawWorkbook } from "@/lib/results-chapter/types";
import type { Overrides } from "@/lib/results-chapter/ingest";
import type { SampleStudy } from "../adapters";
import { SAMPLE_CELLS } from "./cells";

const isPlainNumber = /^-?\d+(\.\d+)?$/;
const toCell = (text: string): Cell => (text === "" ? null : isPlainNumber.test(text) ? Number(text) : text);

function sheetRows(): Cell[][] {
  const rows = SAMPLE_CELLS.split("\n").map((line) => line.split("\t").map(toCell));
  const width = Math.max(...rows.map((row) => row.length));
  return rows.map((row) => [...row, ...Array<Cell>(width - row.length).fill(null)]);
}

const workbook: RawWorkbook = { fileName: "Thalassaemia master chart (made-up).xlsx", sheets: [{ name: "Sheet1", rows: sheetRows() }] };

const question =
  "Among children with transfusion-dependent thalassaemia, which factors are linked to short stature, how well does serum ferritin detect it, and does ferritin fall after six months of chelation?";

/** What a resident would settle in a minute: names that print well, and one slipped decimal point. */
const overrides: Overrides = {
  rename: {
    age_at_1st_transfusion_months: "Age at first transfusion",
    compliance: "Chelation compliance",
    splenectomy_done: "Splenectomy",
    pre_transfusion_hb_g_dl: "Pre-transfusion haemoglobin",
    s_ferritin_ng_ml: "Serum ferritin",
    vit_d_ng_ml: "Vitamin D",
    s_ferritin_at_6_months_ng_ml: "Serum ferritin at 6 months",
  },
  setValues: [{ row: 44, columnId: "pre_transfusion_hb_g_dl", value: 9 }],
};

const plan: AnalysisPlan = {
  question,
  design: "cross_sectional",
  primaryOutcome: "short_stature",
  derivations: [
    { id: "ferritin_1000", label: "Serum ferritin (per 1000 ng/mL)", kind: "continuous", expression: "s_ferritin_ng_ml / 1000" },
  ],
  analyses: [
    {
      id: "children",
      type: "describe",
      title: "Characteristics of the children",
      variables: ["age_yrs", "sex", "age_at_1st_transfusion_months", "consanguinity", "chelator", "compliance", "splenectomy_done", "pre_transfusion_hb_g_dl", "s_ferritin_ng_ml", "vit_d_ng_ml", "height_z_score", "short_stature"],
      summary: "auto",
      rationale: "A results chapter opens by describing who was studied.",
    },
    {
      id: "short_vs_not",
      type: "compare_groups",
      title: "Children with and without short stature",
      group: "short_stature",
      variables: ["age_yrs", "sex", "age_at_1st_transfusion_months", "consanguinity", "chelator", "compliance", "splenectomy_done", "pre_transfusion_hb_g_dl", "s_ferritin_ng_ml", "vit_d_ng_ml"],
      test: "auto",
      rationale: "The two groups hold different children, so each factor is compared between independent groups.",
    },
    {
      id: "ferritin_growth",
      type: "correlation",
      title: "Serum ferritin, growth and vitamin D",
      variables: ["s_ferritin_ng_ml"],
      with: ["height_z_score", "vit_d_ng_ml", "pre_transfusion_hb_g_dl"],
      method: "auto",
      rationale: "All of these are measurements, so correlation shows whether they rise and fall together.",
    },
    {
      id: "predictors",
      type: "regression",
      title: "Independent predictors of short stature",
      family: "logistic",
      outcome: "short_stature",
      predictors: ["age_yrs", "pre_transfusion_hb_g_dl", "ferritin_1000", "compliance"],
      univariable: true,
      multivariable: true,
      rationale: "Short stature is a yes/no outcome, and logistic regression separates the effect of each factor from the others. Four factors is as many as this number of short children allows.",
    },
    {
      id: "ferritin_cutoff",
      type: "roc",
      title: "Serum ferritin as a marker of short stature",
      outcome: "short_stature",
      markers: ["s_ferritin_ng_ml"],
      cutoff: "youden",
      rationale: "A ROC curve shows how well one measurement separates two groups, and gives the best cut-off.",
    },
    {
      id: "six_months",
      type: "paired",
      title: "Serum ferritin before and after six months of chelation",
      measures: ["s_ferritin_ng_ml", "s_ferritin_at_6_months_ng_ml"],
      test: "auto",
      rationale: "The same children were measured twice, so each child is compared with themselves.",
    },
  ],
  questions: [
    {
      id: "short_stature_definition",
      question: "How did you define short stature?",
      options: ["Height Z score below −2", "Height below the 3rd centile", "Another definition"],
      assumed: "Height Z score below −2",
    },
  ],
};

export const SAMPLE_STUDY: SampleStudy = { label: "Sample: children with thalassaemia", workbook, question, plan, overrides };
