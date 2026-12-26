/** Makes the first plan, and keeps going when no planner can be reached. */
import { profileDataset, type IngestResult } from "@/lib/results-chapter/ingest";
import { autoPlan, NOT_ANSWERED, type GivenRoles } from "@/lib/results-chapter/plan/autoplan";
import { toContext } from "@/lib/results-chapter/plan/context";
import { applyCovariates, type GivenAnswer } from "@/lib/results-chapter/plan/questions";
import { settleReferences } from "@/lib/results-chapter/plan/references";
import type { PlannedTables } from "@/lib/results-chapter/plan/plannedTables";
import { reviewPlan } from "@/lib/results-chapter/plan/schema";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import type { ResultsChapterAdapters } from "./adapters";
import { askedOn, inWords, isAboutCodes, renameHeadings, type CodedColumn } from "./codes";
import { isAboutTables, type FollowedTables } from "./planned-tables";
import type { PlanSource, Study } from "./study";

export interface MadePlan {
  plan: AnalysisPlan;
  source: PlanSource;
  warnings: string[];
  /** What became of the planned tables; null when they were not followed. */
  tables: FollowedTables | null;
  /** The headings that went out with the request, whether or not a plan came back. */
  tablesSent: string;
}

/** Only here are the rows at hand, so only here can a ratio against a category without events be ruled out. */
const settle = (plan: AnalysisPlan, dataset: Dataset, study: Study, answers: GivenAnswer[] = []): AnalysisPlan =>
  settleReferences(plan, dataset, [study.question, study.methods, ...answers.map((a) => `${a.question} ${a.answer}`)].join("\n"));

export function basicPlan(study: Study, dataset: Dataset, reason?: string, roles?: GivenRoles): MadePlan {
  const context = toContext(dataset);
  const made = autoPlan(dataset, study.question, study.design || undefined, roles);
  const plan = settle(made, dataset, study);
  return {
    plan,
    source: "auto",
    tables: null,
    tablesSent: "",
    warnings: [
      `${reason ? `${reason} ` : ""}Check the groups, the outcome and each analysis before you use it.`,
      ...reviewPlan(plan, context).flatMap((i) => (i.severity === "warning" ? [i.message] : [])),
    ],
  };
}

