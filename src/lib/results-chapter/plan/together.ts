/**
 * The shape of the tables: what belongs in one table stays in one, ordered
 * groups get a trend, and an adjusted model stands in for nothing that the
 * Methods did not ask for.
 */
import type { AnalysisPlan, AnalysisSpec } from "../types";
import type { PlanColumn, PlanContext } from "./context";
import { REPEAT } from "./finish";
import { columnsOf, type GivenAnswer, type PlanQuestion } from "./questions";

type Compare = Extract<AnalysisSpec, { type: "compare_groups" }>;
type Regression = Extract<AnalysisSpec, { type: "regression" }>;

// ── One table ──────────────────────────────────────────────────────────────
/** Joins analyses that differ only in the items they list: the same section, group, patients and summary. */
export function together(plan: AnalysisPlan): AnalysisPlan {
  const analyses: AnalysisSpec[] = [];
  for (const spec of plan.analyses) {
    const at = analyses.findIndex((other) => joinable(other, spec));
    if (at < 0) analyses.push(spec);
    else analyses[at] = joined(analyses[at], spec);
  }
  return analyses.length === plan.analyses.length ? plan : { ...plan, analyses };
}

/** A table of the patients' characteristics is a table of its own, and longer tables than this nobody reads. */
const TABLE_ONE = /characteristic|baseline|demograph/i;
const LONGEST = 30;

function joinable(a: AnalysisSpec, b: AnalysisSpec): boolean {
  if ([a, b].some((spec) => spec.id.endsWith(REPEAT)) || columnsOf(a).length + columnsOf(b).length > LONGEST) return false;
  if (a.type !== b.type || !a.objective || a.objective !== b.objective || JSON.stringify(a.filter ?? []) !== JSON.stringify(b.filter ?? [])) return false;
  if (a.type === "compare_groups" && b.type === "compare_groups") {
    if (TABLE_ONE.test(`${a.title} ${a.objective}`) || TABLE_ONE.test(`${b.title} ${b.objective}`)) return false;
    return a.group === b.group && (a.summary ?? "auto") === (b.summary ?? "auto") && (a.posthoc ?? "none") === (b.posthoc ?? "none") && !a.variables.some((id) => b.variables.includes(id));
  }
  if (a.type === "correlation" && b.type === "correlation") {
    return a.with !== undefined && a.with.join() === b.with?.join() && a.by === b.by && (a.method ?? "auto") === (b.method ?? "auto");
  }
  return false;
}

function joined(a: AnalysisSpec, b: AnalysisSpec): AnalysisSpec {
  const both = (x: readonly string[], y: readonly string[]): string[] => [...new Set([...x, ...y])];
  const said = { title: sharedTitle(a, b), rationale: [...new Set([a.rationale, b.rationale].filter(Boolean))].join(" ") };
  if (a.type === "compare_groups" && b.type === "compare_groups") {
    const named = (s: Compare): NonNullable<Compare["tests"]> => ({ ...((s.test ?? "auto") !== (a.test ?? "auto") || (b.test ?? "auto") !== (a.test ?? "auto") ? Object.fromEntries(s.variables.map((id) => [id, s.test ?? "auto"])) : {}), ...s.tests });
    const tests = { ...named(a), ...named(b) };
    const same = (a.test ?? "auto") === (b.test ?? "auto");
    const { test, tests: old, ...rest } = a;
    void old;
    return { ...rest, ...said, variables: both(a.variables, b.variables), ...(same && test ? { test } : {}), ...(Object.keys(tests).length > 0 ? { tests } : {}), ...(a.ordered || b.ordered ? { ordered: true } : {}) };
  }
  if (a.type === "correlation" && b.type === "correlation") return { ...a, ...said, variables: both(a.variables, b.variables) };
  return a;
}

/** The section's own heading when it is short enough to stand over a table, else the first title. */
const sharedTitle = (a: AnalysisSpec, b: AnalysisSpec): string => (a.title === b.title ? a.title : a.objective && a.objective.length <= 120 ? a.objective : a.title);

