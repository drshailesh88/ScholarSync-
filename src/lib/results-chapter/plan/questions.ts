/**
 * The questions that come with a plan. The plan already stands on every assumed
 * answer; what the codes of a column mean is the exception that must be
 * confirmed, because a wrong guess turns a result round.
 */
import { columnsUsed, parseExpression, type Expr } from "../run/expression";
import type { AnalysisPlan, AnalysisSpec, Column } from "../types";
import { isCategorical, toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";

export type PlanQuestion = AnalysisPlan["questions"][number];
export interface GivenAnswer {
  question: string;
  answer: string;
}

/** More than this and residents stop reading. */
export const MAX_QUESTIONS = 6;
export const NOT_SURE = "I am not sure";
const SOMETHING_ELSE = "They mean something else";
const WILL_NAME = "I will name each code";
const CODES = "codes_";
const COVARIATES = "covariates_";

export function joinChoices(options: readonly string[]): string {
  return options.join("; ");
}
export function splitChoices(answer: string): string[] {
  return answer.split(";").map((part) => part.trim()).filter(Boolean);
}

/** What a plan needs answered: at most six, code meanings first, then in the planner's own order of importance. */
export function withQuestions(plan: AnalysisPlan, data: PlanData, study: { text?: string; answers?: readonly GivenAnswer[]; covariates?: boolean } = {}): AnalysisPlan {
  const context = toContext(data);
  const doubts = codeDoubts(plan, context, study.text ?? "").filter((doubt) => !(study.answers ?? []).some((a) => settles(a.answer) && isAboutCodes(a.question) && covers(a.question, doubt.column)));
  const codes: PlanQuestion[] = [];
  const others: PlanQuestion[] = [];
  const open = new Set(doubts);
  for (const question of plan.questions) {
    const about = doubts.filter((doubt) => open.has(doubt) && (question.id === CODES + doubt.column.id || (isAboutCodes(question.question) && covers(question.question, doubt.column))));
    if (about.length === 0) {
      // Asked as a matter of meaning by the planner itself, for a column the checks above do not suspect.
      if (question.id.startsWith(CODES)) codes.push(withWayOut(question));
      else others.push(question);
      continue;
    }
    about.forEach((doubt) => open.delete(doubt));
    codes.push(withWayOut({ ...question, id: CODES + about[0].column.id }));
  }
  codes.push(...askAboutCodes([...open]));
  if (study.covariates && !others.some((q) => q.multiple)) others.push(...covariateQuestion(plan, context));
  if (!study.answers?.length) others.push(...orderQuestion(plan, context, study.text ?? "", [...codes, ...others]));
  const kept = codes.length > MAX_QUESTIONS ? [...codes.slice(0, MAX_QUESTIONS - 1), merged(codes.slice(MAX_QUESTIONS - 1))] : codes;
  return { ...plan, questions: [...kept, ...others].slice(0, MAX_QUESTIONS) };
}

/** A resident who does not know the codes must be able to say so. */
function withWayOut(question: PlanQuestion): PlanQuestion {
  return question.options.some((option) => !settles(option)) ? question : { ...question, options: [...question.options, NOT_SURE] };
}

export interface Provisional {
  questionId: string;
  question: string;
  /** Ids of the analyses whose direction or labels rest on the answer. */
  analyses: string[];
}

/** Results that must stay marked provisional: they rest on code meanings nobody has confirmed. `answers` are by question id. */
export function provisionalResults(plan: AnalysisPlan, data: PlanData, answers: Readonly<Record<string, string>> = {}): Provisional[] {
  const context = toContext(data);
  const from = derivedFrom(plan, context);
  return plan.questions.flatMap((question) => {
    const answer = answers[question.id];
    if (!question.id.startsWith(CODES) || (answer !== undefined && settles(answer))) return [];
    const about = context.columns.filter((c) => question.id === CODES + c.id || covers(question.question, c)).map((c) => c.id);
    const analyses = plan.analyses.filter((spec) => columnsOf(spec).some((id) => about.includes(id) || about.some((a) => from.get(id)?.has(a)))).map((spec) => spec.id);
    return analyses.length === 0 ? [] : [{ questionId: question.id, question: question.question, analyses }];
  });
}

/** Puts the covariates chosen in answer to a `covariates_…` question into its model, without asking the planner again. */
export function applyCovariates(plan: AnalysisPlan, data: PlanData, questionId: string, answer: string): AnalysisPlan {
  const question = plan.questions.find((q) => q.id === questionId);
  if (!question || !questionId.startsWith(COVARIATES)) return plan;
  const byName = new Map(named([...toContext(data).columns, ...plan.derivations]).map(({ name, id }) => [name, id]));
  const offered = new Set(question.options.flatMap((o) => byName.get(o) ?? []));
  const chosen = splitChoices(answer).flatMap((name) => byName.get(name) ?? []);
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      if (spec.type !== "regression" || COVARIATES + spec.id !== questionId) return spec;
      const predictors = [...new Set([...spec.predictors.filter((id) => !offered.has(id)), ...chosen])];
      if (predictors.length === 0) return spec;
      const reference = Object.fromEntries(Object.entries(spec.reference ?? {}).filter(([id]) => predictors.includes(id)));
      return { ...spec, predictors, reference, multivariable: predictors.length > 1, ...(spec.keep ? { keep: spec.keep.filter((id) => predictors.includes(id)) } : {}) };
    }),
  };
}

