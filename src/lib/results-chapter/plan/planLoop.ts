import type { AnalysisPlan } from "../types";
import { autoPlan } from "./autoplan";
import { leaveBlanksOut } from "./blanks";
import { toContext } from "./context";
import { gapNotes, isMainOutcome, mergedLeftOut, readLeftOut, stillLeftOut, unexplained, withoutNews, type LeftOut } from "./coverage";
import { askCutoffs } from "./cutoffs";
import { addToPlan, asDrafted, buildSettingsPrompt, dropInventedNorms, followReporting, keepRecordedValues, missingSettings } from "./finish";
import { withHeadings } from "./headings";
import { buildExamplePrompt, exampleAdditions, headingsOf, inTableOrder, MISSING_ROWS, missingRowsQuestion, tableAnswers, tableWarnings, withoutExample, type TableAnswer } from "./plannedTables";
import { buildPlannerPrompt, buildRepairPrompt, studyText, type PlannerInput } from "./prompt";
import { joinChoices, provisionalResults, splitChoices, tidyQuestions, withQuestions, type GivenAnswer, type PlanQuestion, type Provisional } from "./questions";
import { settleReferences } from "./references";
import { nameTestsByKind, parsePlan, reviewPlan, type PlanIssue } from "./schema";
import { withShownNames } from "./names";
import { modelsAsAdditions, together, withoutUnaskedModels, withTrends } from "./together";

/** Sends one request to any model and returns its text. */
export type CallModel = (system: string, user: string) => Promise<string>;

export interface PlanResult {
  plan: AnalysisPlan;
  /** "model": written by the model. "trimmed": the model's, less analyses that could not run. "auto": no AI. */
  source: "model" | "trimmed" | "auto";
  warnings: string[];
  /** Analyses resting on code meanings that nobody has confirmed; their results must be marked so. */
  provisional: Provisional[];
  /** Which analysis fills which planned table, and what none can fill; empty when no tables were given. */
  tables: TableAnswer[];
  /** What the question or the Methods ask for and this plan does not do, each with the reason in a few words. makePlan() always fills it. */
  leftOut?: LeftOut[];
  /** Requests made to the model. */
  calls: number;
}

const REPAIRS = 2;

