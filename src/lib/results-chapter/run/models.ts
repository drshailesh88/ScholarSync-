/** Runs regression, survival, ROC and diagnostic analyses on the engine. */
import { compareTests, diagnosticAccuracy } from "../stats/diagnostic";
import { linearRegression, logisticRegression, poissonRegression, riskRatioRegression, tooLargeOf, type CoefficientRow, type TermRow } from "../stats/regression";
import { compareRoc, rocAnalysis } from "../stats/roc";
import { backwardSelection } from "../stats/selection";
import { Refusal } from "../stats/design";
import { qchisq } from "../stats/distributions";
import { finish, interval, refuse } from "../stats/support";
import { coxRegression, kaplanMeier, logRankTest, type KaplanMeierCurve } from "../stats/survival";
import type { BackwardSelection, Dataset, StatResult } from "../types";
import { columnOf, isCategorical, isScore, numbersOf, predictorsOf, scoresAsNumbers, TOO_CERTAIN, type Backward, type KeyedResult, type Selection, type SpecOf } from "./context";
import { addRocModels } from "./rocModels";
import { splitRows } from "./summaries";

const withChoices = (r: StatResult, ...choices: string[]): StatResult => ({ ...r, choices: [...choices, ...r.choices] });
export const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

export function runRegression(spec: SpecOf<"regression">, raw: Dataset): KeyedResult[] {
  const whole = scoresAsNumbers(raw);
  const predictors = predictorsOf(spec);
  const outcome = columnOf(raw, spec.outcome);
  const firth = spec.firth === true && spec.family === "logistic";
  const reference = spec.reference
    ? Object.fromEntries(Object.entries(spec.reference).filter(([id]) => predictors.includes(id) && isCategorical(columnOf(whole, id))))
    : undefined;
  const yesNo = outcome.kind === "binary" || outcome.levels?.length === 2;
  const fit = (terms: string[], data = whole): StatResult => {
    switch (spec.family) {
      case "linear": return linearRegression(data, { outcome: spec.outcome, predictors: terms, reference });
      case "logistic": return withProfileLimits(logisticRegression(data, { outcome: spec.outcome, predictors: terms, reference, firth }));
      case "poisson": return yesNo
        ? riskRatioRegression(data, { outcome: spec.outcome, predictors: terms, reference })
        : poissonRegression(data, { outcome: spec.outcome, predictors: terms, reference });
      case "cox": {
        if (!spec.time) throw new Error("Cox regression needs a follow-up time.");
        return coxRegression(data, { time: spec.time, event: spec.outcome, predictors: terms, reference });
      }
    }
  };
  const single = predictors.length === 1;
  const select = single ? undefined : spec.select;
  const suits = spec.family === "cox" || (spec.family === "logistic" && !firth);
  const back = single || !suits ? undefined : spec.backward;
  const uni = select !== undefined || (spec.univariable ?? (!single && spec.multivariable !== false));
  const multi = single ? !uni : back !== undefined || (spec.multivariable ?? true);
  const scores = (ids: string[]): string[] => {
    const labels = ids.filter((id) => isScore(columnOf(raw, id))).map((id) => columnOf(raw, id).label);
    return labels.length ? [`entered as a number, not as separate categories: ${labels.join(", ")}`] : [];
  };
  const aside = [
    ...(spec.firth && !firth ? ["Firth's method is for logistic regression only, so it was not used"] : []),
    ...(spec.backward && !suits ? [`backward selection works here only for ordinary logistic and Cox regression, so every variable was kept in the model`] : []),
  ];
  const finished = (model: StatResult, terms: string[]): KeyedResult[] => (back ? backward(spec, whole, model, terms, back, reference, fit) : [{ key: "multi", result: spec.backward && !suits ? { ...model, warnings: [...model.warnings, "Backward selection was asked for, but it works here only for ordinary logistic and Cox regression. Every variable was kept in the model."] } : model }]);
  const out: KeyedResult[] = [];
  const oneByOne = (...why: string[]): KeyedResult[] => predictors.map((p) => ({ key: `uni_${p}`, result: withChoices(fit([p]), "one predictor at a time, each using every patient with that predictor and the outcome recorded", ...why, ...aside) }));
  if (uni) out.push(...oneByOne());
  if (!multi && uni) return out;
  if (!select) {
    const model = withChoices(fit(predictors), ...scores(predictors), ...aside);
    // A refused model must not leave the reader with nothing.
    if (!uni && !single && tooLargeOf(model)) out.push(...oneByOne("added because the model with every predictor was refused and is too large for the data"));
    return [...out, ...finished(model, predictors)];
  }
  // Screening by P value, because the plan asked for it.
  const screened = predictors.map((id) => ({ id, p: wholeP(out.find((r) => r.key === `uni_${id}`)?.result, id), kept: spec.keep?.includes(id) ?? false }));
  const enters = (s: (typeof screened)[number]): boolean => s.kept || (s.p !== null && s.p < select.below);
  const selection: Selection = { below: select.below, entered: screened.filter(enters), left: screened.filter((s) => !enters(s)).map(({ id, p }) => ({ id, p })) };
  const entered = selection.entered.map((s) => s.id);
  const model = entered.length
    ? withChoices(fit(entered), `entered because their univariable P was below ${select.below}${spec.keep?.length ? " or the plan always keeps them" : ""}: ${entered.map((id) => columnOf(raw, id).label).join(", ")}`, ...scores(entered), ...aside)
    : refuse(`${spec.family}_regression`, "Multivariable model", raw.rows.length, `No predictor had a univariable P value below ${select.below}, so there was nothing to enter in a multivariable model.`);
  return [...out, ...(entered.length ? finished(model, entered) : [{ key: "multi", result: model }]).map((r) => (r.key === "multi" ? { ...r, result: { ...r.result, details: { ...r.result.details, selection } } } : r))];
}