/** Mends small slips in the form of a question, which are not worth another round with the model. */
export function tidyQuestions(questions: readonly PlanQuestion[]): PlanQuestion[] {
  const ids = new Set<string>();
  return questions.map((q) => {
    let id = q.id;
    for (let i = 2; ids.has(id); i += 1) id = `${q.id}_${i}`;
    ids.add(id);
    if (!q.multiple) {
      const known = q.options.some((o) => q.assumed.startsWith(o));
      return { ...q, id, options: known || q.assumed.trim() === "" || id.startsWith(CODES) ? q.options : [q.assumed, ...q.options] };
    }
    // Commas inside an option are kept: only ";" separates choices.
    const plain = (text: string): string => text.replace(/\s*;\s*/g, ", ").trim();
    const whole = q.options.filter((o) => o.includes(";")).reduce((text, o) => text.replace(o, plain(o)), q.assumed);
    const assumed = splitChoices(whole);
    return { ...q, id, options: [...new Set([...q.options.map(plain), ...assumed])], assumed: joinChoices(assumed) };
  });
}

// ── Codes without a key ────────────────────────────────────────────────────
/** "groups" and "category" have names of their own; "yes_no" is an outcome, a test result or a 0/1 flag. */
type Use = "yes_no" | "groups" | "category";
interface CodeDoubt {
  column: PlanColumn;
  use: Use;
}

/** Columns recorded as bare numbers whose meaning decides a direction, or which the plan has named by itself. */
export function codeDoubts(plan: AnalysisPlan, context: PlanContext, text = ""): CodeDoubt[] {
  const bare = new Map(context.columns.filter((c) => isBareCode(c) && !keyIsGiven(text, c)).map((c) => [c.id, c]));
  const found = new Map<string, CodeDoubt>();
  const doubt = (id: string | undefined, use: Use): void => {
    const column = id === undefined ? undefined : bare.get(id);
    if (column && !found.has(column.id)) found.set(column.id, { column, use });
  };
  const direction = (id: string | undefined): void => doubt(id, id !== undefined && bare.get(id)?.kind === "binary" ? "yes_no" : "category");
  // 1 and 2 in a predictor may be two centres as well as no and yes.
  const factor = (id: string): void => (isFlag(bare.get(id)) ? direction(id) : doubt(id, "category"));
  // Grades 1 to 3 are their own names; arms 1 to 3 are not.
  const grouping = (id: string | undefined): void => (id !== undefined && bare.get(id)?.kind === "ordinal" ? undefined : doubt(id, "groups"));
  for (const spec of plan.analyses) {
    if ("group" in spec) grouping(spec.group);
    if (spec.type === "correlation") grouping(spec.by);
  }
  for (const spec of plan.analyses) {
    if (spec.type === "regression") {
      direction(spec.outcome);
      spec.predictors.filter((id) => bare.get(id)?.kind === "binary").forEach(factor);
    }
    if (spec.type === "survival") direction(spec.event);
    if (spec.type === "roc") direction(spec.outcome);
    if (spec.type === "diagnostic") [spec.reference, ...spec.tests].forEach(direction);
  }
  // A name put on a code: if(mna == 1, "Malnourished", ...).
  const used = usedDerivations(plan);
  for (const derivation of plan.derivations) {
    if (!used.has(derivation.id)) continue;
    const names = derivation.levels?.map((level) => level.label) ?? ["No", "Yes"];
    if (!names.some((label) => /\p{L}{2}/u.test(label) && !/\d|\b[ivx]+\b/i.test(label))) continue;
    for (const id of comparedWithCodes(derivation.expression, plan, context)) factor(id);
  }
  return [...found.values()];
}

