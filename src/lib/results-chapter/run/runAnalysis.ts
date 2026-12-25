/**
 * Runs an analysis plan: new columns, filters, one analysis at a time. An
 * analysis that cannot be done is refused with a reason; it never stops the
 * others, and nothing misleading is printed in its place.
 */
import { refuse } from "../stats/support";
import type { AnalysisOutput, AnalysisPlan, AnalysisSpec, CutUsed, Dataset, ResultFigure, ResultTable } from "../types";
import { analysisCode } from "../r/generate";
import { buildFigures } from "../write/buildFigures";
import { buildTables } from "../write/tables";
import { cutsOf, type Finished, type KeyedResult, type SpecOf } from "./context";
import { runCompare, runDescribe } from "./groups";
import { runAgreement, runCorrelation, runPaired } from "./measures";
import { runDiagnostic, runRegression, runRoc, runSurvival } from "./models";
import { applyFilters, columnsOf, describeFilters, prepare, type Prepared } from "./prepare";
import { withRocModels } from "./rocModels";
import { patientNamer, readableResult, type RowOrigins } from "./wording";

export const REFUSED_KEY = "analysis";
/** Kept in every result's details, so that the text can say who was analysed. */
export interface Sample {
  records: number; included: number; missing: { label: string; count: number }[];
  /** Groups made from the sample itself that this analysis uses. */
  cuts?: SampleCutOff[];
}
export interface SampleCutOff extends Pick<CutUsed, "at" | "text" | "method"> { id: string; label: string }

/**
 * `rowOrigins` (from the ingest step) lets a warning name the row of the resident's own
 * sheet. Without it a warning says "patient 19 in the cleaned data", never "row 19".
 */
export function runPlan(dataset: Dataset, plan: AnalysisPlan, rowOrigins?: RowOrigins): AnalysisOutput[] {
  const prepared = prepare(dataset, plan);
  const seen = new Set<string>();
  return plan.analyses.map((asked) => {
    let id = asked.id;
    for (let i = 2; seen.has(id); i++) id = `${asked.id}_${i}`;
    seen.add(id);
    return runOne(prepared, id === asked.id ? asked : { ...asked, id }, plan.primaryOutcome, rowOrigins);
  });
}

function runOne(prepared: Prepared, spec: AnalysisSpec, primary?: string, rowOrigins?: RowOrigins): AnalysisOutput {
  const whole = prepared.dataset;
  let data = whole;
  let results: KeyedResult[];
  try {
    for (const id of columnsOf(spec)) {
      if (whole.columns.some((c) => c.id === id)) continue;
      const why = prepared.failed.get(id);
      throw new Error(why ? `It needs the new column "${id}", which could not be made: ${why}` : `The data have no column called "${id}".`);
    }
    data = applyFilters(whole, spec.filter);
    if (data.rows.length === 0) throw new Error(spec.filter?.length ? `No patient meets the condition (${describeFilters(whole, spec.filter)}).` : "There are no patients in the data.");
    results = dispatch(spec, data);
    if (!results.length) throw new Error("There was nothing to analyse.");
  } catch (e) {
    results = [{ key: REFUSED_KEY, result: refuse(spec.type, spec.title || spec.type, data.rows.length, reason(e)) }];
  }
  const missing = attempt(() => columnsOf(spec), [], false).flatMap((id) => {
    const c = data.columns.find((x) => x.id === id);
    return c && c.missing > 0 ? [{ label: c.label, count: c.missing }] : [];
  });
  const cuts = attempt(() => columnsOf(spec), [], false).flatMap((id): SampleCutOff[] => {
    const c = whole.columns.find((x) => x.id === id);
    return c?.cut ? [{ id, label: c.label, at: c.cut.at, text: c.cut.text, method: c.cut.method }] : [];
  });
  const sample: Sample = { records: whole.rows.length, included: data.rows.length, missing, ...(cuts.length ? { cuts } : {}) };
  const name = patientNamer(whole, data, rowOrigins);
  results = results.map((r) => {
    const result = readableResult(r.result, name);
    return { key: r.key, result: { ...result, details: { ...result.details, sample } } };
  });
  return assemble({ spec, data, results, primary }, whole);
}

/** Tables, figures and R code for finished results. Each can fail alone without losing the numbers. */
export function assemble(finished: Finished, whole: Dataset): AnalysisOutput {
  const { spec, results } = finished;
  if (spec.type === "roc") finished = withRocModels(finished as Finished<SpecOf<"roc">>);
  return {
    spec, results,
    tables: attempt<ResultTable[]>(() => withCutNotes(buildTables(finished), finished), []),
    figures: attempt<ResultFigure[]>(() => buildFigures(finished), []),
    rCode: attempt(() => analysisCode(finished, whole), `# ${spec.id}: the R code could not be written`),
  };
}

/** The cut-offs that came from the sample are stated under the first table. */
function withCutNotes(tables: ResultTable[], f: Finished): ResultTable[] {
  const cuts = cutsOf(f.results);
  return cuts.length ? tables.map((t, i) => (i ? t : { ...t, footnotes: [...t.footnotes, ...cuts.map((c) => c.text)] })) : tables;
}

function reason(e: unknown): string {
  // Errors thrown on purpose are sentences for the reader; anything else is a bug and reads as one.
  if (e instanceof Error && e.constructor === Error) return e.message;
  return `Something went wrong inside the program, so this analysis was left out (${e instanceof Error ? e.message : String(e)}).`;
}
function attempt<T>(f: () => T, fallback: T, strict = true): T {
  try {
    return f();
  } catch (e) {
    if (strict && typeof process !== "undefined" && process.env?.RESULTS_CHAPTER_STRICT) throw e;
    return fallback;
  }
}

function dispatch(spec: AnalysisSpec, data: Dataset): KeyedResult[] {
  switch (spec.type) {
    case "describe": return runDescribe(spec, data);
    case "compare_groups": return runCompare(spec, data);
    case "paired": return runPaired(spec, data);
    case "correlation": return runCorrelation(spec, data);
    case "regression": return runRegression(spec, data);
    case "survival": return runSurvival(spec, data);
    case "roc": return runRoc(spec, data);
    case "diagnostic": return runDiagnostic(spec, data);
    case "agreement": return runAgreement(spec, data);
  }
}
