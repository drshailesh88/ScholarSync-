/** R for regression, survival, ROC and diagnostic accuracy. */
import type { Dataset, Level, StatResult } from "../types";
import { backwardOf, columnOf, isCategorical, isScore, levelsOf, predictorsOf, selectionOf, type Finished, type Selection, type SpecOf } from "../run/context";
import { regressionDetails, rocDetails } from "../write/modelTables";
import { rocModel } from "../run/rocModels";
import { accuracyDetails, personTime, ratesOf, survivalGroups, timeUnitOf } from "../write/survivalTables";
import { frameName, note, rLabel, rName, rNumeric, rString, rVector, ref, report } from "./rcode";

const names = (ids: readonly string[]): string => `c(${ids.map(rString).join(", ")})`;

/** The level the engine counts as the event: the second, or the only one present. */
export function eventLevel(data: Dataset, id: string, r?: StatResult): Level {
  const told = r?.details.event as Level | undefined;
  if (told && typeof told === "object" && "value" in told) return told;
  const levels = levelsOf(data, columnOf(data, id));
  if (levels.length <= 1) return levels[0];
  if (levels.length === 2) return levels[1];
  return levels.filter((l) => data.rows.some((row) => String(row[id]) === String(l.value)))[1] ?? levels[1];
}
const isEvent = (data: Dataset, frame: string, id: string, level: Level): string => {
  const column = columnOf(data, id);
  return isCategorical(column) ? `as.numeric(${ref(frame, id)} == ${rLabel(data, column, level.value)})` : `as.numeric(${ref(frame, id)} == ${level.value})`;
};

export function regressionCode({ spec, data, results }: Finished<SpecOf<"regression">>): string[] {
  const frame = frameName(spec);
  const out: string[] = [];
  const back = backwardOf(results);
  const reduced = back !== undefined && back.steps.length > 0;
  for (const { key, result } of results) {
    const id = `${spec.id}.${key}`;
    if (result.status === "refused") {
      out.push(note(`${key === "multi" ? (reduced ? "The model left by backward selection" : "The model with all predictors") : `The model for ${columnOf(data, key.slice(4)).label}`} was not run: ${result.refusal ?? ""}`));
      continue;
    }
    const selection = key === "full" ? selectionOf(results) : (result.details.selection as Selection | undefined);
    const whole = key === "multi" || key === "full";
    const chosen = reduced && key === "multi";
    const predictors = chosen ? back.final : reduced && whole ? back.start : selection ? selection.entered.map((e) => e.id) : key === "multi" || key === "hr" ? predictorsOf(spec) : [key.slice(4)];
    const outcome = columnOf(data, spec.outcome);
    const d = regressionDetails(result);
    const lines = [
      note(chosen ? "The model left by backward selection, on the same patients as the full model." : whole ? `${selection ? `Predictors whose univariable P value above was below ${selection.below}${selection.entered.some((e) => e.kept) ? ", and those the plan always keeps," : ""}` : "All predictors"} in one model. Only patients with every value recorded are used.` : `One predictor: ${columnOf(data, predictors[0]).label}`),
      `used <- droplevels(na.omit(${frame}[, ${names([spec.outcome, ...(spec.time ? [spec.time] : []), ...(chosen ? back.start : predictors)])}]))`,
    ];
    d.terms.forEach((t) => {
      if (t.reference) lines.push(`${ref("used", t.id)} <- relevel(factor(${ref("used", t.id)}, ordered = FALSE), ref = ${rLabel(data, columnOf(data, t.id), t.reference.value)})`);
      else if (isCategorical(columnOf(data, t.id)) && !isScore(columnOf(data, t.id))) lines.push(`${ref("used", t.id)} <- ${rNumeric(data, "used", columnOf(data, t.id))}`);
    });
    const right = predictors.map(rName).join(" + ");
    const event = result.method === "linear_regression" || result.method === "poisson_regression" ? null : eventLevel(data, spec.outcome, result);
    if (event) lines.push(`used$.event <- ${isEvent(data, "used", spec.outcome, event)}   # 1 = ${event.label}`);
    else lines.push(`used$.outcome <- ${rNumeric(data, "used", outcome)}`);
    const repeats = Array.isArray(result.details.aliased) && result.details.aliased.length > 0;
    switch (result.method) {
      case "linear_regression": lines.push(`fit <- lm(.outcome ~ ${right}, data = used)`); break;
      case "logistic_regression": lines.push(`fit <- glm(.event ~ ${right}, data = used, family = binomial, epsilon = 1e-12)`); break;
      case "firth_logistic": lines.push(`design <- model.matrix(~ ${right}, data = used)`); break;
      case "poisson_regression": lines.push(`fit <- glm(.outcome ~ ${right}, data = used, family = poisson, epsilon = 1e-12)`); break;
      case "robust_poisson": lines.push(`fit <- glm(.event ~ ${right}, data = used, family = poisson, epsilon = 1e-12)`); break;
      case "cox": lines.push(`fit <- coxph(Surv(${rName(spec.time ?? "")}, .event) ~ ${right}, data = used, ties = "efron", eps = 1e-12)`); break;
    }
    if (result.method === "firth_logistic") lines.push(note("Firth's penalised likelihood, worked out step by step. The logistf package gives the same answers."), `report_firth(${rString(id)}, design, used$.event)`);
    else lines.push(`report_model${repeats && result.method !== "robust_poisson" ? "_repeats" : ""}(${rString(id)}, fit${result.method === "robust_poisson" ? ", robust = TRUE" : ""})`);
    if (back && result.details.backward) lines.push(
      note(`Backward selection: ${back.by === "aic" ? "removes the variable whose removal lowers the AIC most, until none does" : `removes the variable with the largest P value while it is above ${back.removeAbove}`}`),
      `report_backward(${rString(`${id}.backward`)}, fit${back.kept.length ? `, keep = ${rVector(back.kept.map(rName))}` : ""}${back.by === "p" ? `, limit = ${back.removeAbove}` : ""}${back.test === "wald" ? ", wald = TRUE" : ""})`,
    );
    d.terms.forEach((t, i) => {
      if (t.levels) lines.push(`report_levels(${rString(`${id}.term${i + 1}`)}, factor(${ref("used", t.id)}, levels = c(${t.levels.map((l) => rLabel(data, columnOf(data, t.id), l.value)).join(", ")}))${d.terms.some((x) => x.levels?.some((l) => l.events !== undefined)) ? `, ${event ? "used$.event" : "used$.outcome"}` : ""})`);
    });
    out.push(lines.join("\n"));
  }
  return out;
}

