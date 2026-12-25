/** Makes the first plan, and keeps going when no planner can be reached. */
import { profileDataset, type IngestResult } from "@/lib/results-chapter/ingest";
import { autoPlan } from "@/lib/results-chapter/plan/autoplan";
import { toContext } from "@/lib/results-chapter/plan/context";
import { applyCovariates, type GivenAnswer } from "@/lib/results-chapter/plan/questions";
import { settleReferences } from "@/lib/results-chapter/plan/references";
import { reviewPlan } from "@/lib/results-chapter/plan/schema";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "./adapters";
import { askedOn, inWords, isAboutCodes, renameHeadings, type CodedColumn } from "./codes";
import { ANALYSES, exchangeColumns, roleValue } from "./plan-words";
import type { PlanSource, Study } from "./study";

export interface MadePlan {
  plan: AnalysisPlan;
  source: PlanSource;
  warnings: string[];
}

/** Only here are the rows at hand, so only here can a ratio against a category without events be ruled out. */
const settle = (plan: AnalysisPlan, dataset: Dataset, study: Study, answers: GivenAnswer[] = []): AnalysisPlan =>
  settleReferences(plan, dataset, [study.question, study.methods, ...answers.map((a) => `${a.question} ${a.answer}`)].join("\n"));

export function basicPlan(study: Study, dataset: Dataset, reason?: string, hint = ""): MadePlan {
  const context = toContext(dataset);
  const made = autoPlan(dataset, `${study.question} ${hint}`.trim(), study.design || undefined);
  const plan = { ...settle(made, dataset, study), question: study.question };
  return {
    plan,
    source: "auto",
    warnings: [
      `${reason ? `${reason} ` : ""}Check the groups, the outcome and each analysis before you use it.`,
      ...reviewPlan(plan, context).flatMap((i) => (i.severity === "warning" ? [i.message] : [])),
    ],
  };
}

/** Asks for a plan, or with `answers` for a revision of the one in `study`. */
export async function choosePlan(study: Study, cleaned: IngestResult, callPlanner: ResultsChapterAdapters["callPlanner"], signal: AbortSignal, answers?: GivenAnswer[]): Promise<MadePlan> {
  const { dataset } = cleaned;
  if (!callPlanner) return basicPlan(study, dataset);
  try {
    const made = await callPlanner(
      {
        question: study.question,
        ...(study.design ? { design: study.design } : {}),
        ...(study.methods.trim() ? { methods: study.methods } : {}),
        ...(answers && study.plan ? { answers, draft: study.plan } : {}),
        profile: profileDataset(dataset),
      },
      signal,
    );
    if (made.source !== "auto") return { ...made, plan: settle(made.plan, dataset, study, answers) };
    return basicPlan(study, dataset, `Your question could not be turned into a plan this time, so this one was made from the column names${study.methods.trim() ? " and does not follow your protocol’s methods" : ""}.`);
  } catch {
    return basicPlan(study, dataset, signal.aborted ? undefined : "The planner could not be reached just now, so this plan was made from the column names.");
  }
}

/** The questions of the plan with their answers, for the planner. What a code means counts only once a person has said so. */
export function givenAnswers(study: Study, plan: AnalysisPlan, coded: CodedColumn[]): GivenAnswer[] {
  return plan.questions.flatMap((q) => {
    const columns = askedOn(q, coded);
    if (columns.length > 0) {
      const known = columns.filter((c) => c.confirmed);
      return known.length === 0 ? [] : [{ question: q.question, answer: known.map((c) => (columns.length > 1 ? `"${c.label}": ` : "") + inWords(c.levels)).join(". ") }];
    }
    if (isAboutCodes(q) && study.answers[q.id] === undefined) return [];
    return [{ question: q.question, answer: (study.answers[q.id] ?? q.assumed) || "None of these" }];
  });
}

/** Brings a basic plan in line with new names for the codes. A plan changed by hand keeps its analyses. */
export function renameInBasicPlan(study: Study, plan: AnalysisPlan, before: Dataset, after: Dataset): AnalysisPlan {
  const answered = (dataset: Dataset): AnalysisPlan => {
    let next = basicPlan(study, dataset).plan;
    let so: Study = { ...study, answers: {} };
    for (const [id, answer] of Object.entries(study.answers)) {
      next = answerBasicPlan(so, next, dataset, id, answer);
      so = { ...so, answers: { ...so.answers, [id]: answer } };
    }
    return next;
  };
  const untouched = JSON.stringify(answered(before)) === JSON.stringify(plan);
  return untouched ? answered(after) : settle(renameHeadings(plan, before, after), after, study);
}

const SEPARATE_KINDS = "Separate kinds with no order";

/** Numbers that only name kinds of a thing are compared by counting, not as steps of a scale. */
function compareAsKinds(plan: AnalysisPlan, dataset: Dataset, question: AnalysisPlan["questions"][number], kinds: boolean): AnalysisPlan {
  const about = dataset.columns.filter((c) => question.question.includes(`"${c.label}"`)).map((c) => c.id);
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      if (spec.type !== "compare_groups") return spec;
      const tests = { ...spec.tests };
      for (const id of about.filter((id) => spec.variables.includes(id))) {
        if (kinds && (tests[id] ?? "auto") === "auto") tests[id] = "chi_square";
        else if (!kinds && tests[id] === "chi_square") delete tests[id];
      }
      return Object.keys(tests).length > 0 || spec.tests ? { ...spec, tests } : spec;
    }),
  };
}

/** The basic plan asks which column is the group and which the outcome; an answer changes it at once. */
export function answerBasicPlan(study: Study, plan: AnalysisPlan, dataset: Dataset, questionId: string, answer: string): AnalysisPlan {
  const question = plan.questions.find((q) => q.id === questionId);
  if (!question || isAboutCodes(question)) return plan;
  if (questionId.startsWith("covariates_")) return applyCovariates(plan, dataset, questionId, answer);
  if (questionId.startsWith("order_")) return compareAsKinds(plan, dataset, question, answer === SEPARATE_KINDS);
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