// ── Ordered groups ─────────────────────────────────────────────────────────
const TREND = /\btrends?\b|linear.by.linear|cochran.armitage|jonckheere/i;

/** Drops a trend that cannot be tested and asks for one when the text names it and the groups have an order. */
export function withTrends(plan: AnalysisPlan, context: PlanContext, text: string): AnalysisPlan {
  // A category of the plan's own that it calls ordered is ordinal.
  const meant = new Set(plan.analyses.flatMap((spec) => (spec.type === "compare_groups" && spec.ordered ? [spec.group] : [])));
  const derivations = plan.derivations.map((d) => (d.kind === "nominal" && meant.has(d.id) && (d.levels?.length ?? 0) > 2 ? { ...d, kind: "ordinal" as const } : d));
  const columns = new Map<string, Pick<PlanColumn, "kind" | "levels">>([...context.columns, ...derivations].map((c) => [c.id, c]));
  return {
    ...plan,
    derivations,
    analyses: plan.analyses.map((spec) => {
      if (spec.type !== "compare_groups") return spec;
      const { ordered, ...rest } = spec;
      const can = hasOrder(columns.get(spec.group));
      return can && (ordered || TREND.test(text)) ? { ...rest, ordered: true } : rest;
    }),
  };
}

const PLACE = /^(ward|site|cent(er|re)|hospital|unit|clinic|department|facility|school|village|district|region|cluster|team|observer|rater|surgeon|room|bed|group|arm)s?[\s_-]*(no\.?\s*)?([a-z]|\d+)$/i;
const STEP = /\b(stage|grade|class|level|tertile|quartile|quintile|phase|period|dose|step|score)\b/i;
function hasOrder(column: Pick<PlanColumn, "kind" | "levels"> | undefined): boolean {
  const levels = (column?.levels ?? []).filter((l) => l.count !== 0);
  if (!column || levels.length < 3) return false;
  const names = levels.map((l) => l.label.trim());
  // Wards and hospitals are numbered, not ranked, whatever kind the column was given.
  if (names.filter((name) => PLACE.test(name)).length > 1) return false;
  if (column.kind === "ordinal") return true;
  const numbers = levels.map((l) => l.label.match(/\d+(?:\.\d+)?/)?.[0]).map((n) => (n === undefined ? NaN : Number(n)));
  // "Group 1, 2, 3" are names, not steps; "Stage 1, 2, 3" are steps.
  if (column.kind !== "nominal" || names.some((name) => /^\D*\d{1,3}$/.test(name) && !STEP.test(name))) return false;
  return numbers.every((n, i) => i === 0 || n > numbers[i - 1]) || numbers.every((n, i) => i === 0 || n < numbers[i - 1]);
}

// ── Adjusted models nobody asked for ───────────────────────────────────────
const MODEL = /adjust|multivaria|regression|\bcox\b|hazard|ancova|covaria|confound|predict|risk factor|determinant|independent(ly)? (association|associated|factor|effect)|odds ratio|mixed (model|effect)|\bGEE\b|factors? (associated|related|affecting|influencing)|associated factors?|prognos/i;
/** Capitals only: "or" is in every text. */
const OR = /\b[ac]?ORs?\b/;
const speaksOfModel = (text: string): boolean => MODEL.test(text) || OR.test(text);
export const ADJUST = "adjust_";
/** What was asked for: the planner's input will do. */
export interface Asked {
  question: string;
  methods?: string;
  answers?: readonly GivenAnswer[];
  /** The plan that is being revised. */
  draft?: AnalysisPlan;
}
/** A model by name; "risk factors" in a title may mean a table. */
const BY_NAME = /adjust|multivaria|multiple (linear|logistic)|regression|\bcox\b|ancova|covaria|confound/i;
const isAdjusted = (spec: AnalysisSpec): spec is Regression => spec.type === "regression" && spec.predictors.length > 1 && spec.multivariable !== false;

/**
 * The question, the Methods or an answer speak of a model. An answer counts
 * when it names a column or a model: "that has not been decided" asks for none.
 */