/**
 * The full model and, beside it, what backward selection leaves of it. Both use the
 * same patients: those with every variable of the full model recorded.
 */
function backward(spec: SpecOf<"regression">, data: Dataset, full: StatResult, start: string[], rule: BackwardSelection, reference: Record<string, string | number> | undefined, fit: (terms: string[], data?: Dataset) => StatResult): KeyedResult[] {
  const label = "Model after backward selection";
  if (full.status !== "ok") return [{ key: "multi", result: { ...full, refusal: `Backward selection starts from the model with every variable, and that model could not be used. ${full.refusal ?? ""}` } }];
  if (start.every((id) => spec.keep?.includes(id))) return [{ key: "multi", result: withChoices(full, "the plan keeps every variable, so backward selection had nothing to remove") }];
  let chosen: Omit<Backward, "labels">;
  let rows: number[];
  try {
    const { rowIndex, ...rest } = backwardSelection(data, { family: spec.family === "cox" ? "cox" : "logistic", outcome: spec.outcome, time: spec.time, predictors: start, keep: spec.keep, reference, rule });
    [chosen, rows] = [rest, rowIndex];
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return [{ key: "full", result: full }, { key: "multi", result: refuse(full.method, label, full.n, e.message) }];
  }
  const details: Backward = { ...chosen, labels: Object.fromEntries(start.map((id) => [id, columnOf(data, id).label])) };
  const named = (ids: string[]): string => ids.map((id) => details.labels[id]).join(", ");
  const how = [
    chosen.by === "aic" ? "backward selection by AIC: at each step the variable whose removal lowered the AIC most was removed, until no removal lowered it (as R's step)"
      : `backward selection by P value: at each step the least significant variable was removed while its P value was above ${chosen.removeAbove} (${chosen.test === "wald" ? "Wald test" : "likelihood ratio test"})`,
    "a variable with several categories was kept or removed as a whole",
    `every step used the same ${chosen.n} patients, those with every variable of the full model recorded`,
    ...(chosen.kept.length ? [`always kept: ${named(chosen.kept)}`] : []),
  ];
  const marked = { ...full, details: { ...full.details, backward: details } };
  if (!chosen.steps.length) return [{ key: "multi", result: withChoices(marked, ...how, "no variable was removed, so the selected model is the full model") }];
  if (!chosen.final.length) return [{ key: "full", result: withChoices(marked, ...how) }, { key: "multi", result: refuse(full.method, label, full.n, "Backward selection removed every variable, so no model was left.") }];
  // Patients outside the full model lose their outcome here, so that the smaller model cannot bring them back.
  const used = new Set(rows);
  const same: Dataset = { ...data, rows: data.rows.map((r, i) => (used.has(i) ? r : { ...r, [spec.outcome]: null })) };
  const model = fit(chosen.final, same);
  if (model.status === "ok" && model.n !== full.n) return [{ key: "full", result: withChoices(marked, ...how) }, { key: "multi", result: refuse(full.method, label, model.n, `The selected model would rest on ${model.n} patients and the full model on ${full.n}, so the two cannot be set side by side.`) }];
  const missing = /^missing data:/;
  const left = `chosen by backward selection from ${named(chosen.start)}; removed: ${chosen.steps.map((s) => s.label).join(", then ")}`;
  return [{ key: "full", result: withChoices(marked, ...how) }, {
    key: "multi", result: {
      ...model, label: model.status === "ok" ? model.label : label,
      details: { ...model.details, missing: full.details.missing },
      choices: [left, ...model.choices.map((c) => (missing.test(c) ? full.choices.find((x) => missing.test(x)) ?? c : c))],
      warnings: [...model.warnings, TOO_CERTAIN],
    },
  }];
}

