/** Tables for Kaplan-Meier and diagnostic accuracy analyses. */
import type { DiagnosticAccuracy } from "../stats/diagnostic";
import type { RateGroup } from "../run/models";
import type { KaplanMeierCurve, SurvivalAt, SurvivalQuantile } from "../stats/survival";
import type { Dataset, Level, ResultTable, StatResult, TableCell } from "../types";
import { columnOf, levelsOf, okResult, type Finished, type SpecOf } from "../run/context";
import { abbreviations, blank, cell, countCell, estimateCell, head, missingNote, numberCell, pCell, rowLabel, statisticText, table, testName } from "./cells";
import { ciText, effectDigits, formatNumber, limitsText, inSentence, pText } from "./format";

export interface SurvivalGroup {
  level: Level | null;
  label: string;
  n: number;
  events: number;
  censored: number;
  median: SurvivalQuantile;
  medianFollowUp: SurvivalQuantile;
  maxTime: number;
  curve: KaplanMeierCurve;
  at: SurvivalAt[];
}
export const survivalGroups = (r: StatResult): SurvivalGroup[] => r.details.groups as SurvivalGroup[];
export const timeUnitOf = (r: StatResult): string => (typeof r.details.timeUnit === "string" ? r.details.timeUnit : "");
export interface PairwiseLogRank { a: string; b: string; chiSquare: number; p: number; pBonferroni: number }

const quantileCell = (q: SurvivalQuantile): TableCell =>
  q.value === null
    ? blank("Not reached")
    : cell(
        `${formatNumber(q.value, "decimal", 1)} (${q.low === null ? "–" : formatNumber(q.low, "decimal", 1)} to ${q.high === null ? "not reached" : formatNumber(q.high, "decimal", 1)})`,
        [q.value, q.low, q.high],
        { align: "center" },
      );
const probabilityCell = (a: SurvivalAt): TableCell =>
  a.survival === null
    ? blank("–")
    : cell(
        `${formatNumber(a.survival, "proportion")}${a.low !== null && a.high !== null ? ` (${limitsText(a, "proportion")})` : ""}`,
        [a.survival * 100, ...(a.low !== null && a.high !== null ? [a.low * 100, a.high * 100] : [])],
        { align: "center" },
      );

