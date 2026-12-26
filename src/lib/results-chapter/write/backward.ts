/** The words and the table for backward selection, shared by the tables, the text and the Methods. */
import type { ResultTable } from "../types";
import { TOO_CERTAIN, type Backward } from "../run/context";
import { blank, cell, head, numberCell, rowLabel, table } from "./cells";
import { inSentence, listText, pText, wasOrWere } from "./format";

/** "at each step the variable with the largest P value was removed, while …" */
export function backwardRule(b: Pick<Backward, "by" | "removeAbove" | "test">): string {
  return b.by === "aic"
    ? "at each step the variable whose removal lowered the Akaike information criterion (AIC) most was removed, until no removal lowered it"
    : `at each step the variable with the largest P value (${b.test === "wald" ? "Wald test" : "likelihood ratio test"}) was removed, as long as that P value was above ${b.removeAbove}`;
}
const names = (b: Backward, ids: readonly string[]): string[] => ids.map((id) => inSentence(b.labels[id] ?? id));

/** Which variables were never up for removal. */
export function alwaysKept(b: Backward): string {
  if (!b.kept.length) return "";
  const list = listText(names(b, b.kept));
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${b.kept.length > 1 || wasOrWere(b.labels[b.kept[0]] ?? "") === "were" ? "were" : "was"} always kept.`;
}
/** Why the removal ended where it did. */
export function whyStopped(b: Backward): string {
  if (!b.last.length) return b.final.length ? "Removal ended when only the variables that are always kept were left." : "No variable was left.";
  if (b.by === "aic") return b.steps.length ? "Removal ended when taking out any other variable would have raised the AIC." : "Taking out any variable would have raised the AIC.";
  const worst = b.last.reduce((a, t) => ((t.p ?? 0) > (a.p ?? 0) ? t : a));
  return `The largest P value ${b.steps.length ? "then left" : "for removal"} was that of ${inSentence(worst.label)} (${pText(worst.p ?? 1)}).`;
}

/** The sentences for the results: what was removed, in order, and what is left. */
export function backwardText(b: Backward, stepsRef: string | null): string[] {
  const rule = `Backward selection started from ${b.start.length === 1 ? "the one variable" : b.start.length === 2 ? "both variables" : `all ${b.start.length} variables`}: ${backwardRule(b)}.`;
  if (!b.steps.length) return [rule, alwaysKept(b), `No variable was removed. ${whyStopped(b)}`, TOO_CERTAIN].filter(Boolean);
  const removed = b.steps.map((s) => inSentence(s.label));
  return [
    `${rule}${stepsRef ? ` The steps are shown in ${stepsRef}.` : ""}`, alwaysKept(b),
    `${removed.length === 1 ? `Only ${removed[0]} was removed.` : `The variables removed were, in this order, ${listText(removed)}.`} ${b.final.length ? whyStopped(b) : ""}`.trim(),
  ].filter(Boolean);
}

export function stepsTable(id: string, outcome: string, b: Backward): ResultTable {
  const repeated = b.steps.some((s) => s.df === 0);
  return table(
    `${id}_steps`, `Backward selection: variables removed from the model for ${inSentence(outcome)}`,
    [[head("Step"), head("Variable removed", { align: "left" }), head("χ² (df)"), head("P value for removal"), head("AIC of the model left")]],
    [
      [blank("0"), rowLabel("None (full model)"), blank("–"), blank("–"), numberCell(b.aicStart, "decimal", 2)],
      ...b.steps.map((s) => [
        cell(String(s.step), [s.step], { align: "center" }), rowLabel(s.label),
        s.statistic === null ? blank("–") : cell(`${numberCell(s.statistic, "decimal", 2).text} (${s.df})`, [s.statistic, s.df], { align: "center" }),
        s.p === null ? blank("–") : numberCell(s.p, "p"), numberCell(s.aic, "decimal", 2),
      ]),
    ],
    [
      "AIC, Akaike information criterion; df, degrees of freedom.",
      `${b.by === "aic" ? "Likelihood ratio tests. " : ""}${backwardRule(b).replace(/^a/, "A")}. A variable with several categories was removed as a whole.`,
      alwaysKept(b), whyStopped(b),
      `Every step used the same ${b.n} patients.`,
      repeated ? "A dash marks a variable that only repeated what the others say, so nothing changed without it." : null,
    ],
  );
}