/** Firth's P values come from the penalised likelihood, so the matching interval is the profile one; Wald limits could contradict them. */
function withProfileLimits(r: StatResult): StatResult {
  if (r.status !== "ok" || r.method !== "firth_logistic") return r;
  const rows = r.details.coefficients as CoefficientRow[];
  return { ...r, details: { ...r.details, coefficients: rows.map((c) => ({ ...c, ratioCi: c.profileCi, waldCi: c.ratioCi })) } };
}

/** The P value of a predictor as the table prints it: of the whole variable when it has several categories. */
export function wholeP(r: StatResult | undefined, id: string): number | null {
  if (r?.status !== "ok") return null;
  const d = r.details as unknown as { terms: TermRow[]; coefficients: CoefficientRow[] };
  const t = d.terms.find((x) => x.id === id);
  if (t && t.df > 1) return t.p;
  return d.coefficients.find((c) => c.term === id)?.p ?? t?.p ?? null;
}

/** Times to print when the plan names none: usual landmarks inside the follow-up. */
export function landmarks(maxTime: number, unit: string): number[] {
  const u = unit.toLowerCase();
  const usual = /^month/.test(u) ? [1, 3, 6, 12, 24, 36, 60, 120] : /^year/.test(u) ? [1, 2, 3, 5, 10, 15, 20] : /^week/.test(u) ? [4, 12, 26, 52, 104, 156, 260] : /^day/.test(u) ? [7, 30, 90, 180, 365, 730, 1095, 1825] : [];
  const inside = usual.filter((t) => t <= maxTime * 0.95);
  if (inside.length) return inside.slice(-3);
  const step = maxTime / 4;
  const mag = 10 ** Math.floor(Math.log10(step));
  const nice = [5, 2.5, 2, 1].map((m) => m * mag).find((m) => m <= step) ?? step;
  return [1, 2, 3].map((k) => Number((k * nice).toPrecision(6)));
}

export function runSurvival(spec: SpecOf<"survival">, data: Dataset): KeyedResult[] {
  const time = columnOf(data, spec.time);
  const unit = spec.timeUnit ?? time.unit ?? "";
  const longest = Math.max(0, ...numbersOf(data.rows, spec.time));
  const at = spec.at?.length ? [...spec.at].sort((a, b) => a - b) : longest > 0 ? landmarks(longest, unit) : [];
  const common = { time: spec.time, event: spec.event, timeUnit: unit || undefined };
  const km = kaplanMeier(data, { ...common, group: spec.group, at });
  const out: KeyedResult[] = [{ key: "km", result: spec.at?.length || !at.length ? km : withChoices(km, `survival printed at ${at.join(", ")}${unit ? ` ${unit}` : ""}, chosen from the length of follow-up`) }];
  if (spec.ratePer !== undefined) out.push({ key: "rates", result: eventRates(km, spec.ratePer, unit) });
  if (!spec.group) return out;
  out.push({ key: "logrank", result: logRankTest(data, { ...common, group: spec.group }) });
  const column = columnOf(data, spec.group);
  if (splitRows(data, column).groups.length === 2) {
    // The log-rank test gives no effect size, so add the hazard ratio when it can be estimated.
    const hr = coxRegression(data, { time: spec.time, event: spec.event, predictors: [spec.group] });
    if (hr.status === "ok") out.push({ key: "hr", result: withChoices(hr, "added because the log-rank test gives no effect size") });
  }
  return out;
}

