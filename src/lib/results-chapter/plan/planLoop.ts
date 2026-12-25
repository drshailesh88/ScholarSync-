import type { AnalysisPlan } from "../types";
import { autoPlan } from "./autoplan";
import { toContext } from "./context";
import { addToPlan, asDrafted, buildSettingsPrompt, dropInventedNorms, followReporting, keepRecordedValues, missingSettings } from "./finish";
import { withHeadings } from "./headings";
import { buildPlannerPrompt, buildRepairPrompt, studyText, type PlannerInput } from "./prompt";
import { joinChoices, provisionalResults, splitChoices, tidyQuestions, withQuestions, type GivenAnswer, type PlanQuestion, type Provisional } from "./questions";
import { settleReferences } from "./references";
import { nameTestsByKind, parsePlan, reviewPlan, type PlanIssue } from "./schema";

/** Sends one request to any model and returns its text. */
export type CallModel = (system: string, user: string) => Promise<string>;

export interface PlanResult {
  plan: AnalysisPlan;
  /** "model": written by the model. "trimmed": the model's, less analyses that could not run. "auto": no AI. */
  source: "model" | "trimmed" | "auto";
  warnings: string[];
  /** Analyses resting on code meanings that nobody has confirmed; their results must be marked so. */
  provisional: Provisional[];
  /** Requests made to the model. */
  calls: number;
}

const REPAIRS = 2;

export async function makePlan(given: PlannerInput, callModel: CallModel): Promise<PlanResult> {
  const context = toContext(given.profile);
  const input: PlannerInput = given.draft ? { ...given, draft: asDrafted(given.draft, context) } : given;
  const named = [input.question, input.methods ?? "", ...(input.answers ?? []).map((a) => `${a.question} ${a.answer}`)].join("\n");
  const asked = answered(input.draft?.questions ?? [], input.answers ?? []);
  const study = { text: `${input.question}\n${input.methods ?? ""}`, answers: input.answers, covariates: !input.methods?.trim() };
  const tidy = (plan: AnalysisPlan): AnalysisPlan => {
    const fresh = plan.questions.filter((q) => !asked.some((old) => old.id === q.id || old.question === q.question));
    return { ...nameTestsByKind(plan, context), questions: tidyQuestions([...asked, ...fresh]) };
  };
  const finished = (plan: AnalysisPlan): AnalysisPlan => withHeadings(withQuestions(settleReferences(withSummary(plan), context, named), context, study), context);
  const settled = (plan: AnalysisPlan): AnalysisPlan => followReporting(keepRecordedValues(dropInventedNorms(plan, study), context, study), context, study);
  // Questions answered this time are confirmed, whatever id the page knows them by.
  const confirmed = Object.fromEntries(asked.flatMap((q) => { const given = answerTo(q, input.answers ?? []); return given === undefined ? [] : [[q.id, given]]; }));
  const result = (plan: AnalysisPlan, source: PlanResult["source"], warnings: string[]): PlanResult => ({
    plan, source, calls, warnings: [...warnings, ...messages(reviewPlan(plan, context), "warning")], provisional: provisionalResults(plan, context, confirmed),
  });
  const first = buildPlannerPrompt(input);
  // One short request more, only when the Methods or an answer name a setting that the plan does not use.
  const withSettings = async (plan: AnalysisPlan): Promise<AnalysisPlan> => {
    const missing = missingSettings(plan, study);
    if (missing.length === 0) return plan;
    calls += 1;
    try {
      return addToPlan(plan, await callModel(first.system, buildSettingsPrompt(studyText(input), plan, missing)), context).plan;
    } catch {
      return plan;
    }
  };
  let prompt = first;
  let calls = 0;
  let best: { plan: AnalysisPlan; issues: PlanIssue[] } | undefined;
  let failure = "";

  while (calls <= REPAIRS) {
    calls += 1;
    let reply: string;
    try {
      reply = await callModel(prompt.system, prompt.user);
    } catch (error) {
      failure = `The planning model could not be reached (${error instanceof Error ? error.message : String(error)}).`;
      break;
    }
    const read = parsePlan(reply);
    const parsed = read.ok ? { ok: true as const, plan: tidy(read.plan) } : read;
    if (!parsed.ok) {
      failure = "The planning model did not return a readable plan.";
      prompt = buildRepairPrompt(first, reply, parsed.errors);
      continue;
    }
    const issues = reviewPlan(parsed.plan, context);
    const errors = messages(issues, "error");
    if (errors.length === 0) return result(settled(await withSettings(finished(parsed.plan))), "model", []);
    failure = "The planning model's plan did not fit the data.";
    if (!best || errors.length <= messages(best.issues, "error").length) best = { plan: parsed.plan, issues };
    prompt = buildRepairPrompt(first, reply, [...errors, ...messages(issues, "warning")]);
  }

  const salvaged = best && withoutBroken(best.plan, best.issues, context);
  if (salvaged) return result(settled(finished(salvaged.plan)), "trimmed", salvaged.dropped.map((title) => `"${title}" was left out because it could not be run on this data.`));
  return result(autoPlan(context, input.question, input.design), "auto", [
    `${failure} A basic plan was made from the column names instead${input.methods?.trim() ? ", and it does not follow your Methods" : ""}. Check the group, the outcome and every analysis before you use it.`,
  ]);
}

