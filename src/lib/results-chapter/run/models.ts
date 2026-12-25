/** Runs regression, survival, ROC and diagnostic analyses on the engine. */
import { compareTests, diagnosticAccuracy } from "../stats/diagnostic";
import { linearRegression, logisticRegression, poissonRegression, riskRatioRegression } from "../stats/regression";
import { compareRoc, rocAnalysis } from "../stats/roc";
import { coxRegression, kaplanMeier, logRankTest } from "../stats/survival";
import type { Dataset, StatResult } from "../types";
import { columnOf, isCategorical, isScore, numbersOf, scoresAsNumbers, type KeyedResult, type SpecOf } from "./context";
import { splitRows } from "./summaries";

const withChoices = (r: StatResult, ...choices: string[]): StatResult => ({ ...r, choices: [...choices, ...r.choices] });
export const unique = (ids: readonly string[]): string[] => [...new Set(ids)];

export function runRegression(spec: SpecOf<"regression">, raw: Dataset): KeyedResult[] {
  const data = scoresAsNumbers(raw);
  const predictors = unique(spec.predictors);
  const outcome = columnOf(raw, spec.outcome);
  const reference = spec.reference
    ? Object.fromEntries(Object.entries(spec.reference).filter(([id]) => predictors.includes(id) && isCategorical(columnOf(data, id))))
    : undefined;
  const yesNo = outcome.kind === "binary" || outcome.levels?.length === 2;
  const fit = (terms: string[]): StatResult => {
    switch (spec.family) {
      case "linear": return linearRegression(data, { outcome: spec.outcome, predictors: terms, reference });
      case "logistic": return logisticRegression(data, { outcome: spec.outcome, predictors: terms, reference });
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
  const uni = spec.univariable ?? (!single && spec.multivariable !== false);
  const multi = single ? !uni : spec.multivariable ?? true;
  const scores = predictors.filter((id) => isScore(columnOf(raw, id))).map((id) => columnOf(raw, id).label);
  const note = scores.length ? [`entered as a number, not as separate categories: ${scores.join(", ")}`] : [];
  const out: KeyedResult[] = [];
  if (uni) for (const p of predictors) out.push({ key: `uni_${p}`, result: withChoices(fit([p]), "one predictor at a time, each using every patient with that predictor and the outcome recorded") });
  if (multi || !uni) out.push({ key: "multi", result: withChoices(fit(predictors), ...note) });
  return out;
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

export function runRoc(spec: SpecOf<"roc">, raw: Dataset): KeyedResult[] {
  const data = scoresAsNumbers(raw);
  const markers = unique(spec.markers);
  const out: KeyedResult[] = markers.map((marker) => ({ key: marker, result: rocAnalysis(data, { outcome: spec.outcome, marker, cutoff: spec.cutoff }) }));
  if (spec.compare && markers.length > 1) out.push({ key: "compare", result: compareRoc(data, { outcome: spec.outcome, markers }) });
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
