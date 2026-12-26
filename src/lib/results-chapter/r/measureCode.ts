/** R for repeated measurements, correlation and agreement. */
import type { Column, Dataset, Row, StatResult } from "../types";
import { columnOf, isScore, levelsOf, okResult, resultOf, type Finished, type SpecOf } from "../run/context";
import { alternativesOf } from "../run/alternatives";
import { isNumeric } from "../run/groups";
import { CHANGE, changeData, coded, codeMatch, commonLevels, completeRowsOf, correlationPairs, groupKey, highFirst, pairedKind, pairKey, scored } from "../run/measures";
import { inFirstOrder } from "../run/order";
import { splitRows, summaryDetails } from "../run/summaries";
import { compareCode } from "./groupCode";
import { frameName, note, ref, rLabel, rString, rVector, settled } from "./rcode";

const names = (ids: readonly string[]): string => `c(${ids.map(rString).join(", ")})`;
const asNumber = (at: string, c: Column): string => (isNumeric(c) ? at : `as.integer(${at})`);

/** Every value of these columns, as the engine codes them. */
const numbers = (data: Dataset, columns: Column[], rows: Row[]): number[] => columns.flatMap((c) => coded(data, c, rows)).filter((v): v is number => v !== null);
const yesNo = (v: unknown): string => (v === true ? "TRUE" : "FALSE");
/** How each pair of occasions was ranked: the places its changes were rounded to, and whether its P value is exact. */
function rankSettings(r: StatResult): string {
  if (r.method !== "pairwise_wilcoxon_signed_rank") return "";
  const pairs = r.details.comparisons as { differenceDecimals: number; exact: boolean }[];
  return `, places = c(${pairs.map((p) => p.differenceDecimals).join(", ")}), exact = c(${pairs.map((p) => yesNo(p.exact)).join(", ")})`;
}

