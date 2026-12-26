/** Chooses and draws the figures for each finished analysis. */
import type { ResultFigure, StatResult } from "../types";
import { rocModel } from "../run/rocModels";
import { backwardOf, columnOf, eventLabel, groupHeading, isYesNo, labelWithUnit, levelsOf, mainFirst, numbersOf, okResult, predictorsOf, selectionOf, TOO_CERTAIN, trendKey, type Finished, type SpecOf } from "../run/context";
import { coded, correlationPairs, isTwoWay, pairKey } from "../run/measures";
import { splitRows, summaryDetails } from "../run/summaries";
import { linearRegression } from "../stats/regression";
import { barChart, blandAltman, boxPlot, forestPlot, histogram, kaplanMeier, lineOverTime, rocCurve, scatter, type ForestRow } from "./figures";
import { ciName, formatNumber, inSentence, listText, pText, rangeText } from "./format";
import { digitsFor } from "./groupTables";
import { COEFFICIENT } from "./measureTables";
import { trendP } from "./trend";
import { cutText, digitsForEffect, effectName, effectOf, regressionDetails, rocDetails, rowFor } from "./modelTables";
import { accuracyDetails, survivalGroups, timeUnitOf } from "./survivalTables";

const MAX_FIGURES = 3;
export const testAndP = (r: StatResult | undefined): string => (r?.p === undefined ? "" : `${r.label}, ${pText(r.p)}`);
const sentence = (r: StatResult | undefined): string => (r?.p === undefined ? "" : ` ${r.label}: ${pText(r.p)}.`);

export function describeFigures({ spec, data, results }: Finished<SpecOf<"describe">>): ResultFigure[] {
  return spec.variables.flatMap((id) => {
    const d = summaryDetails(okResult(results, id));
    const s = d?.kind === "numeric" ? d.overall.summary : null;
    if (!s || !s.sd || s.n < 10) return [];
    const column = columnOf(data, id);
    return [histogram(
      { id: `${spec.id}_${id}_figure`, title: `Distribution of ${inSentence(column.label)}`, legend: `Bars show the number of patients (n = ${s.n}). The curve is the normal distribution with the same mean and SD.` },
      { values: numbersOf(data.rows, id), xLabel: labelWithUnit(column), mean: s.mean, sd: s.sd },
    )];
  }).slice(0, MAX_FIGURES);
}

export function compareFigures({ spec, data, results, primary }: Finished<SpecOf<"compare_groups">>): ResultFigure[] {
  const group = columnOf(data, spec.group);
  const { groups } = splitRows(data, group);
  const tested = spec.variables.filter((id) => okResult(results, id));
  return mainFirst(tested, primary).flatMap((id): ResultFigure[] => {
    const column = columnOf(data, id);
    const test = okResult(results, id);
    const trend = okResult(results, trendKey(id));
    // The overall test alone would hide a rise that only the trend shows.
    const note = [testAndP(test), ...(trend?.p === undefined ? [] : [trendP(trend.p)])].join("; ");
    const said = `${sentence(test)}${sentence(trend)}`;
    const d = summaryDetails(okResult(results, `${id}_summary`));
    if (!d) return [];
    const meta = { id: `${spec.id}_${id}_figure`, title: `${column.label} by ${inSentence(group.label)}` };
    if (d.kind === "numeric") {
      const boxes = groups.flatMap((g, i) => {
        const s = d.groups[i]?.summary;
        return s ? [{ name: g.label, values: numbersOf(g.rows, id), q1: s.q1, median: s.median, q3: s.q3 }] : [];
      });
      return boxes.length < 2 ? [] : [boxPlot(
        { ...meta, legend: `Each point is one patient. Boxes show the median and the middle half of the values; whiskers reach the furthest value within 1.5 box lengths.${said}` },
        { groups: boxes, xLabel: group.label, yLabel: labelWithUnit(column), note },
      )];
    }
    const levels = levelsOf(data, column).filter((l) => d.overall.counts.some((c) => c.value === l.value && c.count > 0));
    const bar = (g: (typeof d.groups)[number], value: string | number) => {
      const c = g.counts.find((x) => x.value === value);
      return c && c.percent !== null ? { value: c.percent, low: (c.ci?.low ?? 0) * 100, high: (c.ci?.high ?? 0) * 100 } : null;
    };
    const legend = `Error bars are 95% confidence intervals (Wilson).${said}`;
    if (isYesNo(levelsOf(data, column))) {
      const event = levelsOf(data, column)[1];
      return [barChart({ ...meta, legend: `Percentage of patients in each group. ${legend}` }, {
        categories: d.groups.map((g) => g.label), series: [{ name: eventLabel(column, event), values: d.groups.map((g) => bar(g, event.value)) }],
        xLabel: group.label, yLabel: `${eventLabel(column, event)} (%)`, percent: true, note,
      })];
    }
    if (levels.length > 8 || d.groups.length > 5) return [];
    return [barChart({ ...meta, legend: `Percentage of each group in each category. ${legend}` }, {
      categories: levels.map((l) => l.label), series: d.groups.map((g) => ({ name: groupHeading(group, g.label), values: levels.map((l) => bar(g, l.value)) })),
      xLabel: column.label, yLabel: "Patients (%)", percent: true, note,
    })];
  }).slice(0, MAX_FIGURES);
}

