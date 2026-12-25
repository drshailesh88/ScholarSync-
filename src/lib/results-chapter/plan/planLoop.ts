import type { AnalysisPlan } from "../types";
import { autoPlan } from "./autoplan";
import { toContext } from "./context";
import { withHeadings } from "./headings";
import { buildPlannerPrompt, buildRepairPrompt, type PlannerInput } from "./prompt";
import { settleReferences, withCodeQuestions } from "./references";
import { parsePlan, reviewPlan, type PlanIssue } from "./schema";

/** Sends one request to any model and returns its text. */
export type CallModel = (system: string, user: string) => Promise<string>;

export interface PlanResult {
  plan: AnalysisPlan;
  /** "model": written by the model. "trimmed": the model's, less analyses that could not run. "auto": no AI. */
  source: "model" | "trimmed" | "auto";
  warnings: string[];
  /** Requests made to the model. */
  calls: number;
}

const REPAIRS = 2;

export async function makePlan(input: PlannerInput, callModel: CallModel): Promise<PlanResult> {
  const context = toContext(input.profile);
  const named = [input.question, input.methods ?? "", ...(input.answers ?? []).map((a) => `${a.question} ${a.answer}`)].join("\n");
  const finished = (plan: AnalysisPlan): AnalysisPlan => withHeadings(withCodeQuestions(settleReferences(plan, context, named), context), context);
  const first = buildPlannerPrompt(input);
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
    const parsed = parsePlan(reply);
    if (!parsed.ok) {
      failure = "The planning model did not return a readable plan.";
      prompt = buildRepairPrompt(first, reply, parsed.errors);
      continue;
    }
    const issues = reviewPlan(parsed.plan, context);
    const errors = messages(issues, "error");
    if (errors.length === 0) {
      const plan = finished(parsed.plan);
      return { plan, source: "model", warnings: messages(reviewPlan(plan, context), "warning"), calls };
    }
    failure = "The planning model's plan did not fit the data.";
    if (!best || errors.length <= messages(best.issues, "error").length) best = { plan: parsed.plan, issues };
    prompt = buildRepairPrompt(first, reply, [...errors, ...messages(issues, "warning")]);
  }

  const salvaged = best && withoutBroken(best.plan, best.issues, context);
  if (salvaged) {
    const plan = finished(salvaged.plan);
    return {
      plan,
      source: "trimmed",
      warnings: [
        ...salvaged.dropped.map((title) => `"${title}" was left out because it could not be run on this data.`),
        ...messages(reviewPlan(plan, context), "warning"),
      ],
      calls,
    };
  }
  const plan = autoPlan(context, input.question, input.design);
  return {
    plan,
    source: "auto",
    warnings: [
      `${failure} A basic plan was made from the column names instead${input.methods?.trim() ? ", and it does not follow your Methods" : ""}. Check the group, the outcome and every analysis before you use it.`,
      ...messages(reviewPlan(plan, context), "warning"),
    ],
    calls,
  };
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
