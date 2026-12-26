/**
 * Nothing is left out quietly. What the question or the Methods ask for and
 * the plan does not do is either planned after all, in the one short extra
 * request, or listed with the reason.
 */
import type { AnalysisPlan, AnalysisSpec } from "../types";
import type { PlanContext } from "./context";
import { columnsOf, type PlanQuestion } from "./questions";
import { namesModel } from "./together";

export interface LeftOut {
  what: string;
  why: string;
}

const MOST = 12;

/** The model's own list, which is untrusted. */
export function readLeftOut(reported: unknown): LeftOut[] {
  if (!Array.isArray(reported)) return [];
  return reported.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { what, why } = entry as Record<string, unknown>;
    return typeof what === "string" && what.trim() && typeof why === "string" && why.trim() ? [{ what: what.trim().slice(0, 200), why: why.trim().slice(0, 300) }] : [];
  }).slice(0, MOST);
}

/** Joins the lists; what a later list says again in other words stands once, as it was first said. */
export function mergedLeftOut(...lists: readonly LeftOut[][]): LeftOut[] {
  const words = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !/^(of|in|to|by|the|and|for|with|from|analysis|patients|between)$/.test(w)));
  const again = (entry: LeftOut, { what }: LeftOut): boolean => {
    const [mine, theirs] = [words(entry.what), words(what)];
    return [...mine].filter((w) => theirs.has(w)).length >= 0.6 * Math.max(1, mine.size, theirs.size);
  };
  return lists.reduce<LeftOut[]>((kept, list) => [...kept, ...list.filter((entry) => !kept.some((k) => again(entry, k)))], []).slice(0, MOST);
}

/** What the draft left out and a revision that analyses nothing new cannot have mended, whether or not its own list still says so. */
export function stillLeftOut(before: readonly LeftOut[], draft: AnalysisPlan | undefined, now: AnalysisPlan): LeftOut[] {
  if (!draft) return [];
  const known = new Set(draft.analyses.flatMap((spec) => columnsOf(spec).map((id) => `${spec.type} ${id}`)));
  const something = now.analyses.some((spec) => columnsOf(spec).some((id) => !known.has(`${spec.type} ${id}`)));
  return something ? [] : [...before];
}

/** A chapter without its main outcome must say so on top. */
export const isMainOutcome = ({ what, why }: LeftOut): boolean => /\b(main|primary) (outcome|objective|question|end ?point|comparison)/i.test(`${what} ${why}`);

// ── Questions that ask nothing ─────────────────────────────────────────────
const LEAVE = /^(leave|omit|skip|exclude|drop|do not|don.t|no,? leave|without|carry on without|go on without)\b|\b(left|leave (it|them|this|that|these|those)) out\b/i;
const BRING = /\b(add|supply|provide|upload|send|give|enter|complete)\b|under another name|another (file|sheet|column)|i have (it|them)/i;

/** "The sheet has no BMI: leave it out, or will you add it?" is news and no choice: it moves to the list. */
export function withoutNews(plan: AnalysisPlan): { plan: AnalysisPlan; leftOut: LeftOut[] } {
  const news = (q: PlanQuestion): boolean => {
    const others = q.options.filter((o) => o !== q.assumed);
    return !q.multiple && !/^(codes|covariates|blanks|planned)_/.test(q.id) && LEAVE.test(q.assumed) && others.length > 0 && others.every((o) => BRING.test(o)) && /\b(no|not|missing|absent|without|nowhere|lacks?)\b/i.test(q.question);
  };
  const found = plan.questions.filter(news);
  if (found.length === 0) return { plan, leftOut: [] };
  return {
    plan: { ...plan, questions: plan.questions.filter((q) => !news(q)) },
    leftOut: found.map((q) => ({ what: factIn(q.question), why: "The sheet has no column for it. Add it to the sheet and upload that again to have it analysed." })),
  };
}
/** The part of a question that states the fact. */
function factIn(question: string): string {
  const [first] = question.split(/(?<=[.;?!])\s+|[;:]\s+|,? (?:so )?(?:should|shall|may|can|do you|will you|what should|how should)\b/i);
  return (first ?? question).trim().replace(/[.,;:?]$/, "");
}