/** Tables without a stated summary say so, which lets a later step fill it in. */
function withSummary(plan: AnalysisPlan): AnalysisPlan {
  return { ...plan, analyses: plan.analyses.map((spec) => ((spec.type === "describe" || spec.type === "compare_groups") && !spec.summary ? { ...spec, summary: "auto" } : spec)) };
}

function answerTo(question: PlanQuestion, answers: readonly GivenAnswer[]): string | undefined {
  return answers.find((a) => a.question.trim() === question.question.trim())?.answer;
}

/** The draft's questions stay on the page after the answers are in, now standing on them, so that a mind can be changed. */
function answered(questions: readonly PlanQuestion[], answers: readonly GivenAnswer[]): PlanQuestion[] {
  return questions.map((question) => {
    const answer = answerTo(question, answers)?.trim();
    if (answer === undefined || (answer === "" && !question.multiple)) return question;
    const none = question.multiple && /^none( of these)?\.?$/i.test(answer) && !question.options.includes(answer);
    const chosen = none ? [] : question.multiple ? splitChoices(answer) : [answer];
    return { ...question, options: [...question.options, ...chosen.filter((choice) => !question.options.includes(choice))], assumed: question.multiple ? joinChoices(chosen) : answer };
  });
}

function messages(issues: PlanIssue[], severity: PlanIssue["severity"]): string[] {
  return issues.filter((issue) => issue.severity === severity).map((issue) => issue.message);
}

/** Keeps the sound part of a plan when only a minority of its analyses are at fault. */
function withoutBroken(
  plan: AnalysisPlan,
  issues: PlanIssue[],
  context: Parameters<typeof reviewPlan>[1],
): { plan: AnalysisPlan; dropped: string[] } | undefined {
  const bad = new Set(issues.flatMap((i) => (i.severity === "error" && i.where?.analysis ? [i.where.analysis] : [])));
  const badDerivations = new Set(issues.flatMap((i) => (i.severity === "error" && i.where?.derivation ? [i.where.derivation] : [])));
  const analyses = plan.analyses.filter((spec) => !bad.has(spec.id));
  if (analyses.length * 2 <= plan.analyses.length) return undefined;
  const trimmed: AnalysisPlan = {
    ...plan,
    derivations: plan.derivations.filter((d) => !badDerivations.has(d.id)),
    analyses,
  };
  if (messages(reviewPlan(trimmed, context), "error").length > 0) return undefined;
  return { plan: trimmed, dropped: plan.analyses.filter((spec) => bad.has(spec.id)).map((spec) => spec.title) };
}
