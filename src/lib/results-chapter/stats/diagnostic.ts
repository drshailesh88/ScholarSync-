/** Diagnostic accuracy of yes/no tests against a reference standard, and McNemar between two tests. */
import type { Dataset, Estimate, Interval, StatResult } from "../types";
import {
  binaryCoding,
  binaryValues,
  checkLevel,
  completeCases,
  getColumn,
  guard,
  interval,
  missingDetails,
  missingNotes,
  percent,
  Refusal,
} from "./design";
import { pchisq, qnorm } from "./distributions";
import { proportionCi, type ProportionCi } from "./roc";

export interface TwoByTwo {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface RatioEstimate {
  value: number;
  /** Standard error of the logarithm. */
  se: number;
  ci: Interval;
  /** True when 0.5 was added to every cell because one was empty. */
  corrected: boolean;
}

export interface DiagnosticAccuracy {
  table: TwoByTwo;
  n: number;
  sensitivity: ProportionCi | null;
  specificity: ProportionCi | null;
  ppv: ProportionCi | null;
  npv: ProportionCi | null;
  accuracy: ProportionCi | null;
  prevalence: ProportionCi | null;
  apparentPrevalence: ProportionCi | null;
  youden: number;
  lrPositive: RatioEstimate;
  lrNegative: RatioEstimate;
  oddsRatio: RatioEstimate;
}

function logRatio(value: number, variance: number, corrected: boolean, level: number): RatioEstimate {
  const se = Math.sqrt(variance);
  const z = qnorm((1 - level) / 2, false);
  return { value, se, ci: interval(value * Math.exp(-z * se), value * Math.exp(z * se), level), corrected };
}

export function accuracyFromTable(t: TwoByTwo, ci: "wilson" | "clopper_pearson" = "wilson", level = 0.95): DiagnosticAccuracy {
  const n = t.tp + t.fp + t.fn + t.tn;
  const zero = t.tp === 0 || t.fp === 0 || t.fn === 0 || t.tn === 0;
  const add = zero ? 0.5 : 0;
  const a = t.tp + add;
  const b = t.fp + add;
  const c = t.fn + add;
  const d = t.tn + add;
  const p = (x: number, m: number) => proportionCi(x, m, ci, level);
  return {
    table: t,
    n,
    sensitivity: p(t.tp, t.tp + t.fn),
    specificity: p(t.tn, t.tn + t.fp),
    ppv: p(t.tp, t.tp + t.fp),
    npv: p(t.tn, t.tn + t.fn),
    accuracy: p(t.tp + t.tn, n),
    prevalence: p(t.tp + t.fn, n),
    apparentPrevalence: p(t.tp + t.fp, n),
    youden: t.tp / (t.tp + t.fn) + t.tn / (t.tn + t.fp) - 1,
    lrPositive: logRatio(a / (a + c) / (b / (b + d)), 1 / a - 1 / (a + c) + 1 / b - 1 / (b + d), zero, level),
    lrNegative: logRatio(c / (a + c) / (d / (b + d)), 1 / c - 1 / (a + c) + 1 / d - 1 / (b + d), zero, level),
    oddsRatio: logRatio((a * d) / (b * c), 1 / a + 1 / b + 1 / c + 1 / d, zero, level),
  };
}

export interface McNemarParts {
  /** First yes, second no; and the reverse. */
  b: number;
  c: number;
  chiSquare: number;
  p: number;
  chiSquareCorrected: number;
  pCorrected: number;
  pExact: number;
}

/** Null when the two tests never disagree. */
export function mcnemar(b: number, c: number): McNemarParts | null {
  const m = b + c;
  if (m === 0) return null;
  const chi = (b - c) ** 2 / m;
  const corrected = b === c ? 0 : (Math.abs(b - c) - 1) ** 2 / m;
  // Two-sided exact binomial with p = 1/2 (symmetric, so twice the smaller tail).
  const k = Math.min(b, c);
  let term = 1;
  let tail = 0;
  const logs = -m * Math.LN2;
  // Sum from k downwards relative to C(m, k) to keep it exact for large m.
  for (let i = k; i >= 0; i--) {
    tail += term;
    term *= i / (m - i + 1);
  }
  let logChoose = 0;
  for (let i = 1; i <= k; i++) logChoose += Math.log((m - k + i) / i);
  const pExact = b === c ? 1 : Math.min(1, 2 * tail * Math.exp(logChoose + logs));
  return {
    b,
    c,
    chiSquare: chi,
    p: pchisq(chi, 1, false),
    chiSquareCorrected: corrected,
    pCorrected: pchisq(corrected, 1, false),
    pExact,
  };
}

export interface DiagnosticOptions {
  /** Reference standard, yes/no. */
  reference: string;
  test: string;
  referencePositive?: string | number;
  testPositive?: string | number;
  ci?: "wilson" | "clopper_pearson";
  level?: number;
}

const CI_NAME = { wilson: "Wilson score", clopper_pearson: "Clopper-Pearson (exact)" } as const;

export function diagnosticAccuracy(dataset: Dataset, options: DiagnosticOptions): StatResult {
  const label = "Diagnostic accuracy";
  return guard("diagnostic_accuracy", label, () => {
    const level = checkLevel(options.level);
    const ci = options.ci ?? "wilson";
    const ref = getColumn(dataset, options.reference);
    const test = getColumn(dataset, options.test);
    const refCode = binaryCoding(dataset, options.reference, options.referencePositive);
    const testCode = binaryCoding(dataset, options.test, options.testPositive);
    const cc = completeCases(dataset, [options.reference, options.test]);
    const y = binaryValues(dataset, options.reference, cc.rowIndex, refCode);
    const t = binaryValues(dataset, options.test, cc.rowIndex, testCode);
    const n = y.length;
    const count = (a: number, b: number) => y.reduce((s, v, i) => s + (v === a && t[i] === b ? 1 : 0), 0);
    const table: TwoByTwo = { tp: count(1, 1), fp: count(0, 1), fn: count(1, 0), tn: count(0, 0) };
    if (table.tp + table.fn === 0 || table.fp + table.tn === 0)
      throw new Refusal(
        `Among the ${n} patients with complete data, ${table.tp + table.fn === 0 ? "none" : "all"} had "${refCode.event.label}" on the reference standard, so sensitivity and specificity cannot both be worked out.`,
        n,
        { table },
      );
    const r = accuracyFromTable(table, ci, level);
    const notes = missingNotes(dataset, cc);
    const warnings = [...notes.warnings];
    const estimates: Estimate[] = [];
    const push = (name: string, text: string, v: ProportionCi | null) => {
      if (v) estimates.push({ name, label: text, value: v.value, ci: interval(v.low, v.high, level) });
      else warnings.push(`${text} cannot be calculated because no patient had that test result.`);
    };
    push("sensitivity", "Sensitivity", r.sensitivity);
    push("specificity", "Specificity", r.specificity);
    push("ppv", "Positive predictive value", r.ppv);
    push("npv", "Negative predictive value", r.npv);
    push("accuracy", "Accuracy", r.accuracy);
    estimates.push(
      { name: "lr_positive", label: "Positive likelihood ratio", value: r.lrPositive.value, se: r.lrPositive.se, ci: r.lrPositive.ci },
      { name: "lr_negative", label: "Negative likelihood ratio", value: r.lrNegative.value, se: r.lrNegative.se, ci: r.lrNegative.ci },
      { name: "diagnostic_odds_ratio", label: "Diagnostic odds ratio", value: r.oddsRatio.value, se: r.oddsRatio.se, ci: r.oddsRatio.ci },
    );
    if (r.oddsRatio.corrected)
      warnings.push("One cell of the 2 × 2 table is zero, so 0.5 was added to every cell for the likelihood ratios and the diagnostic odds ratio. Those three are rough.");
    const smaller = Math.min(table.tp + table.fn, table.fp + table.tn);
    if (smaller < 10) warnings.push(`Only ${smaller} patients in the smaller reference group: the interval matters more than the percentage.`);
    return {
      method: "diagnostic_accuracy",
      label,
      n,
      estimates,
      details: { ...r, referencePositive: refCode.event, testPositive: testCode.event, missing: missingDetails(dataset, cc) },
      choices: [
        `disease present: ${ref.label} = ${refCode.event.label}`,
        `test positive: ${test.label} = ${testCode.event.label}`,
        `confidence intervals for proportions: ${CI_NAME[ci]}, ${percent(level)}`,
        "likelihood ratios and diagnostic odds ratio: normal approximation on the log scale; standard errors are of the logarithm",
        "predictive values use the proportion with disease in this sample and will differ where disease is rarer or commoner",
        ...notes.choices,
      ],
      assumptions: [],
      warnings,
      status: "ok",
    };
  });
}

export interface CompareTestsOptions {
  reference: string;
  /** Exactly two yes/no tests done on the same patients. */
  tests: [string, string];
  referencePositive?: string | number;
  testPositive?: Record<string, string | number>;
  /** "exact" (default), "asymptotic", or "corrected" (with continuity correction). */
  method?: "exact" | "asymptotic" | "corrected";
  level?: number;
}

/** Compares sensitivity (in diseased) and specificity (in non-diseased) of two tests by McNemar's test. */
export function compareTests(dataset: Dataset, options: CompareTestsOptions): StatResult {
  const label = "McNemar comparison of two diagnostic tests";
  return guard("mcnemar_diagnostic", label, () => {
    const level = checkLevel(options.level);
    const method = options.method ?? "exact";
    const [one, two] = options.tests;
    if (one === two) throw new Refusal("Choose two different tests to compare.");
    const names = [getColumn(dataset, one).label, getColumn(dataset, two).label];
    const refCode = binaryCoding(dataset, options.reference, options.referencePositive);
    const codes = options.tests.map((id) => binaryCoding(dataset, id, options.testPositive?.[id]));
    const cc = completeCases(dataset, [options.reference, one, two]);
    const y = binaryValues(dataset, options.reference, cc.rowIndex, refCode);
    const a = binaryValues(dataset, one, cc.rowIndex, codes[0]);
    const b = binaryValues(dataset, two, cc.rowIndex, codes[1]);
    const n = y.length;
    const notes = missingNotes(dataset, cc);
    const warnings = [...notes.warnings];
    const z = qnorm((1 - level) / 2, false);
    const compare = (disease: 0 | 1, right: 0 | 1) => {
      const idx = Array.from(y.keys()).filter((i) => y[i] === disease);
      const m = idx.length;
      const firstOnly = idx.filter((i) => a[i] === right && b[i] !== right).length;
      const secondOnly = idx.filter((i) => a[i] !== right && b[i] === right).length;
      const test = mcnemar(firstOnly, secondOnly);
      const difference = m > 0 ? (firstOnly - secondOnly) / m : 0;
      const se = m > 0 ? Math.sqrt(firstOnly + secondOnly - (firstOnly - secondOnly) ** 2 / m) / m : 0;
      return {
        n: m,
        first: m > 0 ? idx.filter((i) => a[i] === right).length / m : null,
        second: m > 0 ? idx.filter((i) => b[i] === right).length / m : null,
        firstOnly,
        secondOnly,
        difference,
        se,
        ci: interval(difference - z * se, difference + z * se, level),
        test,
        p: test === null ? 1 : method === "exact" ? test.pExact : method === "corrected" ? test.pCorrected : test.p,
      };
    };
    const sensitivity = compare(1, 1);
    const specificity = compare(0, 0);
    if (sensitivity.n === 0 || specificity.n === 0)
      throw new Refusal("Patients with and without the disease are both needed to compare the tests.", n);
    const estimates: Estimate[] = [
      { name: "sensitivity_difference", label: `Sensitivity, ${names[0]} − ${names[1]}`, value: sensitivity.difference, se: sensitivity.se, ci: sensitivity.se > 0 ? sensitivity.ci : undefined, p: sensitivity.p },
      { name: "specificity_difference", label: `Specificity, ${names[0]} − ${names[1]}`, value: specificity.difference, se: specificity.se, ci: specificity.se > 0 ? specificity.ci : undefined, p: specificity.p },
    ];
    for (const [text, part] of [["sensitivity", sensitivity], ["specificity", specificity]] as const)
      if (part.test === null) warnings.push(`The two tests agreed on every patient that counts towards ${text}, so there is no difference to test (p = 1).`);
    return {
      method: "mcnemar_diagnostic",
      label,
      n,
      estimates,
      details: { sensitivity, specificity, tests: [one, two], missing: missingDetails(dataset, cc) },
      choices: [
        `disease present: ${getColumn(dataset, options.reference).label} = ${refCode.event.label}`,
        `test positive: ${names.map((l, i) => `${l} = ${codes[i].event.label}`).join(", ")}`,
        `McNemar test: ${method === "exact" ? "exact binomial" : method === "corrected" ? "chi-square with continuity correction (R's default)" : "chi-square without continuity correction"}; the other versions are in the details`,
        `interval for the difference: Wald for paired proportions, ${percent(level)}`,
        ...notes.choices,
      ],
      assumptions: [],
      warnings,
      status: "ok",
    };
  });
}