export function regressionFigures({ spec, data, results }: Finished<SpecOf<"regression">>): ResultFigure[] {
  const chosenModel = okResult(results, "multi");
  const multi = chosenModel ?? okResult(results, "full");
  const any = multi ?? results.find((r) => r.result.status === "ok")?.result;
  if (!any) return [];
  const effect = effectName(any, spec.family);
  // Coefficients of predictors in different units do not share an axis.
  if (!effect.ratio) return [];
  const rows: ForestRow[] = [];
  let count = 0;
  const back = chosenModel && okResult(results, "full") ? backwardOf(results) : undefined;
  const chosen = back?.final ?? selectionOf(results)?.entered.map((e) => e.id);
  const shown = predictorsOf(spec).filter((id) => !multi || !chosen || chosen.includes(id));
  for (const id of shown) {
    const model = multi ?? okResult(results, `uni_${id}`);
    if (!model) continue;
    const column = columnOf(data, id);
    const term = regressionDetails(model).terms.find((t) => t.id === id);
    const line = (label: string, indent: boolean, level?: string | number): ForestRow => {
      const e = effectOf(rowFor(model, id, level));
      if (!e) return { label, indent, text: "Not estimable" };
      count++;
      const digits = digitsForEffect(e);
      return { label, indent, estimate: { value: e.value, low: e.ci.low, high: e.ci.high }, text: `${formatNumber(e.value, "decimal", digits)} (${rangeText(e.ci.low, e.ci.high, digits)})`, p: formatNumber(e.p, "p") };
    };
    const others = term?.levels?.filter((l) => l.value !== term.reference?.value) ?? [];
    if (!term?.reference) rows.push(line(labelWithUnit(column), false));
    else if (others.length === 1) rows.push(line(`${column.label}: ${others[0].label} vs ${term.reference.label}`, false, others[0].value));
    else {
      rows.push({ label: `${column.label} (vs ${term.reference.label})` });
      for (const l of others) rows.push(line(l.label, true, l.value));
    }
  }
  if (count < 2) return [];
  const adjusted = multi !== undefined && shown.length > 1;
  const what = `${effect.long}s for ${inSentence(columnOf(data, spec.outcome).label)}`;
  return [forestPlot(
    { id: `${spec.id}_figure`, title: `${adjusted ? "Adjusted" : "Unadjusted"} ${what}`, legend: `Squares are ${effect.long}s and lines their 95% confidence intervals, on a logarithmic scale.${back ? "" : " A line that crosses 1 is not statistically significant."}${multi ? ` ${back ? "Model after backward selection" : "Multivariable model"} of ${multi.n} patients.${chosenModel && backwardOf(results) ? ` ${TOO_CERTAIN}` : ""}` : ""}` },
    { rows, xLabel: `${adjusted ? "Adjusted " : ""}${effect.long} (log scale)`, estimateHeader: `${effect.short} (95% CI)` },
  )];
}

