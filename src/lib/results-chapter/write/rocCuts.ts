/**
 * A cut-off taken from the ROC curve of the same patients is the one that parts
 * them best, so whatever is compared across it looks better than it will in
 * other patients. The chapter says so by each table and in the Methods.
 */
import { columnsOf } from "../run/prepare";
import type { AnalysisPlan, AnalysisSpec, Dataset, AnalysisOutput, ResultTable } from "../types";
import { cutsFromRoc, type RocCut } from "../plan/cutoffs";
import { inSentence, listText } from "./format";

const usedBy = (spec: AnalysisSpec, cuts: readonly RocCut[]): RocCut[] => {
  if (spec.type === "roc" || spec.type === "describe") return [];
  const columns = columnsOf({ ...spec, filter: undefined });
  return cuts.filter((c) => c.derivations.some((id) => columns.includes(id)));
};

/** The cuts that something in this chapter is compared across. */
export function rocCutsUsed(plan: AnalysisPlan, dataset: Dataset, outputs: readonly AnalysisOutput[], text?: string): RocCut[] {
  const cuts = cutsFromRoc(plan, dataset, outputs, text);
  return cuts.filter((c) => outputs.some((o) => usedBy(o.spec, [c]).length > 0 && o.results.some((r) => r.result.status === "ok")));
}

function stronger(spec: AnalysisSpec, many: boolean): string {
  switch (spec.type) {
    case "diagnostic": return many ? "the tests look more accurate than they are" : "the test look more accurate than it is";
    case "regression": case "correlation": return many ? "their links with the outcome look stronger than they are" : "its link with the outcome look stronger than it is";
    case "agreement": return "the agreement look better than it is";
    default: return "differences between these groups look stronger than they are";
  }
}

const note = (spec: AnalysisSpec, cuts: readonly RocCut[]): string =>
  `The cut-off${cuts.length > 1 ? "s" : ""} of ${listText(cuts.map((c) => `${inSentence(c.marker)} (${c.number})`))} came from the ROC curve${cuts.length > 1 ? "s" : ""} of these same patients. This makes ${stronger(spec, cuts.length > 1)}.`;

/** The tables of one analysis, each with the caution under it. */
export function withRocCutNotes({ spec, tables }: AnalysisOutput, cuts: readonly RocCut[]): ResultTable[] {
  const mine = usedBy(spec, cuts);
  return mine.length === 0 ? tables : tables.map((t) => ({ ...t, footnotes: [...t.footnotes, note(spec, mine)] }));
}

/** For the Methods, without the numbers. */
export function rocCutMethod(cuts: readonly RocCut[]): string {
  if (cuts.length === 0) return "";
  const outcomes = [...new Set(cuts.flatMap((c) => c.outcome ?? []))].map((o) => inSentence(o));
  const [s, was, it] = cuts.length > 1 ? ["s", "were", "They were"] : ["", "was", "It was"];
  return `The cut-off${s} of ${listText(cuts.map((c) => inSentence(c.marker)))} ${was} taken from the ROC curve${s} of these same patients${outcomes.length > 0 ? ` against ${listText(outcomes)}` : ""}, at the highest Youden index. ${it} not fixed beforehand, so differences between the groups made in this way look stronger than they are and need to be confirmed in other patients.`;
}