export function namesModel(text: string, answers: readonly GivenAnswer[] = [], context?: PlanContext): boolean {
  const plain = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const wants = ({ question, answer }: GivenAnswer): boolean => {
    if (speaksOfModel(answer) && !/\b(no|not|none|undecided|leave|statistician)\b/i.test(answer)) return true;
    return (speaksOfModel(question) || /allow for|\bmodels?\b/i.test(question)) && (context?.columns ?? []).some((c) => c.label.trim().length > 2 && plain(answer).includes(plain(c.label)));
  };
  return speaksOfModel(text) || answers.some(wants);
}

/**
 * Methods that describe no model get none: the comparison they describe is the
 * answer, and which factors to adjust for is asked, with nothing assumed. The
 * question keeps its place; one that the planner did not ask is not added.
 */
export function withoutUnaskedModels(plan: AnalysisPlan, { methods, question, answers = [], draft }: Asked, context: PlanContext): AnalysisPlan {
  if (!methods?.trim()) return plan;
  const text = `${question}\n${methods}`;
  // An answer that settles nothing does not bring in a model that the first plan did without.
  const slippedIn = draft !== undefined && !draft.analyses.some(isAdjusted) && !BY_NAME.test(text) && !namesModel("", answers, context);
  if (!slippedIn && namesModel(text, answers, context)) return plan;
  const extra = plan.analyses.filter(isAdjusted);
  if (extra.length === 0) return plan;
  const ids = new Set(extra.map((spec) => spec.id));
  // A tenth of a score, or its logarithm, is that score.
  const made = new Map(plan.derivations.map((d) => [d.id, d.expression]));
  const near = (id: string): string[] => [id, ...(made.get(id)?.match(/[a-z][a-z0-9_]*/g) ?? [])];
  const covered = (spec: Regression): boolean =>
    plan.analyses.some((a) => {
      const there = new Set(columnsOf(a).flatMap(near));
      return !ids.has(a.id) && a.type !== "describe" && near(spec.outcome).some((id) => there.has(id)) && near(spec.predictors[0]).some((id) => there.has(id));
    });
  const analyses = plan.analyses.flatMap((spec): AnalysisSpec[] => {
    if (spec.type !== "regression" || !ids.has(spec.id)) return [spec];
    if (covered(spec)) return [];
    const [exposure] = spec.predictors;
    const { reference, keep, select, backward, ...rest } = spec;
    void keep; void select; void backward;
    return [{ ...rest, predictors: [exposure], univariable: true, multivariable: false, ...(reference && exposure in reference ? { reference: { [exposure]: reference[exposure] } } : {}) }];
  });
  if (analyses.length === 0) return plan;
  const questions = plan.questions.map((q): PlanQuestion => {
    const model = extra.find((spec) => q.id === `covariates_${spec.id}`);
    if (!model) return q;
    return { ...q, id: `${ADJUST}${model.id}`, question: `Your Methods describe no adjusted analysis, so the plan has none. Should the main comparison also be adjusted for other factors? Choose them, or leave all of them unmarked.`, assumed: "", multiple: true };
  });
  return { ...plan, analyses, questions };
}

/** Without Methods an adjusted model is the plan's own idea: it stands beside the plain result and says who chose its factors. */
export function modelsAsAdditions(plan: AnalysisPlan, { methods, question, answers = [] }: Asked, context: PlanContext): AnalysisPlan {
  if (methods?.trim() || namesModel(question, answers, context)) return plan;
  return {
    ...plan,
    analyses: plan.analyses.map((spec) =>
      isAdjusted(spec) && !spec.rationale?.includes(OWN_IDEA)
        ? { ...spec, univariable: true, rationale: `${spec.rationale ? `${spec.rationale} ` : ""}${OWN_IDEA}` }
        : spec,
    ),
  };
}
const OWN_IDEA = "The factors were chosen by this plan, not by your protocol, so this model is an addition and the unadjusted result remains the main one.";
