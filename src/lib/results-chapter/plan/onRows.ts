/**
 * The last checks on a plan, made where the patient rows are. The planner sees
 * only counts, so what needs the rows is settled in the browser as soon as a
 * plan arrives, and again after each revision.
 */
import type { AnalysisPlan, Dataset } from "../types";
import { fillCutoffs } from "./cutoffs";
import { withFullNames } from "./names";
import { MAX_QUESTIONS, type GivenAnswer } from "./questions";
import { takeReadyMade } from "./readyMade";
import { settleReferences } from "./references";

/** `text` is the question with the Methods. */
export function settleOnRows(plan: AnalysisPlan, dataset: Dataset, study: { text: string; answers?: readonly GivenAnswer[] }): AnalysisPlan {
  const { answers = [] } = study;
  const said = [study.text, ...answers.map((a) => a.answer)].join("\n");
  const ready = takeReadyMade(withFullNames(plan, dataset), dataset, answers);
  const cut = fillCutoffs(ready, dataset, said, answers);
  return settleReferences({ ...cut, questions: cut.questions.slice(0, MAX_QUESTIONS) }, dataset, [study.text, ...answers.map((a) => `${a.question} ${a.answer}`)].join("\n"));
}