export function survivalFigures({ spec, data, results }: Finished<SpecOf<"survival">>): ResultFigure[] {
  const km = okResult(results, "km");
  if (!km) return [];
  const test = okResult(results, "logrank");
  const unit = timeUnitOf(km);
  const time = columnOf(data, spec.time);
  const group = spec.group ? columnOf(data, spec.group) : null;
  const groups = survivalGroups(km);
  if (groups.length > 6) return [];
  const series = groups.map((g) => {
    const c = g.curve;
    const at = [...c.time];
    return {
      name: g.level?.label ?? "All patients",
      points: at.map((t, i) => ({ time: t, survival: c.survival[i], ...(c.low[i] !== null && c.high[i] !== null ? { low: Number(c.low[i]), high: Number(c.high[i]) } : {}) })),
      censorTimes: at.flatMap((t, i) => (c.nCensor[i] > 0 ? [t] : [])),
      atRisk: (t: number) => { const i = at.findIndex((x) => x >= t - 1e-9); return i < 0 ? 0 : c.nRisk[i]; },
      maxTime: g.maxTime,
    };
  });
  return [kaplanMeier(
    {
      id: `${spec.id}_figure`, title: `Kaplan-Meier curves${group ? ` by ${inSentence(group.label)}` : ""}`,
      legend: `Small vertical marks are patients whose follow-up ended without the event (censored). Numbers below the plot are the patients still at risk.${sentence(test)}`,
    },
    { series, legendTitle: group && groupHeading(group, series[0].name) !== series[0].name ? group.label : undefined, xLabel: unit ? `${time.label} (${unit})` : labelWithUnit(time), yLabel: "Proportion free of the event", note: testAndP(test) },
  )];
}

export function rocFigures({ spec, data, results }: Finished<SpecOf<"roc">>): ResultFigure[] {
  const shown = [...new Set(spec.markers)].flatMap((id) => { const r = okResult(results, id); return r ? [{ id, r }] : []; })
    .slice(0, 5).sort((a, b) => (b.r.estimates[0]?.value ?? 0) - (a.r.estimates[0]?.value ?? 0));
  if (!shown.length) return [];
  const series = shown.map(({ id, r }) => {
    const d = rocDetails(r);
    const auc = r.estimates[0];
    const points = d.curve.map((c) => ({ fpr: 1 - c.specificity, tpr: c.sensitivity })).sort((a, b) => a.fpr - b.fpr || a.tpr - b.tpr);
    return {
      name: columnOf(data, id).label, points,
      summary: `AUC ${formatNumber(auc.value, "decimal", 3)}${auc.ci ? ` (${ciName(auc.ci)} ${rangeText(auc.ci.low, auc.ci.high, 3)})` : ""}`,
      ...(d.cutoff ? { cutoff: { fpr: 1 - (d.cutoff.specificity?.value ?? 0), tpr: d.cutoff.sensitivity?.value ?? 0, label: cutText(d, d.cutoff) } } : {}),
    };
  });
  return [rocCurve({
    id: `${spec.id}_figure`,
    title: `ROC curve${shown.length > 1 ? "s" : ""} of ${listText(shown.map((s) => inSentence(columnOf(data, s.id).label)))} for ${inSentence(columnOf(data, spec.outcome).label)}`,
    legend: `The dashed diagonal is a marker no better than chance. AUC, area under the curve; CI, confidence interval.${series.some((s) => s.cutoff) ? " The marked point on each curve is the cut-off." : ""}${shown.some((s) => rocModel(s.r)) ? " Curves of models are for the patients the model was fitted to." : ""}`,
  }, { series })];
}