export async function makePlan(given: PlannerInput, callModel: CallModel): Promise<PlanResult> {
  const context = toContext(given.profile);
  const headings = headingsOf(given);
  const source = given.tables?.source ?? "own";
  const input: PlannerInput = given.draft ? { ...given, draft: withShownNames(asDrafted(withoutExample(given.draft), context), context) } : given;
  const named = [input.question, input.methods ?? "", ...(input.answers ?? []).map((a) => `${a.question} ${a.answer}`)].join("\n");
  const asked = answered(input.draft?.questions ?? [], input.answers ?? []);
  const study = { text: `${input.question}\n${input.methods ?? ""}`, answers: input.answers, covariates: !input.methods?.trim() };
  const answers = input.answers ?? [];
  const all = [study.text, ...answers.map((a) => a.answer)].join("\n");
  const tidy = (plan: AnalysisPlan): AnalysisPlan => {
    const fresh = plan.questions.filter((q) => !asked.some((old) => old.id === q.id || old.question === q.question));
    const named = { ...nameTestsByKind(plan, context), questions: tidyQuestions([...asked, ...fresh]) };
    return withTrends(withoutUnaskedModels(named, input, context), context, all);
  };
  // Rows of the resident's own tables that the sheet cannot fill are asked about once.
  const withRows = (plan: AnalysisPlan, reported: unknown): AnalysisPlan =>
    source !== "own" || plan.questions.some((q) => q.id === MISSING_ROWS) ? plan : { ...plan, questions: [...missingRowsQuestion(tableAnswers(headings, reported, plan, given.profile)), ...plan.questions] };
  const finished = (plan: AnalysisPlan, reported?: unknown): AnalysisPlan => {
    const mended = askCutoffs(leaveBlanksOut(withRows(plan, reported), context, answers, input.draft), context, all, answers);
    return withHeadings(withQuestions(settleReferences(withSummary(mended), context, named), context, study), context);
  };
  const joinedUp = (plan: AnalysisPlan): AnalysisPlan => (source === "own" && headings.length > 0 ? plan : together(plan));
  const settled = (plan: AnalysisPlan): AnalysisPlan => joinedUp(modelsAsAdditions(followReporting(keepRecordedValues(dropInventedNorms(plan, study), context, study), context, study), input, context));
  // Questions answered this time are confirmed, whatever id the page knows them by.
  const confirmed = Object.fromEntries(asked.flatMap((q) => { const given = answerTo(q, input.answers ?? []); return given === undefined ? [] : [[q.id, given]]; }));
  const result = (written: AnalysisPlan, by: PlanResult["source"], warnings: string[], reported?: unknown, leftOut: LeftOut[] = []): PlanResult => {
    const tables = tableAnswers(headings, reported, written, given.profile);
    const plan = source === "own" ? inTableOrder(written, tables) : written;
    const without = by === "auto" ? [] : mergedLeftOut(leftOut, stillLeftOut(input.leftOut ?? [], input.draft, plan), unexplained(plan, all, leftOut));
    return {
      plan, source: by, tables, calls,
      leftOut: without,
      warnings: [...warnings, ...without.filter(isMainOutcome).map((e) => `${e.what}: ${e.why}`), ...tableWarnings(source, tables), ...messages(reviewPlan(plan, context), "warning")],
      provisional: provisionalResults(plan, context, confirmed),
    };
  };
  const first = buildPlannerPrompt(input);
  // One short request more, only when the Methods or an answer name a setting that the plan does not use.
  const withSettings = async (plan: AnalysisPlan, leftOut: LeftOut[]): Promise<{ plan: AnalysisPlan; leftOut: LeftOut[] }> => {
    const missing = [...missingSettings(plan, study), ...gapNotes(plan, context, all, leftOut)];
    if (missing.length === 0) return { plan, leftOut };
    calls += 1;
    try {
      const more = addToPlan(plan, await callModel(first.system, buildSettingsPrompt(studyText(input), plan, missing)), context);
      // What was added is held to the same rules as the plan itself.
      const now = more.added.length > 0 ? finished(withTrends(more.plan, context, all)) : more.plan;
      return { plan: now, leftOut: mergedLeftOut(leftOut, readLeftOut(more.leftOut)) };
    } catch {
      return { plan, leftOut };
    }
  };
  // An example of tables may add to a plan that is otherwise done; whatever goes wrong here, that plan stands.
  const withExample = async (plan: AnalysisPlan): Promise<{ plan: AnalysisPlan; tables?: unknown }> => {
    if (source !== "example" || headings.length === 0) return { plan };
    calls += 1;
    let reply: string;
    try {
      reply = await callModel(first.system, buildExamplePrompt(studyText(input), plan, headings));
    } catch {
      return { plan };
    }
    const { additions, tables } = exampleAdditions(reply);
    const { plan: more, added } = addToPlan(plan, additions, context);
    const extra = withHeadings(settleReferences(withSummary({ ...more, analyses: more.analyses.filter((a) => added.includes(a.id)) }), context, named), context);
    let now = plan;
    for (const spec of extra.analyses) {
      const next = withQuestions({ ...now, derivations: extra.derivations, analyses: [...now.analyses, spec] }, context, study);
      // Codes that an addition rests on are asked about too, but never in place of a question of the plan itself.
      if (now.questions.every((q) => next.questions.some((x) => x.id === q.id)) && messages(reviewPlan(next, context), "error").length === 0) now = next;
    }
    return { plan: now, tables };
  };
  let prompt = first;
  let calls = 0;
  let best: { plan: AnalysisPlan; issues: PlanIssue[]; tables?: unknown; leftOut: LeftOut[] } | undefined;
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
    const parsed = read.ok ? { ok: true as const, plan: tidy(read.plan), tables: read.tables, leftOut: readLeftOut(read.leftOut) } : read;
    if (!parsed.ok) {
      failure = "The planning model did not return a readable plan.";
      prompt = buildRepairPrompt(first, reply, parsed.errors);
      continue;
    }
    const issues = reviewPlan(parsed.plan, context);
    const errors = messages(issues, "error");
    if (errors.length === 0) {
      const news = withoutNews(finished(parsed.plan, parsed.tables));
      const whole = await withSettings(news.plan, mergedLeftOut(parsed.leftOut, news.leftOut));
      const done = await withExample(whole.plan);
      return result(settled(done.plan), "model", [], source === "own" ? parsed.tables : done.tables, whole.leftOut);
    }
    failure = "The planning model's plan did not fit the data.";
    if (!best || errors.length <= messages(best.issues, "error").length) best = { plan: parsed.plan, issues, tables: parsed.tables, leftOut: parsed.leftOut };
    prompt = buildRepairPrompt(first, reply, [...errors, ...messages(issues, "warning")]);
  }

  const salvaged = best && withoutBroken(best.plan, best.issues, context);
  if (best && salvaged) {
    const news = withoutNews(finished(salvaged.plan, best.tables));
    const dropped = salvaged.dropped.map((what) => ({ what, why: "It could not be run on this data." }));
    return result(settled(news.plan), "trimmed", salvaged.dropped.map((title) => `"${title}" was left out because it could not be run on this data.`), best.tables, mergedLeftOut(dropped, best.leftOut, news.leftOut));
  }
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