function askAboutCodes(doubts: CodeDoubt[]): PlanQuestion[] {
  const sets = new Map<string, CodeDoubt[]>();
  for (const doubt of doubts) {
    // Each grouping has names of its own; yes/no columns of one sheet nearly always share a key.
    const key = doubt.use !== "yes_no" ? doubt.column.id : (doubt.column.levels ?? []).map((l) => l.value).join();
    sets.set(key, [...(sets.get(key) ?? []), doubt]);
  }
  return [...sets.values()].map((set) => {
    const { column, use } = set[0];
    const codes = (column.levels ?? []).map((level) => String(level.value));
    const [a, b] = codes;
    const pair = codes.length === 2;
    return {
      id: CODES + column.id,
      question: `What do the codes ${codes.slice(0, -1).join(", ")} and ${codes[codes.length - 1]} in ${set.map((d) => `"${d.column.label}"`).join(", ")} stand for?`,
      options: !pair || use === "category"
        ? [WILL_NAME, NOT_SURE]
        : use === "yes_no"
          ? [`${a} = No, ${b} = Yes`, `${a} = Yes, ${b} = No`, SOMETHING_ELSE, NOT_SURE]
          : [`${a} = comparison group, ${b} = group of interest`, `${a} = group of interest, ${b} = comparison group`, SOMETHING_ELSE, NOT_SURE],
      assumed: use === "yes_no" && pair
        ? `${a} = No, ${b} = Yes. The results stay provisional until you confirm this.`
        : `Shown as recorded (${codes.slice(0, 3).map((code) => `"${column.label} = ${code}"`).join(", ")}) until you name them.`,
    };
  });
}

/** Three or more bare numbers are compared as steps of a scale, which is wrong for kinds of a thing. */
function orderQuestion(plan: AnalysisPlan, context: PlanContext, text: string, asked: readonly PlanQuestion[]): PlanQuestion[] {
  const compared = new Set(plan.analyses.flatMap((spec) => (spec.type === "compare_groups" ? spec.variables.filter((id) => (spec.tests?.[id] ?? "auto") === "auto") : [])));
  const columns = context.columns.filter((c) => compared.has(c.id) && c.kind === "nominal" && isBareCode(c) && (c.levels?.length ?? 0) > 2 && !keyIsGiven(text, c) && !asked.some((q) => covers(q.question, c)));
  if (columns.length === 0) return [];
  const names = columns.map((c) => `"${c.label}"`).join(", ");
  return [{
    id: `order_${columns[0].id}`,
    question: columns.length === 1 ? `Are the numbers in ${names} steps in order (such as mild, moderate, severe) or separate kinds?` : `Are the numbers in ${names} steps in order (such as mild, moderate, severe) or separate kinds in each column?`,
    options: ["Steps in order", "Separate kinds with no order", ...(columns.length > 1 ? ["Some are in order, and I will say which"] : []), NOT_SURE],
    assumed: "Steps in order",
  }];
}

function merged(questions: PlanQuestion[]): PlanQuestion {
  if (questions.length === 1) return questions[0];
  const names = questions.flatMap((q) => q.question.match(/"[^"]+"/g) ?? []);
  return { id: questions[0].id, question: `What do the codes in ${[...new Set(names)].join(", ")} stand for?`, options: [WILL_NAME, NOT_SURE], assumed: "Shown as recorded until you name them." };
}

function isFlag(column: PlanColumn | undefined): boolean {
  return (column?.levels ?? []).map((level) => String(level.value)).sort().join() === "0,1";
}

export function isBareCode(column: PlanColumn): boolean {
  const levels = column.levels ?? [];
  return isCategorical(column) && levels.length >= 2 && levels.every((level) => /^(code\s*)?\d+$/i.test(level.label.trim()));
}

/** False for "I am not sure" and for a promise to name the codes later. */
function settles(answer: string): boolean {
  return answer.trim() !== "" && !/not (sure|known|certain)|don.?t know|unknown|will name|something else|keep the codes/i.test(answer);
}
function isAboutCodes(question: string): boolean {
  return /\bcoded\b|\bstands? for\b|\bmeans?\b|which (way round|code|value|number|level|group) /i.test(question);
}
function covers(question: string, column: PlanColumn): boolean {
  const label = column.label.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`["“'‘]\\s*(${label}|${column.id})\\s*["”'’]`, "i").test(question)) return true;
  return column.id.includes("_") && new RegExp(`\\b${column.id}\\b`).test(question);
}

/** The text gives the key itself: "group (1 = early, 2 = late)". */
function keyIsGiven(text: string, column: PlanColumn): boolean {
  const own = [column.label.toLowerCase(), column.id.replaceAll("_", " ")].filter((name) => name.length > 2);
  return text.toLowerCase().split(/[.\n]+/).some((sentence) =>
    own.some((name) => sentence.includes(name)) && (column.levels ?? []).every((level) => new RegExp(`\\b${String(level.value)}\\s*[=:]\\s*\\p{L}{2}`, "u").test(sentence)),
  );
}

