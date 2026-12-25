/** R for describing patients and comparing groups. */
import type { StatResult } from "../types";
import { columnOf, isCategorical, isScore, okResult, resultOf, type Finished, type SpecOf } from "../run/context";
import { summaryDetails } from "../run/summaries";
import { frameName, note, ref, rString } from "./rcode";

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
    // An ordered category is ranked by its position.
    const x = d?.kind === "numeric" ? at : `as.integer(${at})`;
    const why = r.choices[0]?.startsWith("chosen because") ? ` (${r.choices[0]})` : "";
    if (r.method !== "fisher" && !r.method.startsWith("chi")) lines.push(note(`${r.label}${why}`));
    switch (r.method) {
      case "student_t": case "welch_t":
        lines.push(`report_t(${rString(key)}, ${x}[group == levels(group)[1]], ${x}[group == levels(group)[2]], equal = ${r.method === "student_t" ? "TRUE" : "FALSE"})`); break;
      case "mann_whitney":
        lines.push(`report_rank(${rString(key)}, ${x}[group == levels(group)[1]], ${x}[group == levels(group)[2]], exact = ${r.details.exact === true ? "TRUE" : "FALSE"})`); break;
      case "anova": case "welch_anova":
        lines.push(`report_anova(${rString(key)}, ${x}, group, equal = ${r.method === "anova" ? "TRUE" : "FALSE"})`); break;
      case "kruskal": lines.push(`report_kruskal(${rString(key)}, ${x}, group)`); break;
      default:
        lines.push(`counts <- table(droplevels(${at}), group)`);
        lines.push(note(`${r.label}${why}`));
        if (r.method === "fisher") lines.push(`report_fisher(${rString(key)}, counts${r.details.exact === false ? ", simulate = TRUE" : ""})`);
        else lines.push(`report_chisq(${rString(key)}, counts, yates = ${r.method === "chi_square_yates" ? "TRUE" : "FALSE"})`);
    }
    if (okResult(results, `${id}_risk`)) lines.push(`report_risk(${rString(`${key}_risk`)}, counts)`);
    const post = okResult(results, `${id}_posthoc`);
    if (post && /^pairwise_/.test(post.method))
      lines.push(note(post.label), `report_category_pairs(${rString(`${key}_posthoc`)}, counts, test = ${rString(post.method.replace("pairwise_", ""))}, adjust = ${rString(String(post.details.adjust))}${post.details.simulated === true ? ", simulate = TRUE" : ""})`);
    else if (post) lines.push(note(post.label), `report_pairs(${rString(`${key}_posthoc`)}, ${x}, group, method = ${rString(post.method)}${post.method === "dunn" ? `, adjust = ${rString(post.choices.some((c) => /Holm/.test(c)) ? "holm" : "bonferroni")}` : ""})`);
    out.push(lines.join("\n"));
  }
  return out;
}