export const ratesOf = (r: StatResult): { per: number; groups: RateGroup[] } => r.details as unknown as { per: number; groups: RateGroup[] };
/** "person-years" from "years"; the clinical phrase when the unit is unknown. */
export const personTime = (unit: string): string => (unit ? `person-${/s$/i.test(unit) ? unit : `${unit}s`}` : "units of person-time");
/** Decimals for a rate, so that small ones keep two figures. */
export const rateDigits = (v: number): number => (v >= 100 ? 0 : v >= 1 || v === 0 ? 1 : v >= 0.1 ? 2 : 3);
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function survivalTables({ spec, data, results }: Finished<SpecOf<"survival">>): ResultTable[] {
  const km = okResult(results, "km");
  if (!km) return [];
  const groups = survivalGroups(km);
  const unit = timeUnitOf(km);
  const test = okResult(results, "logrank");
  const hr = okResult(results, "hr");
  const column = spec.group ? columnOf(data, spec.group) : null;
  const times = groups[0].at.map((a) => a.time);
  const ratio = hr?.estimates[0];
  const out = [
    table(
      `${spec.id}_table`,
      spec.title || `Survival${column ? ` by ${inSentence(column.label)}` : ""}`,
      [[
        head(column?.label ?? "", { align: "left" }), head("Patients"), head("Events, n (%)"), head("Censored"),
        head(`Median${unit ? `, ${unit}` : ""} (95% CI)`),
        ...times.map((t) => head(`Survival at ${t}${unit ? ` ${unit}` : ""}, % (95% CI)`)),
        ...(test ? [head("P value")] : []),
      ]],
      groups.map((g, i) => [
        rowLabel(g.level?.label ?? "All patients"), numberCell(g.n, "count"), countCell(g.events, g.n), numberCell(g.censored, "count"),
        quantileCell(g.median), ...g.at.map(probabilityCell), ...(test ? [i === 0 ? pCell(test.p) : blank()] : []),
      ]),
      [
        abbreviations("CI"),
        "The confidence intervals of the median and of the survival percentages use the log-log method.",
        `Kaplan-Meier estimates. Event: ${columnOf(data, spec.event).label} = ${eventName(data, spec.event, km)}.`,
        groups.some((g) => g.median.value === null) ? "Not reached: more than half the patients were still free of the event when follow-up ended." : null,
        test ? `P value from the ${testName(test.label)}: ${statisticText(test)}.` : null,
        ratio && hr ? `Hazard ratio (${hr.estimates[0].label}) from Cox regression: ${formatNumber(ratio.value, "decimal", effectDigits(ratio.value, ratio.ci))}${ratio.ci ? ` (95% CI ${formatNumber(ratio.ci.low, "decimal", effectDigits(ratio.value, ratio.ci))} to ${formatNumber(ratio.ci.high, "decimal", effectDigits(ratio.value, ratio.ci))})` : ""}, ${pText(ratio.p ?? 1)}.` : null,
        missingNote([spec.time, spec.event, ...(spec.group ? [spec.group] : [])].map((id) => columnOf(data, id))),
      ],
    ),
  ];
  const rates = okResult(results, "rates");
  if (rates) {
    const { per, groups: lines } = ratesOf(rates);
    out.push(
      table(
        `${spec.id}_rates`, `Rate of the event${column ? ` by ${inSentence(column.label)}` : ""}`,
        [[head(column?.label ?? "", { align: "left" }), head("Patients"), head("Events"), head(capital(personTime(unit))), head(`Rate per ${formatNumber(per, "count")} ${personTime(unit)} (95% CI)`)]],
        lines.map((g, i) => {
          const e = rates.estimates[i];
          const d = rateDigits(e.value);
          return [rowLabel(g.label), numberCell(g.n, "count"), numberCell(g.events, "count"), cell(formatNumber(g.time, "decimal", Number.isInteger(g.time) ? 0 : 1), [g.time], { align: "center" }),
            cell(`${formatNumber(e.value, "decimal", d)}${e.ci ? ` (${ciText(e.ci, d)})` : ""}`, [e.value, e.ci?.low, e.ci?.high], { align: "center" })];
        }),
        [abbreviations("CI"), `Rate, events divided by ${personTime(unit)}, which is the follow-up time of all patients added together. Exact Poisson confidence intervals.`],
      ),
    );
  }
  const pairs = (test?.details.pairwise ?? []) as PairwiseLogRank[];
  if (pairs.length > 1)
    out.push(
      table(
        `${spec.id}_pairs`, `Pairwise comparison of survival between groups`,
        [[head("Comparison", { align: "left" }), head("χ²"), head("P value"), head("Bonferroni P value")]],
        pairs.map((p) => [rowLabel(`${p.a} and ${p.b}`), numberCell(p.chiSquare, "decimal"), pCell(p.p), pCell(p.pBonferroni)]),
        [`Log-rank tests with 1 degree of freedom. The last column is corrected for ${pairs.length} comparisons.`],
      ),
    );
  return out;
}
/** The engine states the event in its choices; read the name back for the note. */
export function eventName(data: Dataset, id: string, r: StatResult): string {
  const said = r.choices.map((c) => /^event: .* = (.+?)(;|$)/.exec(c)?.[1]).find((x) => x !== undefined);
  return said ?? levelsOf(data, columnOf(data, id)).at(-1)?.label ?? "yes";
}

// ── Diagnostic accuracy ────────────────────────────────────────────────────
export type AccuracyDetails = DiagnosticAccuracy & { referencePositive: Level; testPositive: Level };
export const accuracyDetails = (r: StatResult): AccuracyDetails => r.details as unknown as AccuracyDetails;