export function pairedCode({ spec, data, results }: Finished<SpecOf<"paired">>): string[] {
  const frame = frameName(spec);
  const ids = [...new Set(spec.measures)];
  const kind = pairedKind(data, ids);
  const columns = ids.map((id) => columnOf(data, id));
  const group = spec.group ? columnOf(data, spec.group) : null;
  const mixed = [resultOf(results, "between"), resultOf(results, "test")].find((r) => r?.method === "linear_mixed_model");
  const out: string[] = [];
  const setup = [];
  if (group) setup.push(`all_rows <- ${frame}[!is.na(${ref(frame, group.id)}), ]`);
  else setup.push(`all_rows <- ${frame}`);
  if (mixed) setup.push("used <- all_rows   # the mixed model keeps patients with some measurements missing");
  else setup.push(note("Only patients with every measurement"), `used <- all_rows[complete.cases(all_rows[, ${names(ids)}]), ]`);
  setup.push(group ? `group <- droplevels(${isScore(group) ? `factor(${ref("used", group.id)})` : ref("used", group.id)})   # ${group.label}` : 'group <- factor(rep("All", nrow(used)))');
  if (codeMatch(data, ids)) {
    // Columns matched by code: every list of categories in the order of the first.
    const alike = inFirstOrder(data, ids);
    for (const c of columns) {
      const [own, first] = [c, columnOf(alike, c.id)].map((x) => levelsOf(data, x).map((l) => l.label));
      if (own.some((l, i) => l !== first[i])) setup.push(`${ref("used", c.id)} <- factor(${ref("used", c.id)}, levels = ${rVector(first)})`);
    }
  }
  out.push(setup.join("\n"));
  out.push(columns.map((c) => {
    const d = summaryDetails(okResult(results, `${c.id}_summary`));
    return `${note(c.label)}\n${d?.kind === "category" ? "report_counts" : "report_summary"}(${rString(`${spec.id}.${c.id}_summary`)}, ${ref("used", c.id)}, group)`;
  }).join("\n"));

  const one = (key: string, r: StatResult, rows: string, title: string): void => {
    const id = rString(`${spec.id}.${key}`);
    const m = columns.map((c) => asNumber(`one$${c.id}`, c));
    const lines = [note(title), `one <- ${rows}`];
    const matrix = `cbind(${m.map((x) => (kind === "yes_no" ? `${x} - 1` : x)).join(", ")})`;
    switch (r.method) {
      case "paired_t": lines.push(`report_paired_t(${id}, ${m[1]}, ${m[0]})`); break;
      case "wilcoxon_signed_rank": lines.push(`report_signed_rank(${id}, ${m[1]}, ${m[0]}, places = ${Number(r.details.differenceDecimals)}, exact = ${yesNo(r.details.exact)})`); break;
      case "mcnemar": case "mcnemar_exact": lines.push(`report_mcnemar(${id}, table(one$${ids[0]}, one$${ids[1]}), exact = ${r.method === "mcnemar_exact" ? "TRUE" : "FALSE"})`); break;
      case "cochran_q": lines.push(`report_cochran(${id}, ${matrix})`); break;
      case "friedman": lines.push(`report_friedman(${id}, ${settled(matrix, numbers(data, columns, completeRowsOf(data, ids, data.rows)))})`); break;
      case "rm_anova": lines.push(`report_rm_anova(${id}, ${matrix})`); break;
      case "pairwise_paired_t": case "pairwise_wilcoxon_signed_rank": case "pairwise_mcnemar_exact":
        lines.push(`report_occasions(${id}, ${matrix}, ${rString(r.method.replace("pairwise_", ""))}${rankSettings(r)})`); break;
    }
    for (const a of alternativesOf(r)) {
      const test = a.method === "paired_t" ? `t.test(${m[1]} - ${m[0]})` : `suppressWarnings(wilcox.test(round(${m[1]} - ${m[0]}, ${a.places ?? 10}), exact = ${yesNo(a.exact)}, correct = TRUE))`;
      lines.push(note("The answer depends on the test, so here is the P value of the other usual test"), `report(${rString(`${spec.id}.${key}.alt.${a.method}.p`)}, ${test}$p.value, ${rString(`P value: ${a.label}`)})`);
    }
    out.push(lines.join("\n"));
  };
  if (mixed) {
    out.push(mixedCode(spec, columns, results.some((r) => r.key === "between") ? "between" : "test", mixed, group));
    return out;
  }
  for (const { key, result } of results) {
    if (key.endsWith("_summary") || key.startsWith(CHANGE)) continue;
    const at = /^g(\d+)_(test|posthoc)$/.exec(key);
    const where = at && group ? `${summaryDetails(okResult(results, `${ids[0]}_summary`))?.groups[Number(at[1]) - 1]?.label ?? ""}: ` : "";
    if (result.status === "refused") { out.push(note(`${where}not tested. ${result.refusal ?? ""}`)); continue; }
    if (key === "between") {
      out.push([note("Did the groups change differently over time? Look at the group x time line."), `report_rm_anova(${rString(`${spec.id}.between`)}, cbind(${columns.map((c) => ref("used", c.id)).join(", ")}), group)`].join("\n"));
      continue;
    }
    one(key, result, at ? `used[group == levels(group)[${at[1]}], ]` : "used", `${where}${result.label}`);
  }
  if (group && resultOf(results, CHANGE)) {
    const rows = completeRowsOf(data, ids, data.rows).filter((r) => r[group.id] !== null && r[group.id] !== undefined);
    const changed: Dataset = changeData(data, ids, rows);
    out.push([note("Compare the change between the groups"), `used$${CHANGE} <- round(${ref("used", ids[ids.length - 1])} - ${ref("used", ids[0])}, 10)`].join("\n"));
    out.push(...compareCode({ spec: { id: spec.id, title: spec.title, type: "compare_groups", group: group.id, variables: [CHANGE] }, data: changed, results: results.filter((r) => r.key.startsWith(CHANGE)) }, "used"));
  }
  return out;
}

function mixedCode(spec: SpecOf<"paired">, columns: Column[], key: string, r: StatResult, group: Column | null): string {
  if (r.status === "refused") return note(`Mixed model not run. ${r.refusal ?? ""}`);
  const id = `${spec.id}.${key}`;
  return [
    note("Linear mixed model: one row per measurement, and a random intercept for each patient"),
    `long <- data.frame(patient = factor(rep(seq_len(nrow(used)), ${columns.length})),`,
    `  time = factor(rep(1:${columns.length}, each = nrow(used)), labels = ${rVector(columns.map((c) => c.label))}),`,
    `  ${group ? `group = rep(group, ${columns.length}),\n  ` : ""}value = c(${columns.map((c) => ref("used", c.id)).join(", ")}))`,
    `fit <- lmer(value ~ ${group ? "group * time" : "time"} + (1 | patient), data = long, REML = TRUE,`,
    "  control = lmerControl(optimizer = \"bobyqa\", optCtrl = list(rhoend = 1e-10)))",
    `report_mixed(${rString(id)}, fit, ${rString(group ? "group:time" : "time")})`,
  ].join("\n");
}

