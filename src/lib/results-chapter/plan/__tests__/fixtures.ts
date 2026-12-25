import type { AnalysisPlan, AnalysisSpec, Derivation } from "../../types";
import { SMALL_CELL, type DatasetProfile } from "../../ingest/profile";
import type { PlanColumn, PlanContext } from "../context";

export function numeric(id: string, extra: Partial<PlanColumn> = {}): PlanColumn {
  return { id, label: id.replaceAll("_", " "), kind: "continuous", present: 100, distinct: 60, min: 1, max: 90, ...extra };
}
export function yesNo(id: string, yes = 40, extra: Partial<PlanColumn> = {}): PlanColumn {
  return {
    id, label: id.replaceAll("_", " "), kind: "binary", present: 100, distinct: 2,
    levels: [{ value: 0, label: "No", count: 100 - yes }, { value: 1, label: "Yes", count: yes }],
    ...extra,
  };
}
export function category(id: string, values: (string | number)[], extra: Partial<PlanColumn> = {}): PlanColumn {
  return {
    id, label: id.replaceAll("_", " "), kind: "nominal", present: 100, distinct: values.length,
    levels: values.map((value) => ({ value, label: String(value), count: Math.floor(100 / values.length) })),
    ...extra,
  };
}

export const cohort: PlanContext = {
  n: 100,
  columns: [
    { id: "case_no", label: "Case No", kind: "id", present: 100, distinct: 100 },
    { id: "remarks", label: "Remarks", kind: "text", present: 60, distinct: 55 },
    { id: "surgery_date", label: "Surgery date", kind: "date", present: 100, distinct: 80 },
    { id: "discharge_date", label: "Discharge date", kind: "date", present: 98, distinct: 80 },
    numeric("age"),
    category("sex", ["F", "M"], { kind: "binary" }),
    category("treatment_group", ["A", "B"], { kind: "binary" }),
    category("site", [1, 2, 3]),
    category("asa_grade", [1, 2, 3], { kind: "ordinal" }),
    numeric("hb_pre", { unit: "g/dL" }),
    numeric("hb_post", { unit: "g/dL" }),
    yesNo("infection", 40),
    yesNo("death", 6),
    numeric("followup_months"),
    { ...numeric("constant"), distinct: 1 },
  ],
};

export function plan(analyses: AnalysisSpec[], derivations: Derivation[] = []): AnalysisPlan {
  return { question: "q", design: "cohort", derivations, analyses, questions: [] };
}

/** The same data as the browser would send it. */
export function asProfile({ n, columns }: PlanContext): DatasetProfile {
  return {
    rows: n,
    columns: columns.map(({ present, levels, ...column }) => ({
      ...column,
      missing: n - present,
      levels: levels?.map(({ value, label, count = 0 }) => ({ value, label, count: count < SMALL_CELL ? null : count })),
    })),
  };
}
