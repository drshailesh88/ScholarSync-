/** R for describing patients and comparing groups. */
import type { Dataset, StatResult } from "../types";
import { columnOf, isCategorical, isScore, levelsOf, NO_TREND, normKey, numbersOf, okResult, resultOf, trendKey, type Finished, type KeyedResult, type SpecOf } from "../run/context";
import { isBlank } from "../run/prepare";
import { alternativesOf } from "../run/alternatives";
import { leftOutOf } from "../run/groups";
import { summaryDetails } from "../run/summaries";
import { trendOf } from "../run/trend";
import { publishedOf } from "../run/norms";
import { frameName, note, ref, rLabel, rString, rValue, settled } from "./rcode";

const YES_NO = (v: boolean): string => (v ? "TRUE" : "FALSE");

/** One comparison with a published value. */
function normCode({ spec, data, results }: Finished<SpecOf<"describe">>, id: string): string {
  const column = columnOf(data, id);
  const key = normKey(id);
  const r = okResult(results, key);
  const p = publishedOf(r);
  if (!r || !p) return note(`${column.label}: not compared with a published value. ${resultOf(results, key)?.refusal ?? ""}`);
  const at = ref(frameName(spec), id);
  const name = rString(`${spec.id}.${key}`);
  const lines = [note(`${column.label} against the published value ${p.value}${p.source ? ` (${p.source})` : ""}: ${r.label}`)];
  if (p.kind === "category") {
    const level = levelsOf(data, column).find((l) => l.label === p.level);
    lines.push(`report_norm_share(${name}, ${at} == ${isCategorical(column) ? rLabel(data, column, level?.value ?? p.level) : rValue(level?.value ?? p.level)}, ${p.value}, exact = ${YES_NO(r.method === "exact_binomial")})`);
    return lines.join("\n");
  }
  if (r.method === "one_sample_t") lines.push(`report_norm(${name}, ${at}, ${p.value})`);
  else lines.push(`x <- ${at}[!is.na(${at})]`, `report_signed_rank(${name}, x, ${p.value}, places = ${Number(r.details.differenceDecimals)}, exact = ${YES_NO(r.details.exact === true)})`);
  for (const a of alternativesOf(r)) {
    const test = a.method === "one_sample_t" ? `t.test(${at}, mu = ${p.value})` : `suppressWarnings(wilcox.test(round(${at} - ${p.value}, ${a.places ?? 10}), exact = ${YES_NO(a.exact === true)}, correct = TRUE))`;
    lines.push(note("The answer depends on the test, so here is the P value of the other usual test"), `report(${rString(`${spec.id}.${key}.alt.${a.method}.p`)}, ${test}$p.value, ${rString(`P value: ${a.label}`)})`);
  }
  return lines.join("\n");
}

const refusedNote = (label: string, r: StatResult | undefined): string => note(`${label}: not tested. ${r?.refusal ?? ""}`);
const factorOf = (at: string, categorical: boolean): string => (categorical ? at : `factor(${at})`);

export function describeCode({ spec, data, results }: Finished<SpecOf<"describe">>): string[] {
  const frame = frameName(spec);
  return [
    `everyone <- factor(rep("All", nrow(${frame})))`,
    ...[...new Set(spec.variables)].map((id) => {
      const column = columnOf(data, id);
      const d = summaryDetails(okResult(results, id));
      if (!d) return refusedNote(column.label, resultOf(results, id));
      return `${note(column.label)}\n${d.kind === "numeric" ? "report_summary" : "report_counts"}(${rString(`${spec.id}.${id}`)}, ${d.kind === "numeric" ? ref(frame, id) : factorOf(ref(frame, id), isCategorical(column) && !isScore(column))}, everyone)`;
    }),
    ...Object.keys(spec.norms ?? {}).map((id) => normCode({ spec, data, results }, id)),
  ];
}

