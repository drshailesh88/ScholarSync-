/** Tables for regression, survival and ROC analyses. */
import { tooLargeOf, type CoefficientRow, type TermRow } from "../stats/regression";
import type { CutoffPerformance } from "../stats/roc";
import type { ResultTable, StatResult, TableCell } from "../types";
import { backwardOf, columnOf, isCategorical, isScore, labelWithUnit, levelsOf, okResult, predictorsOf, resultOf, selectionOf, TOO_CERTAIN, type Finished, type SpecOf } from "../run/context";
import { modelContents, rocModel } from "../run/rocModels";
import {
  abbreviations, blank, cell, countCell, estimateCell, head, missingNote, numberCell, pCell, rowLabel, table, type Abbreviation,
} from "./cells";
import { alwaysKept, backwardRule, stepsTable } from "./backward";
import { effectDigits, formatNumber, limitsText, inSentence, listText, pText, summaryDigits } from "./format";

export interface RegressionDetails {
  coefficients: CoefficientRow[];
  terms: TermRow[];
  events?: number;
  nonEvents?: number;
}
export const regressionDetails = (r: StatResult): RegressionDetails => r.details as unknown as RegressionDetails;

export interface EffectName { name: string; short: Abbreviation; long: string; ratio: boolean }
export function effectName(r: StatResult | undefined, family: string): EffectName {
  const kind = r?.estimates[0]?.name ?? { linear: "coefficient", logistic: "odds_ratio", poisson: "rate_ratio", cox: "hazard_ratio" }[family] ?? "coefficient";
  switch (kind) {
    case "odds_ratio": return { name: kind, short: "OR", long: "odds ratio", ratio: true };
    case "hazard_ratio": return { name: kind, short: "HR", long: "hazard ratio", ratio: true };
    case "risk_ratio": return { name: kind, short: "RR", long: "risk ratio", ratio: true };
    case "rate_ratio": return { name: kind, short: "IRR", long: "rate ratio", ratio: true };
    default: return { name: "coefficient", short: "B", long: "coefficient", ratio: false };
  }
}

/** One table line's effect: value with its interval, on the scale that is reported. */
export function effectOf(row: CoefficientRow | undefined): { value: number; ci: CoefficientRow["ci"]; p: number; ratio: boolean } | null {
  if (!row) return null;
  return row.ratio !== undefined
    ? { value: row.ratio, ci: row.ratioCi ?? row.ci, p: row.p, ratio: true }
    : { value: row.estimate, ci: row.ci, p: row.p, ratio: false };
}
export function digitsForEffect(e: { value: number; ci: CoefficientRow["ci"]; ratio: boolean }): number {
  if (e.ratio) return effectDigits(e.value, e.ci);
  return Math.min(5, Math.max(2, summaryDigits(1, Math.abs(e.ci.high - e.ci.low))));
}
export const rowFor = (r: StatResult | undefined, predictor: string, level?: string | number): CoefficientRow | undefined =>
  r ? regressionDetails(r).coefficients.find((c) => c.term === predictor && (level === undefined ? c.level === null : String(c.level?.value) === String(level))) : undefined;