/** Asks for a plan, or with `answers` for a revision of the one in `study`. */
export async function choosePlan(study: Study, cleaned: IngestResult, callPlanner: ResultsChapterAdapters["callPlanner"], signal: AbortSignal, tables: PlannedTables | null, answers?: GivenAnswer[]): Promise<MadePlan> {
  const { dataset } = cleaned;
  const tablesSent = tables?.text ?? "";
  if (!callPlanner) return basicPlan(study, dataset);
  try {
    const made = await callPlanner(
      {
        question: study.question,
        ...(study.design ? { design: study.design } : {}),
        ...(study.methods.trim() ? { methods: study.methods } : {}),
        ...(tables ? { tables } : {}),
        ...(answers && study.plan ? { answers, draft: study.plan } : {}),
        profile: profileDataset(dataset),
      },
      signal,
    );
    if (made.source !== "auto") {
      return {
        source: made.source,
        plan: settle(made.plan, dataset, study, answers),
        warnings: made.warnings.filter((w) => !isAboutTables(w)),
        tables: tables && made.tables.length > 0 ? { ...tables, answers: made.tables } : null,
        tablesSent,
      };
    }
    const reason = `Your question could not be turned into a plan this time, so this one was made from the column names${study.methods.trim() ? " and does not follow your protocol’s methods" : ""}.`;
    return { ...basicPlan(study, dataset, reason), tablesSent };
  } catch {
    return { ...basicPlan(study, dataset, signal.aborted ? undefined : "The planner could not be reached just now, so this plan was made from the column names."), tablesSent };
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

const GROUP = "main_group";
const OUTCOME = "main_outcome";

/** The main questions still waiting for an answer, and what the chapter goes without until then. */
export function openRoles(plan: Pick<AnalysisPlan, "questions">, answers: Study["answers"]): { title: string; text: string } | null {
  const open = plan.questions.filter((q) => q.assumed === NOT_ANSWERED && (answers[q.id] ?? NOT_ANSWERED) === NOT_ANSWERED).map((q) => q.id);
  if (open.includes(GROUP) && open.includes(OUTCOME)) return { title: "Which columns hold the groups and the outcome?", text: "Nobody has said which columns hold the groups and the main outcome, so the chapter can only describe the patients." };
  if (open.includes(GROUP)) return { title: "Which column holds the groups?", text: "Nobody has said which column holds the groups, so the chapter does not compare any." };
  if (open.includes(OUTCOME)) return { title: "Which column is the main outcome?", text: "Nobody has said which column is the main outcome, so the study question is not answered yet." };
  return null;
}

/** The columns settled so far, by the person or by the plan itself. */
function rolesOf(plan: AnalysisPlan, dataset: Dataset, answers: Study["answers"]): GivenRoles {
  const roleOf = (id: string): string | null | undefined => {
    const answer = answers[id] ?? plan.questions.find((q) => q.id === id)?.assumed;
    return answer === undefined || answer === NOT_ANSWERED ? undefined : (dataset.columns.find((c) => c.label === answer)?.id ?? null);
  };
  const [group, outcome] = [roleOf(GROUP), roleOf(OUTCOME)];
  // Only what the person said counts as given when the plan had put one column in both places.
  const same = group === outcome && group !== undefined && group !== null;
  return {
    ...(group !== undefined && !(same && answers[GROUP] === undefined) ? { group } : {}),
    ...(outcome !== undefined && !(same && answers[OUTCOME] === undefined) ? { outcome } : {}),
  };
}

/** The basic plan asks which column is the group and which the outcome; an answer makes the plan afresh, and keeps what was changed by hand. */
export function answerBasicPlan(study: Study, plan: AnalysisPlan, dataset: Dataset, questionId: string, answer: string): AnalysisPlan {
  const question = plan.questions.find((q) => q.id === questionId);
  if (!question || isAboutCodes(question)) return plan;
  if (questionId.startsWith("covariates_")) return applyCovariates(plan, dataset, questionId, answer);
  if (questionId.startsWith("order_")) return compareAsKinds(plan, dataset, question, answer === SEPARATE_KINDS);
  if (questionId !== GROUP && questionId !== OUTCOME) return plan;
  if ((study.answers[questionId] ?? question.assumed) === answer) return plan;

  const made = (answers: Study["answers"]): AnalysisPlan => {
    const fresh = basicPlan(study, dataset, undefined, rolesOf(plan, dataset, answers)).plan;
    // The two main questions keep their wording and place, so that a mind can be changed.
    const main = plan.questions.filter((q) => q.id === GROUP || q.id === OUTCOME);
    const whole = { ...fresh, questions: [...main, ...fresh.questions.filter((q) => q.id !== GROUP && q.id !== OUTCOME)] };
    return Object.entries(answers).reduce((next, [id, a]) => (id.startsWith("covariates_") ? applyCovariates(next, dataset, id, a) : next), whole);
  };
  const before = made(study.answers);
  const after = made({ ...study.answers, [questionId]: answer });
  const was = new Map(before.analyses.map((a) => [a.id, JSON.stringify(a)]));
  const byHand = plan.analyses.filter((a) => was.get(a.id) !== JSON.stringify(a));
  const dropped = before.analyses.filter((a) => !plan.analyses.some((x) => x.id === a.id)).map((a) => a.id);
  return {
    ...after,
    derivations: plan.derivations.length > 0 ? plan.derivations : after.derivations,
    analyses: [...after.analyses.filter((a) => !dropped.includes(a.id)).map((a) => byHand.find((x) => x.id === a.id) ?? a), ...byHand.filter((x) => !after.analyses.some((a) => a.id === x.id))],
  };
}