export function diagnosticTables({ spec, data, results }: Finished<SpecOf<"diagnostic">>): ResultTable[] {
  const shown = spec.tests.flatMap((t) => {
    const r = okResult(results, t);
    return r ? [{ column: columnOf(data, t), r, d: accuracyDetails(r) }] : [];
  });
  if (!shown.length) return [];
  const reference = columnOf(data, spec.reference);
  const positive = shown[0].d.referencePositive.label;
  const count = (n: number, of: number): TableCell => cell(`${n} (${formatNumber(of ? (100 * n) / of : null, "percent")})`, [n, of ? (100 * n) / of : NaN], { align: "center" });
  const cross = shown.flatMap(({ column, d }): TableCell[][] => {
    const { tp, fp, fn, tn } = d.table;
    return [
      [rowLabel(column.label), blank(), blank(), blank()],
      [rowLabel(`Positive (${d.testPositive.label})`, 1), count(tp, tp + fn), count(fp, fp + tn), numberCell(tp + fp, "count")],
      [rowLabel("Negative", 1), count(fn, tp + fn), count(tn, fp + tn), numberCell(fn + tn, "count")],
      [rowLabel("Total", 1), numberCell(tp + fn, "count"), numberCell(fp + tn, "count"), numberCell(d.n, "count")],
    ];
  });
  const measures: [string, string][] = [
    ["sensitivity", "Sensitivity, %"], ["specificity", "Specificity, %"], ["ppv", "PPV, %"], ["npv", "NPV, %"], ["accuracy", "Accuracy, %"],
    ["lr_positive", "LR+"], ["lr_negative", "LR−"], ["diagnostic_odds_ratio", "Diagnostic OR"],
  ];
  const refused = results.filter((r) => r.result.status === "refused").map((r) => `${columnOf(data, r.key).label}: ${r.result.refusal ?? "not shown"}`);
  const out = [
    table(
      `${spec.id}_counts`, `${shown.length === 1 ? shown[0].column.label : "Index tests"} against ${inSentence(reference.label)}`,
      [[head("Test result", { align: "left" }), head(`${reference.label}: ${positive}`), head(`${reference.label}: not ${inSentence(positive)}`), head("Total")]],
      cross,
      ["Values are number (% of the column).", missingNote([spec.reference, ...spec.tests].map((id) => columnOf(data, id))), ...refused],
    ),
    table(
      `${spec.id}_table`, spec.title || `Diagnostic accuracy for ${inSentence(reference.label)}`,
      [[head("Measure (95% CI)", { align: "left" }), ...shown.map((s) => head(s.column.label))]],
      measures.map(([name, label]) => [
        rowLabel(label),
        ...shown.map(({ r }) => {
          const e = r.estimates.find((x) => x.name === name);
          if (!e) return blank("–");
          if (!label.endsWith("%")) return estimateCell(e.value, e.ci, 2);
          return cell(
            `${formatNumber(e.value, "proportion")}${e.ci ? ` (${limitsText(e.ci, "proportion")})` : ""}`,
            [e.value * 100, ...(e.ci ? [e.ci.low * 100, e.ci.high * 100] : [])], { align: "center" },
          );
        }),
      ]),
      [
        abbreviations("CI", "PPV", "NPV", "LR+", "LR−", "OR"),
        `Reference standard: ${reference.label} = ${positive}. Confidence intervals for percentages by ${spec.ci === "clopper_pearson" ? "the Clopper-Pearson (exact)" : "Wilson's"} method.`,
        shown.some((s) => s.d.oddsRatio.corrected) ? "Where a cell of the 2 × 2 table was zero, 0.5 was added to every cell for the likelihood ratios and the diagnostic odds ratio." : null,
        "Predictive values depend on how common the condition is in this sample.",
      ],
    ),
  ];
  const compared = results.filter((r) => r.key.startsWith("compare_") && r.result.status === "ok");
  if (compared.length)
    out.push(
      table(
        `${spec.id}_compare`, "Comparison of sensitivity and specificity between tests",
        [[head("Comparison", { align: "left" }), head("Difference, percentage points (95% CI)"), head("P value")]],
        compared.flatMap(({ result }) => result.estimates.map((e) => [
          rowLabel(e.label),
          cell(`${formatNumber(e.value, "proportion")}${e.ci ? ` (${limitsText(e.ci, "proportion")})` : ""}`, [e.value * 100, ...(e.ci ? [e.ci.low * 100, e.ci.high * 100] : [])], { align: "center" }),
          pCell(e.p),
        ])),
        ["Exact McNemar tests on the same patients."],
      ),
    );
  return out;
}