export function diagnosticFigures({ spec, data, results }: Finished<SpecOf<"diagnostic">>): ResultFigure[] {
  const names = ["sensitivity", "specificity", "ppv", "npv"];
  const shown = spec.tests.flatMap((t) => { const r = okResult(results, t); return r ? [{ name: columnOf(data, t).label, r }] : []; });
  if (!shown.length || shown.length > 5) return [];
  return [barChart(
    {
      id: `${spec.id}_figure`, title: `Diagnostic accuracy against ${inSentence(columnOf(data, spec.reference).label)}`,
      legend: `Error bars are 95% confidence intervals. Based on ${listText(shown.map((s) => `${accuracyDetails(s.r).n} patients${shown.length > 1 ? ` for ${inSentence(s.name)}` : ""}`))}.`,
    },
    {
      categories: ["Sensitivity", "Specificity", "Positive predictive value", "Negative predictive value"],
      series: shown.map((s) => ({
        name: s.name,
        values: names.map((n) => { const e = s.r.estimates.find((x) => x.name === n); return e ? { value: e.value * 100, ...(e.ci ? { low: e.ci.low * 100, high: e.ci.high * 100 } : {}) } : null; }),
      })),
      xLabel: "", yLabel: "Percentage", percent: true,
    },
  )];
}

export function pairedFigures({ spec, data, results }: Finished<SpecOf<"paired">>): ResultFigure[] {
  const ids = [...new Set(spec.measures)];
  const all = ids.map((id) => summaryDetails(okResult(results, `${id}_summary`)));
  const first = all[0];
  if (!first || all.some((d) => d === null) || (spec.group && first.groups.length > 5)) return [];
  const columns = ids.map((id) => columnOf(data, id));
  const main = okResult(results, "between") ?? okResult(results, "change_score") ?? okResult(results, "test");
  // The test shown beside a plot over time compares how much each group changed, not the groups at one time.
  const changes = main !== undefined && main === okResult(results, "change_score");
  const said = changes ? `Change between groups: ${testAndP(main)}` : testAndP(main);
  const verdict = changes ? ` Change compared between the groups:${sentence(main)}` : sentence(main);
  const names = spec.group ? first.groups.map((g) => groupHeading(columnOf(data, spec.group ?? ""), g.label)) : ["All patients"];
  const meta = { id: `${spec.id}_figure`, title: `${listText(columns.map((c, i) => (i ? inSentence(c.label) : c.label)))}${spec.group ? ` by ${inSentence(columnOf(data, spec.group).label)}` : ""}` };
  if (first.kind === "numeric") {
    const median = first.style === "median_iqr";
    const series = names.map((name, i) => ({
      name,
      values: all.map((d) => {
        const s = d?.kind === "numeric" ? (spec.group ? d.groups[i] : d.overall).summary : null;
        if (!s) return null;
        return median ? { value: s.median, low: s.q1, high: s.q3 } : { value: s.mean, ...(s.meanCI ? { low: s.meanCI.low, high: s.meanCI.high } : {}) };
      }),
    }));
    return [lineOverTime({ ...meta, legend: `${median ? "Points are medians and bars the middle half of the values" : "Points are means and bars their 95% confidence intervals"}.${verdict}` },
      { times: columns.map((c) => c.label), series, xLabel: "Occasion", yLabel: `${median ? "Median" : "Mean"}${columns[0].unit ? ` (${columns[0].unit})` : ""}`, note: said })];
  }
  const levels = levelsOf(data, columns[0]);
  if (levels.length !== 2) return [];
  return [barChart({ ...meta, legend: `Percentage of patients on each occasion. Error bars are 95% confidence intervals (Wilson).${verdict}` }, {
    categories: columns.map((c) => c.label),
    series: names.map((name, i) => ({
      name,
      values: all.map((d) => {
        const c = d?.kind === "category" ? (spec.group ? d.groups[i] : d.overall).counts[1] : undefined;
        return c && c.percent !== null ? { value: c.percent, low: (c.ci?.low ?? 0) * 100, high: (c.ci?.high ?? 0) * 100 } : null;
      }),
    })),
    xLabel: "", yLabel: `${isYesNo(levels) ? "Patients" : levels[1].label} (%)`, percent: true, note: said,
  })];
}