// ── Analyses that the text names ───────────────────────────────────────────
interface Named {
  words: RegExp;
  what: string;
  done: (spec: AnalysisSpec) => boolean;
}
const NAMED: Named[] = [
  { words: /\breceiver.operating|\bROC\b|area under the curve|youden/i, what: "ROC curve", done: (a) => a.type === "roc" || (a.type === "regression" && a.family === "logistic" && a.multivariable !== false) },
  { words: /\bcox\b|proportional.hazards?/i, what: "Cox regression", done: (a) => a.type === "regression" && a.family === "cox" },
  { words: /kaplan.?meier|log.?rank/i, what: "survival curves", done: (a) => a.type === "survival" },
  { words: /\b(spearman|kendall)|pearson(?!.{0,4}(chi|χ|x2))|(?<!class.)correlation (coefficient|analys)/i, what: "correlation", done: (a) => a.type === "correlation" },
  { words: /\bkappa\b|intra.?class|\bICC\b|bland.?altman|cronbach/i, what: "agreement or reliability", done: (a) => a.type === "agreement" || a.type === "diagnostic" },
  { words: /logistic regression/i, what: "logistic regression", done: (a) => a.type === "regression" && a.family === "logistic" },
  { words: /(linear|multiple) regression/i, what: "linear regression", done: (a) => a.type === "regression" && (a.family === "linear" || a.family === "logistic") },
  { words: /post.?hoc|tukey|dunn.?s|pair.?wise comparison/i, what: "comparison of each pair of groups", done: (a) => (a.type === "compare_groups" && (a.posthoc ?? "none") !== "none") || a.type === "paired" },
  { words: /repeated.measures|friedman|(?<!un)(?<!un.)paired.{0,12}t.?test|signed.rank|mcnemar/i, what: "comparison within the same patients", done: (a) => a.type === "paired" || a.type === "diagnostic" },
  { words: /sub.?group anal|stratified (anal|by)/i, what: "analysis in subgroups", done: (a) => (a.filter?.length ?? 0) > 0 || (a.type === "correlation" && a.by !== undefined) },
];

/** Analyses named in the text and nowhere in the plan. */
export function namedButAbsent(plan: AnalysisPlan, text: string): string[] {
  return NAMED.filter(({ words, done }) => words.test(text) && !plan.analyses.some(done)).map(({ what }) => what);
}

/** Notes for the extra request: what seems to be missing, in words for the model. */
export function gapNotes(plan: AnalysisPlan, context: PlanContext, text: string, explained: readonly LeftOut[]): string[] {
  const why = explained.map((e) => `${e.what} ${e.why}`).join("\n");
  const absent = namedButAbsent(plan, text).filter((what) => !NAMED.some((n) => n.what === what && n.words.test(why)));
  const covariates = covariatesNamed(plan, context, text);
  const doable = plan.questions.filter((q) => !q.multiple && !/^(codes|covariates|blanks|planned|ready|cutoffs)_/.test(q.id) && LEAVE.test(q.assumed) && /\b(compar|analys|subgroup|table|model|outcome|test|correlat)/i.test(`${q.question} ${q.assumed}`) && !/(patients?|rows?|values?|participants?|cases?|blanks?|missing)/i.test(q.assumed));
  return [
    ...absent.map((what) => `The text names this and no analysis does it: ${what}. Add it if the sheet can carry it, otherwise name it in "leftOut".`),
    ...covariates.map(({ model, names }) => `The text adjusts for ${names.join(", ")}, which the model "${model}" does not hold. Return its full list of predictors in "change" with exactly the covariates that the text names, if this is the model that the text means.`),
    ...doable.map((q) => `The question "${q.id}" assumes that something is left out. If the sheet can do it, add it and put the option that keeps it in "assumed": an unanswered question must not cost the resident an analysis.`),
  ];
}

const ADJUSTS = /adjust(ed|ing|ment)? (for|by)|covariates?|confounders?|controll(ed|ing) for|entered (in|as)|included (in the (model|multi|regression)|as)/i;
/** Columns that a sentence on adjustment names by their heading and that no adjusted model of the plan holds. */
function covariatesNamed(plan: AnalysisPlan, context: PlanContext, text: string): { model: string; names: string[] }[] {
  const models = plan.analyses.filter((a): a is Extract<AnalysisSpec, { type: "regression" }> => a.type === "regression" && a.multivariable !== false && a.predictors.length > 1);
  if (models.length === 0 || !namesModel(text)) return [];
  const made = new Map(plan.derivations.map((d) => [d.id, d.expression]));
  const held = new Set<string>();
  const hold = (id: string): void => {
    if (held.has(id)) return;
    held.add(id);
    for (const word of made.get(id)?.match(/[a-z][a-z0-9_]*/g) ?? []) hold(word);
  };
  models.forEach((m) => [m.outcome, m.time ?? m.outcome, ...m.predictors].forEach(hold));
  const plain = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const sentences = text.split(/(?<=[.;])\s+/).filter((s) => ADJUSTS.test(s)).map(plain);
  const heldNames = new Set([...context.columns, ...plan.derivations].filter((c) => held.has(c.id)).map((c) => plain(c.label)));
  const names = context.columns.filter((c) => !["id", "date", "text"].includes(c.kind) && !held.has(c.id) && c.label.trim().length > 2 && !heldNames.has(plain(c.label)) && sentences.some((s) => s.includes(plain(c.label)))).map((c) => `"${c.label}" (${c.id})`);
  return names.length === 0 ? [] : [{ model: models[0].id, names: names.slice(0, 8) }];
}

/** What is still absent when the plan is done and nobody has said why. */
export function unexplained(plan: AnalysisPlan, text: string, explained: readonly LeftOut[]): LeftOut[] {
  const why = explained.map((e) => `${e.what} ${e.why}`).join("\n");
  return namedButAbsent(plan, text)
    .filter((what) => !NAMED.some((n) => n.what === what && (n.words.test(why) || why.toLowerCase().includes(what.toLowerCase()))))
    .map((what) => ({ what: what[0].toUpperCase() + what.slice(1), why: "Your question or Methods name it, but this plan has no analysis of that kind." }));
}
