/** Makes the first plan, and keeps going when no planner can be reached. */
import { profileDataset, type IngestResult } from "@/lib/results-chapter/ingest";
import { autoPlan } from "@/lib/results-chapter/plan/autoplan";
import { toContext } from "@/lib/results-chapter/plan/context";
import { reviewPlan } from "@/lib/results-chapter/plan/schema";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "./adapters";
import { ANALYSES, exchangeColumns, roleValue } from "./plan-words";
import type { PlanSource, Study } from "./study";

export interface MadePlan {
  plan: AnalysisPlan;
  source: PlanSource;
  warnings: string[];
}

export function basicPlan(study: Study, dataset: Dataset, reason?: string, hint = ""): MadePlan {
  const context = toContext(dataset);
  const plan = { ...autoPlan(context, `${study.question} ${hint}`.trim(), study.design || undefined), question: study.question };
  return {
    plan,
    source: "auto",
    warnings: [
      `${reason ? `${reason} ` : ""}Check the groups, the outcome and each analysis before you use it.`,
      ...reviewPlan(plan, context).flatMap((i) => (i.severity === "warning" ? [i.message] : [])),
    ],
  };
}

export async function choosePlan(study: Study, cleaned: IngestResult, callPlanner: ResultsChapterAdapters["callPlanner"], signal: AbortSignal): Promise<MadePlan> {
  const { dataset } = cleaned;
  if (!callPlanner) return basicPlan(study, dataset);
  const answers = (study.plan?.questions ?? []).flatMap((q) => (study.answers[q.id] === undefined ? [] : [{ question: q.question, answer: study.answers[q.id] }]));
  try {
    const made = await callPlanner(
      {
        question: study.question,
        ...(study.design ? { design: study.design } : {}),
        ...(study.methods.trim() ? { methods: study.methods } : {}),
        ...(answers.length > 0 ? { answers } : {}),
        profile: profileDataset(dataset),
      },
      signal,
    );
    if (made.source !== "auto") return made;
    return basicPlan(study, dataset, `Your question could not be turned into a plan this time, so this one was made from the column names${study.methods.trim() ? " and does not follow your protocol’s methods" : ""}.`);
  } catch {
    return basicPlan(study, dataset, signal.aborted ? undefined : "The planner could not be reached just now, so this plan was made from the column names.");
  }
}

/** The basic plan asks which column is the group and which the outcome; an answer changes it at once. */
export function answerBasicPlan(study: Study, plan: AnalysisPlan, dataset: Dataset, questionId: string, answer: string): AnalysisPlan {
  const question = plan.questions.find((q) => q.id === questionId);
  if (!question) return plan;
  const columnCalled = (label: string) => dataset.columns.find((c) => c.label === label)?.id;
  const before = columnCalled(study.answers[questionId] ?? question.assumed);
  const after = columnCalled(answer);
  if (before === after) return plan;
  if (before && after) return exchangeColumns(plan, before, after);
  if (after) return { ...basicPlan(study, dataset, undefined, answer).plan, questions: plan.questions };
  if (!before) return plan;
  // "There are no groups": drop what cannot stand without that column.
  const analyses = plan.analyses.flatMap((spec) => {
    let next = spec;
    for (const role of ANALYSES[spec.type].roles) {
      if (role.many || !roleValue(spec, role.key).includes(before)) continue;
      if (!role.optional) return [];
      const { [role.key as "group"]: _gone, ...rest } = next as typeof next & { group?: string };
      next = rest as typeof next;
    }
    return [next];
  });
  return { ...plan, analyses };
}