/** One line of an event-rate table. In `details.groups` of "rates", everyone last when there are groups. */
export interface RateGroup { label: string; n: number; events: number; time: number }

/** Events per person-time, with the exact Poisson interval (Garwood 1936), from the follow-up the Kaplan-Meier analysis used. */
function eventRates(km: StatResult, per: number, unit: string): StatResult {
  const label = "Event rate";
  if (km.status !== "ok") return refuse("incidence_rate", label, km.n, km.refusal ?? "The survival analysis could not be done.");
  if (!(per > 0) || !Number.isFinite(per)) return refuse("incidence_rate", label, km.n, "The amount of person-time for the event rate must be a number above zero.");
  const groups = (km.details.groups as { label: string; n: number; events: number; curve: KaplanMeierCurve }[]).map((g): RateGroup => ({
    label: g.label, n: g.n, events: g.events,
    time: g.curve.time.reduce((s, t, i) => s + t * (g.curve.nEvent[i] + g.curve.nCensor[i]), 0),
  }));
  const add = (k: "n" | "events" | "time"): number => groups.reduce((s, g) => s + g[k], 0);
  const lines = groups.length > 1 ? [...groups, { label: "All patients", n: add("n"), events: add("events"), time: add("time") }] : groups;
  if (lines.some((g) => !(g.time > 0))) return refuse("incidence_rate", label, km.n, "At least one group has no follow-up time, so it has no event rate.");
  return finish({
    method: "incidence_rate", label, n: km.n,
    estimates: lines.map((g) => ({
      name: "rate", label: g.label, value: (per * g.events) / g.time,
      ci: interval((per * (g.events ? qchisq(0.025, 2 * g.events) / 2 : 0)) / g.time, (per * qchisq(0.975, 2 * g.events + 2)) / 2 / g.time, 0.95),
    })),
    details: { per, timeUnit: unit, groups: lines },
    choices: [`events divided by the total follow-up time, for each ${per}${unit ? ` person-${unit}` : " units of person-time"}`, "exact Poisson 95% confidence interval"],
    assumptions: [{ name: "Steady rate", passed: null, detail: "One rate describes the whole of follow-up only if events come at a steady pace. The Kaplan-Meier curve shows whether they do." }],
  });
}

export function runRoc(spec: SpecOf<"roc">, raw: Dataset): KeyedResult[] {
  const added = addRocModels(spec, raw);
  const data = scoresAsNumbers(added.data);
  const markers = unique(spec.markers);
  const out: KeyedResult[] = markers.map((marker) => ({ key: marker, result: rocAnalysis(data, { outcome: spec.outcome, marker, cutoff: spec.cutoff }) }));
  for (const [key, { model, warnings }] of added.models) {
    // A cut-off fixed on a marker's own scale means nothing for a predicted risk.
    const r = rocAnalysis(data, { outcome: spec.outcome, marker: key, direction: "higher", cutoff: "youden" });
    out.push({
      key, result: {
        ...withChoices(r, "marker: the risk predicted by a logistic regression model", "tested on the patients the model was fitted to (apparent performance), without cross-validation"),
        details: { ...r.details, model },
        warnings: [...r.warnings, ...warnings, `${model.label} was tested on the same patients it was fitted to, so its AUC is likely to be lower in new patients.`],
      },
    });
  }
  out.push(...added.refused);
  const all = [...markers, ...added.models.keys()];
  if (spec.compare && all.length > 1) out.push({ key: "compare", result: compareRoc(data, { outcome: spec.outcome, markers: all, directions: Object.fromEntries([...added.models.keys()].map((k) => [k, "higher"])) }) });
  return out;
}

export function runDiagnostic(spec: SpecOf<"diagnostic">, data: Dataset): KeyedResult[] {
  const tests = unique(spec.tests);
  const out: KeyedResult[] = tests.map((test) => ({ key: test, result: diagnosticAccuracy(data, { reference: spec.reference, test, ci: spec.ci }) }));
  for (let i = 0; i < tests.length && tests.length <= 4; i++)
    for (let j = i + 1; j < tests.length; j++)
      out.push({ key: `compare_${tests[i]}_${tests[j]}`, result: compareTests(data, { reference: spec.reference, tests: [tests[i], tests[j]] }) });
  return out;
}