export function regressionTables({ spec, data, results }: Finished<SpecOf<"regression">>): ResultTable[] {
  const multi = okResult(results, "multi");
  const predictors = predictorsOf(spec);
  const selection = selectionOf(results);
  const back = backwardOf(results);
  // With backward selection the full model has a column of its own, before the selected one.
  const full = okResult(results, "full");
  const screened = (id: string): boolean => !selection || selection.entered.some((e) => e.id === id);
  const entered = (id: string): boolean => (full && back ? back.final.includes(id) : screened(id));
  const unis = new Map(predictors.map((p) => [p, okResult(results, `uni_${p}`)]));
  const anyUni = results.some((r) => r.key.startsWith("uni_"));
  const hasMulti = resultOf(results, "multi") !== undefined;
  const first = multi ?? full ?? [...unis.values()].find((r) => r !== undefined);
  if (!first) return [];
  const effect = effectName(first, spec.family);
  const outcome = columnOf(data, spec.outcome);
  const countsEvents = spec.family === "logistic" || spec.family === "cox" || effect.short === "RR";

  // The P values of a selected model were not planned tests, so none is marked as significant.
  const marked = (r: StatResult | undefined): boolean => !(full && r === multi);
  const cells = (r: StatResult | undefined, tried: boolean, predictor: string, level?: string | number, refusedAsTooLarge = false): TableCell[] => {
    const e = effectOf(rowFor(r, predictor, level));
    if (!e) return tried ? [blank(refusedAsTooLarge ? "Not fitted" : "Not estimable"), blank("–")] : [blank("–"), blank("–")];
    return [estimateCell(e.value, e.ci, digitsForEffect(e)), pCell(e.p, marked(r))];
  };
  const pair = (predictor: string, level?: string | number): TableCell[] => [
    ...(anyUni ? cells(unis.get(predictor), true, predictor, level, tooLargeOf(resultOf(results, `uni_${predictor}`)) !== undefined) : []),
    ...(full ? (screened(predictor) ? cells(full, true, predictor, level) : [blank("–"), blank("–")]) : []),
    ...(hasMulti ? (entered(predictor) ? cells(multi, true, predictor, level, tooLargeOf(resultOf(results, "multi")) !== undefined) : [blank("–"), blank("–")]) : []),
  ];

  const rows: TableCell[][] = [];
  let measured = false;
  /** Whether each model shown, from left to right, was given this variable. */
  const given = (id: string): boolean[] => [...(anyUni ? [true] : []), ...(full ? [screened(id)] : []), ...(hasMulti ? [entered(id)] : [])];
  for (const id of predictors) {
    const column = columnOf(data, id);
    const source = unis.get(id) ?? full ?? multi;
    if (!isCategorical(column) || isScore(column)) {
      measured = true;
      rows.push([rowLabel(labelWithUnit(column)), numberCell(source?.n, "count"), ...pair(id)]);
      continue;
    }
    const term = source ? regressionDetails(source).terms.find((t) => t.id === id) : undefined;
    const levels = term?.levels ?? levelsOf(data, column).map((l) => ({ ...l, n: NaN, events: undefined }));
    const reference = term?.reference;
    const whole = (r: StatResult | undefined) => (r ? regressionDetails(r).terms.find((t) => t.id === id) : undefined);
    const overall = (r: StatResult | undefined): TableCell[] => {
      const t = whole(r);
      return [blank(), t && t.df > 1 && t.p !== null ? pCell(t.p, marked(r)) : blank()];
    };
    rows.push([rowLabel(column.label), blank(), ...(anyUni ? overall(unis.get(id)) : []), ...(full ? overall(full) : []), ...(hasMulti ? overall(multi) : [])]);
    const ordered = reference ? [...levels.filter((l) => l.value === reference.value), ...levels.filter((l) => l.value !== reference.value)] : levels;
    for (const l of ordered) {
      const count = countsEvents && l.events !== undefined && Number.isFinite(l.n)
        ? cell(`${l.events}/${l.n}`, [l.events, l.n], { align: "center" })
        : numberCell(l.n, "count");
      if (l.value === reference?.value) rows.push([rowLabel(l.label, 1), count, ...given(id).flatMap((yes) => [blank(yes ? "Reference" : "–"), blank("–")])]);
      else rows.push([rowLabel(l.label, 1), count, ...pair(id, l.value)]);
    }
  }
  const effectHead = `${effect.short} (95% CI)`;
  const models = full ? [...(anyUni ? ["Univariable"] : []), "Full model", "Selected model"] : ["Univariable", "Multivariable"];
  const header: TableCell[][] = (anyUni || full) && hasMulti
    ? [
        [head("", { align: "left" }), head(""), ...models.map((m) => head(m, { colSpan: 2 }))],
        [head("Variable", { align: "left" }), head(countsEvents ? "Events/patients" : "n"), ...models.flatMap((m) => [head(m === "Univariable" ? effectHead : `Adjusted ${effectHead}`), head("P value")])],
      ]
    : [[head("Variable", { align: "left" }), head(countsEvents ? "Events/patients" : "n"), head(hasMulti && predictors.length > 1 ? `Adjusted ${effectHead}` : effectHead), head("P value")]];

  const notes: (string | null)[] = [abbreviations(effect.short, "CI")];
  if (measured) notes.push(`For measurements the ${effect.long} is for a rise of one unit.`);
  if (rows.some((r) => r[1].text === "" && r.slice(2).some((c) => c.values?.length)))
    notes.push("The P value beside a variable's name tests the variable as a whole; those beside its categories compare each with the reference.");
  if (full && back) {
    const d = regressionDetails(full);
    notes.push(`Full model: ${full.n} patients with complete data${d.events !== undefined ? ` and ${d.events} events` : ""}.${multi ? ` Selected model: the same ${multi.n} patients${d.events !== undefined ? ` and ${regressionDetails(multi).events} events` : ""}.` : ""} The full model holds ${selection ? `the variables entered: ${selection.entered.map((e) => columnOf(data, e.id).label).join(", ")}` : "all listed variables"}.`);
    notes.push(modelFitNote(full)?.replace(/^/, "Full model: ") ?? null);
    if (multi) notes.push(modelFitNote(multi)?.replace(/^/, "Selected model: ") ?? null);
    notes.push(`The selected model is what backward selection left: ${backwardRule(back)}. A dash marks a variable that is not in the model.${alwaysKept(back) ? ` ${alwaysKept(back)}` : ""}`, multi ? `${TOO_CERTAIN} These P values are therefore not marked in bold.` : null);
  } else if (multi) {
    notes.push(`Multivariable model: ${multi.n} patients with complete data${countsEvents ? `, ${regressionDetails(multi).events ?? "–"} events` : ""}, ${selection ? "" : "all listed "}variables entered together${selection ? `: ${selection.entered.map((e) => columnOf(data, e.id).label).join(", ")}` : ""}.`);
    notes.push(modelFitNote(multi));
    if (back) notes.push(`Backward selection was applied (${backwardRule(back)}) and removed no variable.${alwaysKept(back) ? ` ${alwaysKept(back)}` : ""}`, TOO_CERTAIN);
  }
  if (selection)
    notes.push(`Variables were entered in the ${full ? "full" : "multivariable"} model when their univariable P value was below ${selection.below}${selection.entered.some((e) => e.kept) ? `; ${listText(selection.entered.filter((e) => e.kept).map((e) => columnOf(data, e.id).label))} ${selection.entered.filter((e) => e.kept).length === 1 ? "was" : "were"} entered whatever ${selection.entered.filter((e) => e.kept).length === 1 ? "its P value" : "their P values"}` : ""}.${selection.left.length ? " A dash marks a variable that was not entered." : ""}`);
  notes.push(first.method === "firth_logistic" ? "Firth's penalised logistic regression; profile penalised likelihood confidence intervals and penalised likelihood ratio P values." : modelMethodNote(spec.family, effect));
  const refused = results.filter((r) => r.result.status === "refused");
  for (const r of refused)
    notes.push(`${r.key === "multi" ? `${full ? "Selected" : "Multivariable"} model not ${tooLargeOf(r.result) ? "fitted" : "shown"}` : `${columnOf(data, r.key.slice(4)).label}, univariable: not ${tooLargeOf(r.result) ? "fitted" : "estimable"}`}. ${r.result.refusal ?? ""}`);
  notes.push(missingNote([...new Set([spec.outcome, ...(spec.time ? [spec.time] : []), ...predictors])].map((id) => columnOf(data, id))));
  const what = effect.ratio || spec.family !== "linear" ? "Factors associated with" : "Predictors of";
  return [
    table(`${spec.id}_table`, spec.title || `${what} ${inSentence(outcome.label)}`, header, rows, notes),
    ...(back?.steps.length ? [stepsTable(spec.id, outcome.label, back)] : []),
  ];
}