export function survivalCode({ spec, data, results }: Finished<SpecOf<"survival">>): string[] {
  const frame = frameName(spec);
  const km = results.find((r) => r.key === "km")?.result;
  if (!km || km.status !== "ok") return [note(`The survival analysis was not run: ${km?.refusal ?? ""}`)];
  const event = eventLevel(data, spec.event);
  const vars = [spec.time, spec.event, ...(spec.group ? [spec.group] : [])];
  const id = `${spec.id}.km`;
  const out = [
    [
      `used <- droplevels(na.omit(${frame}[, ${names(vars)}]))`,
      `used$.time <- ${ref("used", spec.time)}`,
      `used$.event <- ${isEvent(data, "used", spec.event, event)}   # 1 = ${event.label}, 0 = censored`,
      report(`${id}.n`, "nrow(used)", "Patients"),
    ].join("\n"),
  ];
  let e = 0;
  survivalGroups(km).forEach((g, i) => {
    const rows = g.level && spec.group ? `used[${ref("used", spec.group)} == ${rLabel(data, columnOf(data, spec.group), g.level.value)}, ]` : "used";
    const lines = [
      `one <- ${rows}   # ${g.label}`,
      `curve <- survfit(Surv(.time, .event) ~ 1, data = one, conf.type = "log-log")`,
      report(`${id}.g${i + 1}.n`, "nrow(one)", "Patients"),
      report(`${id}.g${i + 1}.events`, "sum(one$.event)", "Events"),
    ];
    if (g.medianFollowUp.value !== null) lines.push(report(`${id}.g${i + 1}.follow_up`, "quantile(survfit(Surv(.time, 1 - .event) ~ 1, data = one), 0.5)$quantile", "Median follow-up"));
    if (g.median.value !== null) {
      const at = `${id}.e${++e}`;
      lines.push("middle <- quantile(curve, 0.5)", report(at, "middle$quantile", "Median survival"));
      if (km.estimates[e - 1]?.ci) lines.push(report(`${at}.low`, "middle$lower", "Lower 95% limit"), report(`${at}.high`, "middle$upper", "Upper 95% limit"));
    }
    for (const a of g.at) {
      if (a.survival === null) continue;
      const at = `${id}.e${++e}`;
      lines.push(`then <- summary(curve, times = ${a.time}, extend = TRUE)`, report(at, "then$surv", `Survival at ${a.time}`));
      if (km.estimates[e - 1]?.se !== undefined) lines.push(report(`${at}.se`, "then$std.err", "Standard error"));
      if (km.estimates[e - 1]?.ci) lines.push(report(`${at}.low`, "then$lower", "Lower 95% limit"), report(`${at}.high`, "then$upper", "Upper 95% limit"));
    }
    out.push(lines.join("\n"));
  });
  const rates = results.find((r) => r.key === "rates")?.result;
  if (rates?.status === "refused") out.push(note(`Event rates were not calculated. ${rates.refusal ?? ""}`));
  if (rates?.status === "ok") {
    const { per, groups: lines } = ratesOf(rates);
    const own = survivalGroups(km);
    out.push([
      note(`Event rate per ${per} ${personTime(timeUnitOf(km))}, with exact Poisson confidence intervals`),
      report(`${spec.id}.rates.n`, "nrow(used)", "Patients"),
      ...lines.map((g, i) => {
        const level = i < own.length ? own[i].level : null;
        const rows = level && spec.group ? `used[${ref("used", spec.group)} == ${rLabel(data, columnOf(data, spec.group), level.value)}, ]` : "used";
        return `report_rate(${rString(`${spec.id}.rates`)}, ${i + 1}, ${rows}, ${per}, ${rString(g.label)})`;
      }),
    ].join("\n"));
  }
  const test = results.find((r) => r.key === "logrank")?.result;
  if (test?.status === "ok" && spec.group) {
    const g = rName(spec.group);
    const lid = `${spec.id}.logrank`;
    const pairs = (test.details.pairwise as { a: string; b: string }[]).map((p, i) => {
      const levels = levelsOf(data, columnOf(data, spec.group ?? ""));
      const [a, b] = [p.a, p.b].map((l) => rLabel(data, columnOf(data, spec.group ?? ""), levels.find((x) => x.label === l)?.value ?? l));
      return [`two <- survdiff(Surv(.time, .event) ~ ${g}, data = droplevels(used[used$${g} %in% c(${a}, ${b}), ]))`,
        report(`${lid}.pair${i + 1}.statistic`, "two$chisq", `${p.a} and ${p.b}: chi-square`), report(`${lid}.pair${i + 1}.p`, "pchisq(two$chisq, 1, lower.tail = FALSE)", "P value")].join("\n");
    });
    out.push([
      note("Log-rank test: do the curves differ?"),
      `test <- survdiff(Surv(.time, .event) ~ ${g}, data = used)`,
      report(`${lid}.n`, "nrow(used)", "Patients"),
      report(`${lid}.statistic`, "test$chisq", "Chi-square"),
      report(`${lid}.df`, `sum(test$exp > 0) - 1`, "Degrees of freedom"),
      report(`${lid}.p`, `pchisq(test$chisq, sum(test$exp > 0) - 1, lower.tail = FALSE)`, "P value"),
      ...pairs,
    ].join("\n"));
  }
  const hr = results.find((r) => r.key === "hr")?.result;
  if (hr && spec.group)
    out.push(...regressionCode({ spec: { ...spec, type: "regression", family: "cox", outcome: spec.event, predictors: [spec.group] }, data, results: [{ key: "hr", result: hr }] }).map((s) => s.replace(/^# One predictor:.*$/m, "# Hazard ratio between the two groups")));
  return out;
}

export function rocCode({ spec, data, results }: Finished<SpecOf<"roc">>): string[] {
  const frame = frameName(spec);
  const out: string[] = [];
  // DeLong's covariance in pROC needs curves that point the same way, so a marker that is low in disease has its sign turned.
  const turned = (used: string, marker: string, event: Level, higher: boolean): string =>
    `roc(${isEvent(data, used, spec.outcome, event)}, ${higher ? "" : "-"}${rNumeric(data, used, columnOf(data, marker))}, levels = c(0, 1), direction = "<", quiet = TRUE)`;
  const curve = (used: string, marker: string, event: Level, higher: boolean): string =>
    `roc(${isEvent(data, used, spec.outcome, event)}, ${rNumeric(data, used, columnOf(data, marker))}, levels = c(0, 1), direction = "${higher ? "<" : ">"}", quiet = TRUE)`;
  const fits = results.flatMap(({ key, result }) => { const m = rocModel(result); return m && result.status === "ok" ? [{ key, m, event: eventLevel(data, spec.outcome, result) }] : []; });
  for (const { key, m, event } of fits) {
    const scores = m.predictors.filter((id) => isCategorical(columnOf(data, id)) && isScore(columnOf(data, id)));
    out.push([
      note(`${m.label}: the risk of the outcome predicted by a logistic regression model, for patients with every value recorded`),
      `rows <- complete.cases(${frame}[, ${names([spec.outcome, ...m.predictors])}])`,
      `used <- droplevels(${frame}[rows, ])`,
      ...scores.map((id) => `${ref("used", id)} <- ${rNumeric(data, "used", columnOf(data, id))}`),
      `used$.event <- ${isEvent(data, "used", spec.outcome, event)}   # 1 = ${event.label}`,
      ...m.predictors.filter((id) => { const c = columnOf(data, id); return isCategorical(c) && !isScore(c); }).map((id) => `${ref("used", id)} <- factor(${ref("used", id)}, ordered = FALSE)`),
      `fit <- glm(.event ~ ${m.predictors.map(rName).join(" + ")}, data = used, family = binomial, epsilon = 1e-12)`,
      `${ref(frame, key)} <- NA_real_`,
      `${ref(frame, key)}[rows] <- round(fitted(fit), 12)`,
    ].join("\n"));
  }
  for (const { key, result } of results) {
    const id = `${spec.id}.${key}`;
    if (result.status === "refused") { out.push(note(`${columnOf(data, key).label}: not run. ${result.refusal ?? ""}`)); continue; }
    if (key === "compare") {
      const markers = result.details.markers as { id: string; label: string; direction: string }[];
      const pairs = result.details.pairs as { a: string; b: string }[];
      const event = eventLevel(data, spec.outcome, results.find((r) => r.result.method === "roc" && r.result.status === "ok")?.result);
      const lines = [
        note("Compare the curves on patients who have every marker (DeLong's test)"),
        `used <- na.omit(${frame}[, ${names([spec.outcome, ...markers.map((m) => m.id)])}])`,
        ...markers.map((m, i) => `roc${i + 1} <- ${turned("used", m.id, event, m.direction === "higher")}${m.direction === "higher" ? "" : "   # low values mean disease, so the sign is turned"}`),
        report(`${id}.n`, "nrow(used)", "Patients"),
      ];
      markers.forEach((m, i) => {
        const e = result.estimates[i];
        lines.push(report(`${id}.e${i + 1}`, `auc(roc${i + 1})`, `AUC, ${m.label}`));
        if (e.se !== undefined) lines.push(report(`${id}.e${i + 1}.se`, `sqrt(var(roc${i + 1}))`, "Standard error"));
        if (e.ci) lines.push(report(`${id}.e${i + 1}.low`, `ci.auc(roc${i + 1})[1]`, "Lower 95% limit"), report(`${id}.e${i + 1}.high`, `ci.auc(roc${i + 1})[3]`, "Upper 95% limit"));
      });
      pairs.forEach((p, i) => {
        const [a, b] = [p.a, p.b].map((m) => `roc${markers.findIndex((x) => x.id === m) + 1}`);
        const at = `${id}.e${markers.length + i + 1}`;
        lines.push(
          `gap <- as.numeric(auc(${a}) - auc(${b}))`,
          `se <- sqrt(var(${a}) + var(${b}) - 2 * cov(${a}, ${b}))`,
          report(at, "gap", "Difference in AUC"), report(`${at}.se`, "se", "Standard error"),
          report(`${at}.low`, "gap - qnorm(0.975) * se", "Lower 95% limit"), report(`${at}.high`, "gap + qnorm(0.975) * se", "Upper 95% limit"),
          report(`${at}.p`, `roc.test(${a}, ${b}, method = "delong", paired = TRUE)$p.value`, "P value (DeLong)"),
        );
      });
      if (markers.length === 2) lines.push(report(`${id}.statistic`, "gap / se", "z"), report(`${id}.p`, "2 * pnorm(-abs(gap / se))", "P value"));
      else
        lines.push(
          note("One overall test that all the AUCs are equal"),
          `curves <- list(${markers.map((_, i) => `roc${i + 1}`).join(", ")})`,
          "areas <- sapply(curves, function(r) as.numeric(auc(r)))",
          "S <- outer(seq_along(curves), seq_along(curves), Vectorize(function(i, j) if (i == j) var(curves[[i]]) else cov(curves[[i]], curves[[j]])))",
          "L <- cbind(1, -diag(length(curves) - 1))",
          "chi <- as.numeric(t(L %*% areas) %*% solve(L %*% S %*% t(L)) %*% (L %*% areas))",
          report(`${id}.statistic`, "chi", "Chi-square"), report(`${id}.df`, "length(curves) - 1", "Degrees of freedom"),
          report(`${id}.p`, "pchisq(chi, length(curves) - 1, lower.tail = FALSE)", "P value"),
        );
      out.push(lines.join("\n"));
      continue;
    }
    const d = rocDetails(result);
    const column = columnOf(data, key);
    const auc = result.estimates[0];
    const lines = [
      note(column.label),
      `used <- na.omit(${frame}[, ${names([spec.outcome, key])}])`,
      `curve <- ${curve("used", key, eventLevel(data, spec.outcome, result), d.direction === "higher")}`,
      report(`${id}.n`, "nrow(used)", "Patients"),
      report(`${id}.e1`, "auc(curve)", "Area under the curve"),
    ];
    if (auc.se !== undefined) lines.push("se <- sqrt(var(curve))", report(`${id}.e1.se`, "se", "Standard error (DeLong)"));
    if (auc.ci) lines.push(report(`${id}.e1.low`, "ci.auc(curve)[1]", "Lower 95% limit"), report(`${id}.e1.high`, "ci.auc(curve)[3]", "Upper 95% limit"));
    if (auc.p !== undefined)
      lines.push("z <- (as.numeric(auc(curve)) - 0.5) / se", report(`${id}.statistic`, "z", "z"), report(`${id}.p`, "2 * pnorm(-abs(z))", "P value against 0.5"), report(`${id}.e1.p`, "2 * pnorm(-abs(z))", "P value against 0.5"));
    if (d.cutoff) {
      lines.push(
        typeof spec.cutoff === "number" && !rocModel(result)
          ? `cut <- ${spec.cutoff}`
          : `best <- coords(curve, "all", ret = c("threshold", "sensitivity", "specificity"), transpose = FALSE)
best$youden <- best$sensitivity + best$specificity
best <- best[best$youden >= max(best$youden) - 1e-12, ]
cut <- best$threshold[which.max(best$sensitivity)]   # highest Youden index`,
        `test_positive <- curve$original.predictor ${d.direction === "higher" ? ">=" : "<="} cut`,
        report(`${id}.cutoff`, `${d.direction === "higher" ? "min" : "max"}(curve$original.predictor[test_positive])`, "Cut-off (observed value)"),
        "diseased <- curve$original.response == 1",
      );
      result.estimates.slice(1).forEach((e, i) => {
        const at = `${id}.e${i + 2}`;
        const [x, m] = { sensitivity: ["test_positive & diseased", "diseased"], specificity: ["!test_positive & !diseased", "!diseased"], ppv: ["test_positive & diseased", "test_positive"], npv: ["!test_positive & !diseased", "!test_positive"] }[e.name] ?? ["", ""];
        lines.push(`report_proportion(${rString(at)}, sum(${x}), sum(${m}), ${rString(e.label)})`);
      });
      lines.push(report(`${id}.accuracy`, "mean(test_positive == diseased)", "Accuracy"));
    }
    out.push(lines.join("\n"));
  }
  return out;
}

export function diagnosticCode({ spec, data, results }: Finished<SpecOf<"diagnostic">>): string[] {
  const frame = frameName(spec);
  const exact = spec.ci === "clopper_pearson" ? ", exact = TRUE" : "";
  const out: string[] = [];
  for (const { key, result } of results) {
    const id = `${spec.id}.${key}`;
    if (result.status === "refused") { out.push(note(`${key}: not run. ${result.refusal ?? ""}`)); continue; }
    if (key.startsWith("compare_")) {
      const [one, two] = result.details.tests as [string, string];
      const reference = eventLevel(data, spec.reference);
      const lines = [
        note(`Do ${columnOf(data, one).label} and ${columnOf(data, two).label} differ? McNemar's exact test in the diseased (sensitivity) and the rest (specificity)`),
        `used <- na.omit(${frame}[, ${names([spec.reference, one, two])}])`,
        `diseased <- ${isEvent(data, "used", spec.reference, reference)} == 1`,
        `first  <- ${isEvent(data, "used", one, eventLevel(data, one))} == 1`,
        `second <- ${isEvent(data, "used", two, eventLevel(data, two))} == 1`,
        report(`${id}.n`, "nrow(used)", "Patients"),
        `compare_pairs(${rString(`${id}.e1`)}, first[diseased], second[diseased], "Difference in sensitivity", ci = ${result.estimates[0]?.ci ? "TRUE" : "FALSE"})`,
        `compare_pairs(${rString(`${id}.e2`)}, !first[!diseased], !second[!diseased], "Difference in specificity", ci = ${result.estimates[1]?.ci ? "TRUE" : "FALSE"})`,
      ];
      out.push(lines.join("\n"));
      continue;
    }
    const d = accuracyDetails(result);
    const lines = [
      note(`${columnOf(data, key).label} against ${columnOf(data, spec.reference).label}`),
      `used <- na.omit(${frame}[, ${names([spec.reference, key])}])`,
      `diseased <- ${isEvent(data, "used", spec.reference, d.referencePositive)} == 1`,
      `positive <- ${isEvent(data, "used", key, d.testPositive)} == 1`,
      "tp <- sum(positive & diseased);  fp <- sum(positive & !diseased)",
      "fn <- sum(!positive & diseased); tn <- sum(!positive & !diseased)",
      report(`${id}.n`, "nrow(used)", "Patients"),
    ];
    const parts: Record<string, [string, string]> = { sensitivity: ["tp", "tp + fn"], specificity: ["tn", "tn + fp"], ppv: ["tp", "tp + fp"], npv: ["tn", "tn + fn"], accuracy: ["tp + tn", "tp + fp + fn + tn"] };
    lines.push(note("Ratios: 0.5 is added to every cell when one of them is empty"), "k <- if (min(tp, fp, fn, tn) == 0) 0.5 else 0", "a <- tp + k; b <- fp + k; c <- fn + k; e <- tn + k");
    const ratio: Record<string, [string, string]> = {
      lr_positive: ["(a / (a + c)) / (b / (b + e))", "sqrt(1/a - 1/(a + c) + 1/b - 1/(b + e))"],
      lr_negative: ["(c / (a + c)) / (e / (b + e))", "sqrt(1/c - 1/(a + c) + 1/e - 1/(b + e))"],
      diagnostic_odds_ratio: ["(a * e) / (b * c)", "sqrt(1/a + 1/b + 1/c + 1/e)"],
    };
    result.estimates.forEach((x, i) => {
      const at = `${id}.e${i + 1}`;
      const p = parts[x.name];
      if (p) lines.push(`report_proportion(${rString(at)}, ${p[0]}, ${p[1]}, ${rString(x.label)}${exact})`);
      else if (ratio[x.name]) lines.push(`report_ratio(${rString(at)}, ${ratio[x.name][0]}, ${ratio[x.name][1]}, ${rString(x.label)}, p = FALSE)`);
    });
    out.push(lines.join("\n"));
  }
  return out;
}
export { rVector };