export function correlationFigures({ spec, data, results, primary }: Finished<SpecOf<"correlation">>): ResultFigure[] {
  const pairs = correlationPairs(spec).flatMap(([x, y]) => { const r = okResult(results, pairKey(x, y)); return r && ![x, y].some((id) => isTwoWay(data, columnOf(data, id))) ? [{ x, y, r }] : []; });   // points on two lines show nothing
  const main = (p: (typeof pairs)[number]): boolean => p.x === primary || p.y === primary;
  const chosen = [...pairs.filter(main), ...pairs.filter((p) => !main(p))].slice(0, MAX_FIGURES);
  return chosen.map(({ x, y, r }) => {
    const [cx, cy] = [columnOf(data, x), columnOf(data, y)];
    const [vx, vy] = [coded(data, cx, data.rows), coded(data, cy, data.rows)];
    const points = vx.flatMap((a, i) => { const b = vy[i]; return a !== null && b !== null ? [{ x: a, y: b }] : []; });
    const e = r.estimates[0];
    const fit = r.method === "pearson" ? linearRegression(data, { outcome: y, predictors: [x] }) : null;
    const [b0, b1] = fit?.status === "ok" ? regressionDetails(fit).coefficients : [];
    return scatter(
      { id: `${spec.id}_${x}__${y}_figure`, title: `${cy.label} against ${inSentence(cx.label)}`, legend: `Each point is one patient (n = ${r.n}).${b1 ? " The line is the least-squares fit." : ""} ${r.label}: ${COEFFICIENT[r.method].symbol} = ${formatNumber(e.value, "decimal")}, ${pText(r.p ?? 1)}.` },
      { points, xLabel: labelWithUnit(cx), yLabel: labelWithUnit(cy), note: `${COEFFICIENT[r.method].symbol} = ${formatNumber(e.value, "decimal")}, ${pText(r.p ?? 1)}`, ...(b0 && b1 ? { fit: { intercept: b0.estimate, slope: b1.estimate } } : {}) },
    );
  });
}

export function agreementFigures({ spec, data, results }: Finished<SpecOf<"agreement">>): ResultFigure[] {
  const r = okResult(results, "bland_altman");
  if (!r) return [];
  const [a, b] = [...new Set(spec.raters)].map((id) => columnOf(data, id));
  const [bias, lower, upper] = r.estimates;
  const digits = digitsFor(data, a, Number(r.details.sdDifference));
  const unit = a.unit ? ` (${a.unit})` : "";
  return [blandAltman(
    { id: `${spec.id}_figure`, title: `Bland-Altman plot of ${inSentence(a.label)} and ${inSentence(b.label)}`, legend: `Each point is one patient (n = ${r.n}). The solid line is the mean difference and the dashed lines the limits of agreement (mean ± 1.96 SD); shading shows their 95% confidence intervals.` },
    {
      points: r.details.points as { mean: number; difference: number }[],
      bias: bias.value, lower: lower.value, upper: upper.value, biasCi: bias.ci, lowerCi: lower.ci, upperCi: upper.ci,
      xLabel: `Mean of the two${unit}`, yLabel: `${a.label} − ${b.label}${unit}`, format: (v) => formatNumber(v, "decimal", digits),
    },
  )];
}

export function buildFigures(f: Finished): ResultFigure[] {
  switch (f.spec.type) {
    case "describe": return describeFigures(f as Finished<SpecOf<"describe">>);
    case "compare_groups": return compareFigures(f as Finished<SpecOf<"compare_groups">>);
    case "paired": return pairedFigures(f as Finished<SpecOf<"paired">>);
    case "correlation": return correlationFigures(f as Finished<SpecOf<"correlation">>);
    case "regression": return regressionFigures(f as Finished<SpecOf<"regression">>);
    case "survival": return survivalFigures(f as Finished<SpecOf<"survival">>);
    case "roc": return rocFigures(f as Finished<SpecOf<"roc">>);
    case "diagnostic": return diagnosticFigures(f as Finished<SpecOf<"diagnostic">>);
    case "agreement": return agreementFigures(f as Finished<SpecOf<"agreement">>);
  }
}