/** Bare-coded columns that an expression tests against single codes, through earlier derivations too. */
function comparedWithCodes(expression: string, plan: AnalysisPlan, context: PlanContext): Set<string> {
  const found = new Set<string>();
  const visit = (node: Expr): void => {
    if (node.kind === "unary") visit(node.arg);
    if (node.kind === "call") node.args.forEach(visit);
    if (node.kind !== "binary") return;
    if (node.op === "==" || node.op === "!=") {
      for (const side of [node.left, node.right]) if (side.kind === "column") found.add(side.id);
    }
    visit(node.left);
    visit(node.right);
  };
  const tree = parsed(expression, plan, context);
  if (tree) visit(tree);
  return found;
}

function parsed(expression: string, plan: AnalysisPlan, context: PlanContext): Expr | undefined {
  const columns: Column[] = [...context.columns, ...plan.derivations].map((c) => ({ id: c.id, label: c.label, kind: c.kind, levels: c.levels, missing: 0, sourceIndex: 0 }));
  try {
    return parseExpression(expression, columns);
  } catch {
    // The plan's own check reports what is wrong with it.
    return undefined;
  }
}

/** For each derivation, every original column it is made from. */
function derivedFrom(plan: AnalysisPlan, context: PlanContext): Map<string, Set<string>> {
  const from = new Map<string, Set<string>>();
  for (const derivation of plan.derivations) {
    const tree = parsed(derivation.expression, plan, context);
    from.set(derivation.id, new Set((tree ? columnsUsed(tree) : []).flatMap((id) => [id, ...(from.get(id) ?? [])])));
  }
  return from;
}

/** Derivations that some analysis uses, directly or through another. */
export function usedDerivations(plan: AnalysisPlan): Set<string> {
  const used = new Set(plan.analyses.flatMap(columnsOf));
  for (const derivation of [...plan.derivations].reverse()) {
    if (used.has(derivation.id)) for (const word of derivation.expression.match(/[a-z][a-z0-9_]*/g) ?? []) used.add(word);
  }
  return used;
}

/** Every column an analysis reads. */
export function columnsOf(spec: AnalysisSpec): string[] {
  const filtered = (spec.filter ?? []).map((f) => f.columnId);
  switch (spec.type) {
    case "describe": return [...filtered, ...spec.variables];
    case "compare_groups": return [...filtered, spec.group, ...spec.variables];
    case "paired": return [...filtered, ...spec.measures, ...(spec.group ? [spec.group] : [])];
    case "correlation": return [...filtered, ...spec.variables, ...(spec.with ?? []), ...(spec.by ? [spec.by] : [])];
    case "regression": return [...filtered, spec.outcome, ...(spec.time ? [spec.time] : []), ...spec.predictors];
    case "survival": return [...filtered, spec.time, spec.event, ...(spec.group ? [spec.group] : [])];
    case "roc": return [...filtered, spec.outcome, ...spec.markers, ...(spec.models ?? []).flatMap((m) => m.predictors)];
    case "diagnostic": return [...filtered, spec.reference, ...spec.tests];
    case "agreement": return [...filtered, ...spec.raters];
  }
}

// ── Covariates ─────────────────────────────────────────────────────────────
/** Asks what the main adjusted model should allow for. The first predictor is the exposure and is not up for choice. */
function covariateQuestion(plan: AnalysisPlan, context: PlanContext): PlanQuestion[] {
  const model = plan.analyses.find((a): a is Extract<AnalysisSpec, { type: "regression" }> => a.type === "regression" && a.multivariable !== false && a.predictors.length > 1);
  if (!model) return [];
  const [exposure, ...covariates] = model.predictors;
  const known = named([...context.columns, ...plan.derivations]);
  const nameOf = (id: string): string => known.find((c) => c.id === id)?.name ?? id;
  const compared = plan.analyses.flatMap((a) => (a.type === "compare_groups" ? a.variables : a.type === "describe" ? a.variables : []));
  const others = [...new Set(compared)].filter((id) => !model.predictors.includes(id) && id !== model.outcome && id !== model.time);
  return [{
    id: COVARIATES + model.id,
    question: `Which other factors should the adjusted model for "${nameOf(model.outcome)}" allow for, besides "${nameOf(exposure)}"?`,
    options: [...covariates, ...others].slice(0, 14).map(nameOf),
    assumed: joinChoices(covariates.map(nameOf)),
    multiple: true,
  }];
}

/** Labels fit for a list of choices: no ";", and told apart by id when two columns share one. */
function named(columns: readonly { id: string; label: string }[]): { id: string; name: string }[] {
  const plain = columns.map((c) => ({ id: c.id, name: c.label.replace(/\s*;\s*/g, ", ").trim() || c.id }));
  return plain.map((c) => (plain.some((other) => other.id !== c.id && other.name === c.name) ? { id: c.id, name: `${c.name} (${c.id})` } : c));
}