function modelMethodNote(family: string, effect: EffectName): string {
  switch (family) {
    case "logistic": return "Logistic regression; Wald confidence intervals and P values.";
    case "cox": return "Cox proportional hazards regression; Wald confidence intervals and P values.";
    case "poisson": return effect.short === "RR" ? "Poisson regression with robust standard errors; Wald P values." : "Poisson regression; Wald confidence intervals and P values.";
    default: return "Linear regression by least squares; P values from the t distribution.";
  }
}
function modelFitNote(r: StatResult): string | null {
  const d = r.details as { r2?: number; adjustedR2?: number; nagelkerkeR2?: number; auc?: number; hosmerLemeshow?: { statistic: number; df: number; p: number } | null; concordance?: number | { value: number } };
  if (d.r2 !== undefined && d.adjustedR2 !== undefined) return `R² = ${formatNumber(d.r2, "decimal", 3)}; adjusted R² = ${formatNumber(d.adjustedR2, "decimal", 3)}.`;
  if (d.nagelkerkeR2 !== undefined) {
    const parts = [`Nagelkerke R² = ${formatNumber(d.nagelkerkeR2, "decimal", 3)}`];
    if (d.auc !== undefined) parts.push(`area under the ROC curve = ${formatNumber(d.auc, "decimal", 3)}`);
    if (d.hosmerLemeshow) parts.push(`Hosmer-Lemeshow χ² = ${formatNumber(d.hosmerLemeshow.statistic, "decimal")} (df ${d.hosmerLemeshow.df}), ${pText(d.hosmerLemeshow.p)}`);
    return `${parts.join("; ")}.`;
  }
  return null;
}