export function compareCode({ spec, data, results }: Finished<SpecOf<"compare_groups">>, frame = frameName(spec)): string[] {
  const group = columnOf(data, spec.group);
  const out = [
    `used  <- ${frame}[!is.na(${ref(frame, spec.group)}), ]`,
    `group <- droplevels(${isScore(group) ? `factor(${ref("used", spec.group)})` : ref("used", spec.group)})   # ${group.label}`,
  ];
  for (const id of new Set(spec.variables)) {
    const column = columnOf(data, id);
    const at = ref("used", id);
    const key = `${spec.id}.${id}`;
    const lines = [note(column.label)];
    const d = summaryDetails(okResult(results, `${id}_summary`));
    if (d) lines.push(`report_${d.kind === "numeric" ? "summary" : "counts"}(${rString(`${key}_summary`)}, ${at}, group)`);
    const r = okResult(results, id);
    if (!r) { lines.push(refusedNote(column.label, resultOf(results, id))); out.push(lines.join("\n")); continue; }
    const leftOut = leftOutOf(r)?.labels ?? [];
    const groupNames = summaryDetails(resultOf(results, `${id}_summary`))?.groups.map((g) => g.label) ?? [];
    // Positions, not names: the levels of `group` are the groups of the table, in the same order.
    const [one, two] = groupNames.flatMap((l, i) => (leftOut.includes(l) ? [] : [i + 1]));
    if (leftOut.length) lines.push(`${at}[group %in% levels(group)[c(${leftOut.map((l) => groupNames.indexOf(l) + 1).join(", ")})]] <- NA   # too few patients to test`);
    // An ordered category is ranked by its position.
    const x = d?.kind === "numeric" ? at : `as.integer(${at})`;
    const ranked = d?.kind === "numeric" ? settled(x, numbersOf(data.rows.filter((row) => !isBlank(row[spec.group])), id)) : x;
    const why = r.choices[0]?.startsWith("chosen because") ? ` (${r.choices[0]})` : "";
    if (r.method !== "fisher" && !r.method.startsWith("chi")) lines.push(note(`${r.label}${why}`));
    switch (r.method) {
      case "student_t": case "welch_t":
        lines.push(`report_t(${rString(key)}, ${x}[group == levels(group)[${two}]], ${x}[group == levels(group)[${one}]], equal = ${r.method === "student_t" ? "TRUE" : "FALSE"})`); break;
      case "mann_whitney":
        lines.push(`report_rank(${rString(key)}, ${ranked}[group == levels(group)[${two}]], ${ranked}[group == levels(group)[${one}]], exact = ${r.details.exact === true ? "TRUE" : "FALSE"})`); break;
      case "anova": case "welch_anova":
        lines.push(`report_anova(${rString(key)}, ${x}, group, equal = ${r.method === "anova" ? "TRUE" : "FALSE"})`); break;
      case "kruskal": lines.push(`report_kruskal(${rString(key)}, ${ranked}, group)`); break;
      default:
        lines.push(`counts <- table(droplevels(${at}), group)`);
        if (leftOut.length) lines.push("counts <- counts[, colSums(counts) > 0]");
        lines.push(note(`${r.label}${why}`));
        if (r.method === "fisher") lines.push(`report_fisher(${rString(key)}, counts${r.details.exact === false ? ", simulate = TRUE" : ""})`);
        else lines.push(`report_chisq(${rString(key)}, counts, yates = ${r.method === "chi_square_yates" ? "TRUE" : "FALSE"})`);
    }
    const others = alternativesOf(r);
    if (others.length) lines.push(note("The answer depends on the test, so here are the P values of the other usual tests"));
    for (const a of others) {
      if (/^(fisher|chi)/.test(a.method)) {
        if (!lines.some((l) => l.startsWith("counts <-"))) lines.push(`counts <- table(droplevels(${at}), group)`, "counts <- counts[, colSums(counts) > 0]");
        lines.push(`report(${rString(`${key}.alt.${a.method}.p`)}, ${a.method === "fisher" ? "fisher.test(counts, workspace = 2e7)" : "suppressWarnings(chisq.test(counts, correct = FALSE))"}$p.value, ${rString(`P value: ${a.label}`)})`);
      } else lines.push(`other_test(${rString(key)}, ${/^(mann|kruskal)/.test(a.method) ? ranked : x}, group, ${rString(a.method)}${a.method === "mann_whitney" ? `, exact = ${a.exact ? "TRUE" : "FALSE"}` : ""})`);
    }
    if (okResult(results, `${id}_risk`)) lines.push(`report_risk(${rString(`${key}_risk`)}, counts)`);
    const post = okResult(results, `${id}_posthoc`);
    if (post && /^pairwise_/.test(post.method))
      lines.push(note(post.label), `report_category_pairs(${rString(`${key}_posthoc`)}, counts, test = ${rString(post.method.replace("pairwise_", ""))}, adjust = ${rString(String(post.details.adjust))}${post.details.simulated === true ? ", simulate = TRUE" : ""})`);
    else if (post) lines.push(note(post.label), `report_pairs(${rString(`${key}_posthoc`)}, ${post.method === "dunn" ? ranked : x}, group, method = ${rString(post.method)}${post.method === "dunn" ? `, adjust = ${rString(post.choices.some((c) => /Holm/.test(c)) ? "holm" : "bonferroni")}` : ""})`);
    const rising = trendCode(spec, data, results, id, { x, ranked, at });
    if (rising) lines.push(rising);
    out.push(lines.join("\n"));
  }
  const all = resultOf(results, NO_TREND);
  if (all) out.push(note(`No test for trend. ${all.refusal ?? ""}`));
  return out;
}

/** The test for trend of one variable, after its overall test. */
function trendCode(spec: SpecOf<"compare_groups">, data: Dataset, results: readonly KeyedResult[], id: string, r: { x: string; ranked: string; at: string }): string | null {
  const key = trendKey(id);
  const result = resultOf(results, key);
  if (!result) return null;
  const column = columnOf(data, id);
  const t = trendOf(result);
  if (!t) return note(`${column.label}: no test for trend. ${result.refusal ?? ""}`);
  const name = rString(`${spec.id}.${key}`);
  const scores = `c(${t.scores.join(", ")})`;
  const exact = YES_NO(result.details.exact === true);
  const code = (): string => {
    switch (result.method) {
      case "linear_contrast": case "welch_linear_contrast": return `report_trend_means(${name}, ${r.x}, group, scores = ${scores}, equal = ${YES_NO(result.method === "linear_contrast")})`;
      case "jonckheere_terpstra": return `report_trend_ranks(${name}, ${r.ranked}, group, exact = ${exact})`;
      case "linear_by_linear": return `report_trend_order(${name}, as.integer(${r.at}), group, scores = ${scores})`;
      default: {
        const level = levelsOf(data, column).find((l) => l.label === t.about.high);
        // A missing value stays missing: NA == "yes" is NA.
        return `report_trend_share(${name}, ${r.at} == ${rLabel(data, column, level?.value ?? t.about.high ?? "")}, group, scores = ${scores}, exact = ${exact})`;
      }
    }
  };
  return `${note(`Trend from ${t.about.first} to ${t.about.last}: ${result.label}`)}\n${code()}`;
}
