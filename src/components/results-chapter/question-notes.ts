/** What an answer means for these patients, counted here: the planner's questions cannot say it. */
import { prepare } from "@/lib/results-chapter/run/prepare";
import { ADJUST } from "@/lib/results-chapter/plan/together";
import { numbersIn, ROC_CUTS } from "@/lib/results-chapter/plan/cutoffs";
import { splitChoices } from "@/lib/results-chapter/plan/questions";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import { plural } from "./ui";

export function questionNote(question: AnalysisPlan["questions"][number], answer: string, plan: AnalysisPlan, dataset: Dataset): string | undefined {
  if (question.id.startsWith(ADJUST)) return adjusted(answer, plan, dataset);
  if (question.id === ROC_CUTS) return `${sizes(question.question, plan, dataset)}These cut-offs separate these same patients best, so the groups will look further apart than they are. The chapter says so.`;
  return undefined;
}

function adjusted(answer: string, plan: AnalysisPlan, dataset: Dataset): string {
  const chosen = splitChoices(answer);
  if (chosen.length === 0) return "With nothing marked, the chapter gives the comparison as it is, without adjustment.";
  const whole = prepare(dataset, plan).dataset;
  const ids = whole.columns.filter((c) => chosen.includes(c.label)).map((c) => c.id);
  const complete = whole.rows.filter((row) => ids.every((id) => (row[id] ?? null) !== null)).length;
  return `${plural(complete, "patient")} of ${dataset.rows.length} ${complete === 1 ? "has" : "have"} a value for ${chosen.length === 1 ? "it" : "all of them"}, and only they can be in the adjusted analysis.`;
}

/** "Anaemia: Hb < 9.4, 41 patients; Hb ≥ 9.4, 51 patients." for each group cut at a number the question names. */
function sizes(question: string, plan: AnalysisPlan, dataset: Dataset): string {
  const named = numbersIn(question);
  const cut = plan.derivations.filter((d) => [...(d.expression.match(/(?<=[<>]=?\s*)\d+(?:\.\d+)?/g) ?? [])].some((n) => named.has(Number(n))));
  if (cut.length === 0) return "";
  const { columns, rows } = prepare(dataset, plan).dataset;
  return cut.slice(0, 4).flatMap((d) => {
    const levels = columns.find((c) => c.id === d.id)?.levels ?? [];
    return levels.length === 0 ? [] : [`${d.label}: ${levels.map((l) => `${l.label}, ${plural(rows.filter((r) => String(r[d.id]) === String(l.value)).length, "patient")}`).join("; ")}. `];
  }).join("");
}