export function correlationCode({ spec, data, results }: Finished<SpecOf<"correlation">>): string[] {
  const frame = frameName(spec);
  const by = spec.by ? columnOf(data, spec.by) : null;
  const groups = by ? splitRows(data, by).groups : [];
  return correlationPairs(spec).map(([x, y]) => {
    const [cx, cy] = [columnOf(data, x), columnOf(data, y)];
    const r = resultOf(results, pairKey(x, y));
    const title = note(`${cx.label} and ${cy.label}`);
    if (r?.status !== "ok") return `${title}\n${note(`Not calculated. ${r?.refusal ?? ""}`)}`;
    const both = completeRowsOf(data, [x, y], data.rows);
    const at = (from: string, c: Column, rows: Row[]): string => { const v = `${highFirst(data, c) ? "3 - " : ""}${asNumber(ref(from, c.id), c)}`; return r.method === "pearson" ? v : settled(v, scored(data, c, rows).filter((x): x is number => x !== null)); };
    const parts = groups.map((g, i) => {
      const part = resultOf(results, groupKey(pairKey(x, y), i));
      if (!by || part?.status !== "ok") return note(`${g.label}: not calculated. ${part?.refusal ?? ""}`);
      const rows = completeRowsOf(data, [x, y], g.rows);
      return [
        `part <- ${frame}[which(${ref(frame, by.id)} == ${rLabel(data, by, g.level?.value ?? g.label)}), ]   # ${g.label}`,
        `report_correlation(${rString(`${spec.id}.${groupKey(pairKey(x, y), i)}`)}, ${at("part", cx, rows)}, ${at("part", cy, rows)}, ${rString(part.method)})`,
      ].join("\n");
    });
    return `${title}\nreport_correlation(${rString(`${spec.id}.${pairKey(x, y)}`)}, ${at(frame, cx, both)}, ${at(frame, cy, both)}, ${rString(r.method)})${parts.length ? `\n${parts.join("\n")}` : ""}`;
  });
}

export function agreementCode({ spec, data, results }: Finished<SpecOf<"agreement">>): string[] {
  const frame = frameName(spec);
  const ids = [...new Set(spec.raters)];
  const columns = ids.map((id) => columnOf(data, id));
  const matrix = `cbind(${columns.map((c) => {
    const levels = levelsOf(data, c);
    return isNumeric(c) ? ref(frame, c.id) : levels.every((l) => typeof l.value === "number") ? `${rVector(levels.map((l) => l.value))}[as.integer(${ref(frame, c.id)})]` : `as.integer(${ref(frame, c.id)})`;
  }).join(", ")})`;
  return results.map(({ key, result: r }): string => {
    const id = rString(`${spec.id}.${key}`);
    if (r.status === "refused") return note(`Not calculated. ${r.refusal ?? ""}`);
    if (key === "kappa") {
      const common = commonLevels(data, ids);
      const code = [note(r.label), `categories <- tolower(${rVector(common.map((l) => l.label))})`];
      ids.forEach((x, i) => {
        const c = columnOf(data, x);
        // Give every rater the same list of categories, matched by name.
        code.push(`rater${i + 1} <- match(tolower(${isScore(c) ? `${rVector(levelsOf(data, c).map((l) => l.label))}[match(${ref(frame, x)}, ${rVector(levelsOf(data, c).map((l) => l.value))})]` : `as.character(${ref(frame, x)})`}), categories)`);
      });
      code.push(ids.length === 2
        ? `report_kappa(${id}, table(factor(rater1, seq_along(categories)), factor(rater2, seq_along(categories))), weighted = ${r.method === "weighted_kappa" ? "TRUE" : "FALSE"})`
        : `report_fleiss(${id}, cbind(${ids.map((_, i) => `rater${i + 1}`).join(", ")}))`);
      return code.join("\n");
    }
    if (key === "icc") return `${note("Intraclass correlation, from the mean squares of a two-way analysis of variance")}\nreport_icc(${id}, ${matrix})`;
    if (key === "cronbach") return `${note("Cronbach's alpha")}\nreport_alpha(${id}, ${matrix})`;
    const [a, b] = key === "bland_altman" ? ids : key.slice("bland_altman_".length).split("__");
    return `${note(`Bland-Altman: ${columnOf(data, a).label} minus ${columnOf(data, b).label}`)}\nreport_bland_altman(${id}, ${ref(frame, a)}, ${ref(frame, b)})`;
  });
}
export { rLabel };