// ── ROC ────────────────────────────────────────────────────────────────────
export interface RocDetails {
  nCases: number;
  nControls: number;
  auc: number;
  direction: "higher" | "lower";
  cutoff: CutoffPerformance | null;
  curve: { threshold: number | null; sensitivity: number; specificity: number }[];
  event: { label: string };
}
export const rocDetails = (r: StatResult): RocDetails => r.details as unknown as RocDetails;

const percentCi = (v: { value: number; low: number; high: number } | null | undefined): TableCell =>
  v
    ? cell(`${formatNumber(v.value, "proportion")} (${limitsText(v, "proportion")})`, [v.value * 100, v.low * 100, v.high * 100], { align: "center" })
    : blank("–");

export function rocTables({ spec, data, results }: Finished<SpecOf<"roc">>): ResultTable[] {
  const shown = spec.markers.flatMap((m) => {
    const r = okResult(results, m);
    return r ? [{ marker: columnOf(data, m), r, d: rocDetails(r) }] : [];
  });
  if (!shown.length) return [];
  const outcome = columnOf(data, spec.outcome);
  const event = shown[0].d.event.label;
  const modelled = shown.flatMap((s) => rocModel(s.r) ?? []);
  const refused = results.filter((r) => r.result.status === "refused").map((r) => `${columnOf(data, r.key).label}: ${r.result.refusal ?? "not shown"}`);
  const out = [
    table(
      `${spec.id}_table`,
      spec.title || `ROC curve analysis for ${inSentence(outcome.label)}`,
      [[head("Marker", { align: "left" }), head(`${outcome.label}: ${event}/other, n`), head("AUC (95% CI)"), head("P value")]],
      shown.map(({ marker, r, d }) => {
        const auc = r.estimates.find((e) => e.name === "auc");
        return [rowLabel(labelWithUnit(marker)), cell(`${d.nCases}/${d.nControls}`, [d.nCases, d.nControls], { align: "center" }), estimateCell(auc?.value, auc?.ci, 3), pCell(auc?.p)];
      }),
      [
        abbreviations("AUC", "ROC", "CI"),
        `Outcome: ${outcome.label} = ${event}. P values test the AUC against 0.5; intervals by DeLong's method.`,
        modelled.length ? `${listText(modelled.map((m) => modelContents(data, m)))}. ${modelled.length === 1 ? "This is" : "Each is"} the risk predicted by a logistic regression model with the variables named, tested on the same patients (apparent performance, not cross-validated).` : null,
        ...refused,
        missingNote([spec.outcome, ...spec.markers.filter((id) => resultOf(results, id)?.status !== "refused")].map((id) => columnOf(data, id))),
      ],
    ),
  ];
  const stated = typeof spec.cutoff === "number";
  const cuts = shown.filter((s) => s.d.cutoff !== null);
  if (cuts.length)
    out.push(
      table(
        `${spec.id}_cutoffs`,
        `Diagnostic performance of ${listText(cuts.map((s) => inSentence(s.marker.label)))} at the ${stated ? "stated" : "best"} cut-off${stated && modelled.length ? "s" : ""}`,
        [[head("Marker", { align: "left" }), head("Cut-off"), head("Sensitivity, % (95% CI)"), head("Specificity, % (95% CI)"), head("PPV, % (95% CI)"), head("NPV, % (95% CI)"), head("Accuracy, %")]],
        cuts.map(({ marker, d }) => {
          const k = d.cutoff;
          if (!k) return [];
          return [
            rowLabel(labelWithUnit(marker)),
            cell(cutText(d, k), [k.observed], { align: "center" }),
            percentCi(k.sensitivity), percentCi(k.specificity), percentCi(k.ppv), percentCi(k.npv),
            numberCell(k.accuracy ? k.accuracy.value * 100 : null, "percent"),
          ];
        }),
        [
          abbreviations("PPV", "NPV", "CI"),
          stated
            ? `The cut-off was fixed in advance.${modelled.length ? " For a model it is the predicted risk with the highest Youden index." : ""}`
            : "The cut-off has the highest Youden index (sensitivity + specificity − 1) in these patients, so performance in new patients is likely to be lower.",
          "Confidence intervals by Wilson's method.",
        ],
      ),
    );
  const compared = okResult(results, "compare");
  if (compared) {
    const pairs = (compared.details.pairs ?? []) as { a: string; b: string; difference: number; ci: StatResult["estimates"][number]["ci"]; z: number; p: number; pBonferroni: number }[];
    const many = pairs.length > 1;
    out.push(
      table(
        `${spec.id}_compare`,
        "Comparison of the areas under the ROC curves",
        [[head("Comparison", { align: "left" }), head("Difference in AUC (95% CI)"), head("z"), head("P value"), ...(many ? [head("Bonferroni P value")] : [])]],
        pairs.map((p) => [
          rowLabel(`${columnOf(data, p.a).label} − ${columnOf(data, p.b).label}`),
          estimateCell(p.difference, p.ci, 3), numberCell(p.z, "decimal"), pCell(p.p), ...(many ? [pCell(p.pBonferroni)] : []),
        ]),
        [abbreviations("AUC", "CI"), `DeLong's test for curves from the same ${compared.n} patients.`],
      ),
    );
  }
  return out;
}
/**
 * The rule for a positive result, such as "≥ 0.22". The cut-off is an observed value and is
 * printed as recorded. A calculated one with a long tail of decimals is shortened as far as
 * the shorter rule still sorts every patient the same way.
 */
export function cutText({ direction }: Pick<RocDetails, "direction">, { observed, threshold }: Pick<CutoffPerformance, "observed" | "threshold">): string {
  const recorded = Number(observed.toPrecision(6));
  let digits = (String(recorded).split(".")[1] ?? "").length;
  if (digits > 3)
    for (let d = 1; d < digits; d++) {
      const short = Number(recorded.toFixed(d));
      if (direction === "higher" ? short <= observed && short >= threshold : short >= observed && short <= threshold) { digits = d; break; }
    }
  return `${direction === "higher" ? "≥" : "≤"} ${formatNumber(recorded, "decimal", digits)}`;
}
export { countCell };
