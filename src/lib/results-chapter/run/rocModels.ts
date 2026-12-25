/**
 * Logistic models scored as ROC markers. Each model becomes one more column, the
 * risk it predicts for each patient, so that every ROC step treats it as a marker.
 */
import { logisticRegression } from "../stats/regression";
import { refuse } from "../stats/support";
import type { Dataset, StatResult } from "../types";
import { columnOf, scoresAsNumbers, type Finished, type KeyedResult, type SpecOf } from "./context";

/** Stored in `details.model` of the model's own ROC result. */
export interface RocModel { label: string; predictors: string[]; fitted: number[]; rowIndex: number[] }
export const modelId = (i: number): string => `roc_model_${i + 1}`;
export const rocModel = (r: StatResult | undefined): RocModel | undefined => r?.details.model as RocModel | undefined;

/** Fits model `i` and returns the risks, or the refusal when the model cannot be fitted. */
export function fitRocModel(spec: SpecOf<"roc">, raw: Dataset, i: number): { model: RocModel; warnings: string[] } | { refused: StatResult } {
  const asked = spec.models?.[i];
  const predictors = [...new Set(asked?.predictors ?? [])].filter((id) => id !== spec.outcome);
  if (!predictors.length) return { refused: refuse("roc", asked?.label.trim() || `Model ${i + 1}`, 0, "The model has no predictor apart from the outcome itself.") };
  const r = logisticRegression(scoresAsNumbers(raw), { outcome: spec.outcome, predictors });
  if (r.status !== "ok") return { refused: r };
  return {
    warnings: r.warnings,
    model: {
      label: asked?.label.trim() || `Model ${i + 1}`, predictors,
      // Patients with the same values must share a risk exactly, whatever the last bit of the sum.
      fitted: Array.from(r.details.fitted as ArrayLike<number>, (v) => Number(v.toFixed(12))),
      rowIndex: Array.from(r.details.rowIndex as ArrayLike<number>),
    },
  };
}

function withRisk(data: Dataset, id: string, label: string, model: RocModel | undefined): Dataset {
  const risk = new Map(model?.rowIndex.map((row, k) => [row, model.fitted[k]]));
  return {
    ...data,
    columns: [...data.columns, { id, label, kind: "continuous", missing: data.rows.length - risk.size, sourceIndex: -1 }],
    rows: data.rows.map((r, k) => ({ ...r, [id]: risk.get(k) ?? null })),
  };
}

/** The analysis with its models added as markers, for the tables, figures, prose and R. */
export function withRocModels(f: Finished<SpecOf<"roc">>): Finished<SpecOf<"roc">> {
  const { spec, results } = f;
  if (!spec.models?.length) return f;
  let data = f.data;
  spec.models.forEach((m, i) => { data = withRisk(data, modelId(i), m.label.trim() || `Model ${i + 1}`, rocModel(results.find((r) => r.key === modelId(i))?.result)); });
  return { ...f, data, spec: { ...spec, markers: [...new Set(spec.markers), ...spec.models.map((_, i) => modelId(i))] } };
}

/** Adds the risk columns to the data; refused models come back as finished results. */
export function addRocModels(spec: SpecOf<"roc">, raw: Dataset): { data: Dataset; models: Map<string, { model: RocModel; warnings: string[] }>; refused: KeyedResult[] } {
  let data = raw;
  const models = new Map<string, { model: RocModel; warnings: string[] }>();
  const refused: KeyedResult[] = [];
  spec.models?.forEach((_, i) => {
    const fit = fitRocModel(spec, raw, i);
    if ("refused" in fit) { refused.push({ key: modelId(i), result: fit.refused }); return; }
    models.set(modelId(i), fit);
    data = withRisk(data, modelId(i), fit.model.label, fit.model);
  });
  return { data, models, refused };
}

/** "Model A: age, smoking". */
export const modelContents = (data: Dataset, m: RocModel): string => `${m.label}: ${m.predictors.map((id) => columnOf(data, id).label).join(", ")}`;
