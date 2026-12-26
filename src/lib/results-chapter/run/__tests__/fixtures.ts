/** A small made-up dataset, the same on every run. */
import type { AnalysisPlan, AnalysisSpec, Column, Dataset, Derivation, Level, Row } from "../../types";

export const noYes: Level[] = [{ value: 0, label: "No" }, { value: 1, label: "Yes" }];

export function dataset(columns: Omit<Column, "missing" | "sourceIndex">[], rows: Row[]): Dataset {
  return {
    name: "Test study", rows,
    columns: columns.map((c, i) => ({ ...c, sourceIndex: i, missing: rows.filter((r) => r[c.id] === null || r[c.id] === undefined).length })),
  };
}
export function planOf(analyses: AnalysisSpec[], derivations: Derivation[] = []): AnalysisPlan {
  return { question: "Does the drug work?", design: "cohort", derivations, analyses, questions: [] };
}

/** Mulberry32: a tiny seeded generator. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 80 patients in two arms. The drug lowers pain; age does nothing; 4 values of `hb` are missing. */
export function trial(): Dataset {
  const next = random(11);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const rows = Array.from({ length: 80 }, (_, i): Row => {
    const drug = i % 2;
    const before = Math.round(60 + 8 * normal());
    return {
      arm: drug, age: Math.round(50 + 10 * normal()), sex: next() < 0.5 ? "M" : "F",
      hb: i < 4 ? null : Number((12 + 1.5 * normal()).toFixed(1)),
      before, after: Math.round(before - 5 - 12 * drug + 6 * normal()),
      grade: 1 + Math.floor(next() * 3), relief: next() < (drug ? 0.7 : 0.3) ? 1 : 0, rare: i === 3 ? 1 : 0,
      months: Number((1 + 23 * next()).toFixed(1)), died: next() < (drug ? 0.35 : 0.7) ? 1 : 0,
    };
  });
  return dataset([
    { id: "arm", label: "Arm", kind: "binary", levels: [{ value: 0, label: "Placebo" }, { value: 1, label: "Drug" }] },
    { id: "age", label: "Age", kind: "continuous", unit: "years" },
    { id: "sex", label: "Sex", kind: "binary", levels: [{ value: "M", label: "Male" }, { value: "F", label: "Female" }] },
    { id: "hb", label: "Haemoglobin", kind: "continuous", unit: "g/dL" },
    { id: "before", label: "Pain before", kind: "continuous", unit: "mm" },
    { id: "after", label: "Pain after", kind: "continuous", unit: "mm" },
    { id: "grade", label: "Grade", kind: "ordinal", levels: [1, 2, 3].map((v) => ({ value: v, label: String(v) })) },
    { id: "relief", label: "Pain relief", kind: "binary", levels: noYes },
    { id: "rare", label: "Rash", kind: "binary", levels: noYes },
    { id: "months", label: "Follow-up", kind: "continuous", unit: "months" },
    { id: "died", label: "Death", kind: "binary", levels: noYes },
  ], rows);
}
