/**
 * Cut-offs that the Methods take from a ROC curve without giving the number.
 * The planner cannot know it, so its formula holds a stand-in; the number
 * itself is worked out where the rows are, by the same analysis that prints
 * the curve. Until then the question says that a stand-in is used.
 */
import { applyFilters, prepare } from "../run/prepare";
import type { Expr } from "../run/expression";
import { rocAnalysis, type CutoffPerformance, type Direction } from "../stats/roc";
import type { AnalysisOutput, AnalysisPlan, AnalysisSpec, Dataset, Derivation } from "../types";
import { isCategorical, toContext, type PlanColumn, type PlanContext } from "./context";
import { formulas, walk } from "./possible";
import { columnsOf, type GivenAnswer, type PlanQuestion } from "./questions";

export const ROC_CUTS = "cutoffs_roc";
const USE_THEM = "Use the cut-offs from the ROC curves";
const OWN_NUMBERS = "I will type the cut-offs myself";

type Roc = Extract<AnalysisSpec, { type: "roc" }>;
export interface StandIn {
  derivation: Derivation;
  marker: PlanColumn;
  number: number;
  roc?: Roc;
}

const RULE = /\broc\b|receiver.operating|youden/i;
const CUT = /cut.?off|cut.?point|threshold|cut.?value/i;

/** The Methods or an answer take a cut-off from a ROC curve. */
export function namesRocCut(text: string): boolean {
  return RULE.test(text) && text.split(/(?<=[.;])\s+/).some((s, i, all) => CUT.test(s) && RULE.test([all[i - 1], s, all[i + 1]].join(" ")));
}

/** Groups cut at a number that nobody gave, while the text says it comes from a ROC curve. */
export function standIns(plan: AnalysisPlan, context: PlanContext, text: string): StandIn[] {
  if (!namesRocCut(text)) return [];
  const given = numbersIn(text);
  const columns = new Map(context.columns.map((c) => [c.id, c]));
  const trees = formulas(plan, context);
  const rocs = plan.analyses.filter((spec): spec is Roc => spec.type === "roc");
  return plan.derivations.flatMap((d) => {
    const tree = trees.get(d.id);
    const cut = tree && isCategorical(d) && !d.cut ? onlyCut(tree) : undefined;
    const marker = cut && columns.get(cut.id);
    if (!cut || marker?.kind !== "continuous" || given.has(cut.number) || numbersIn(marker.label).has(cut.number)) return [];
    const mine = rocs.filter((spec) => spec.markers.includes(marker.id));
    const isMedian = marker.median !== undefined && Math.abs(marker.median - cut.number) <= 0.005 * Math.abs(marker.median);
    if (mine.length === 0 && !isMedian) return [];
    return [{ derivation: d, marker, number: cut.number, roc: mine.find((spec) => spec.outcome === plan.primaryOutcome) ?? mine[0] }];
  });
}

/** The one number a formula compares one measurement with. */
function onlyCut(tree: Expr): { id: string; number: number } | undefined {
  const cuts: { id: string; number: number }[] = [];
  walk(tree, (node) => {
    if (node.kind !== "binary" || !["<", "<=", ">", ">="].includes(node.op)) return;
    if (node.left.kind === "column" && node.right.kind === "literal") cuts.push({ id: node.left.id, number: Number(node.right.value) });
    else cuts.push({ id: "", number: NaN });
  });
  return cuts.length === 1 && cuts[0].id !== "" ? cuts[0] : undefined;
}

export function numbersIn(text: string): Set<number> {
  return new Set((text.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
}

/** One question for all of them; the planner's own question about the same cut-offs goes. */
export function askCutoffs(plan: AnalysisPlan, context: PlanContext, text: string, answers: readonly GivenAnswer[] = []): AnalysisPlan {
  const found = standIns(plan, context, text);
  if (found.length === 0 || answers.some((a) => CUT.test(a.question))) return plan;
  const names = found.map((f) => `"${f.marker.label}"`).join(", ");
  return withQuestion(plan, found, {
    id: ROC_CUTS,
    question: `Your Methods take the cut-off${found.length > 1 ? "s" : ""} of ${names} from a ROC curve and give no number, so the plan holds a stand-in (${found.map((f) => f.number).join(", ")}) until the curve is drawn. Which should be used?`,
    options: [USE_THEM, OWN_NUMBERS],
    assumed: USE_THEM,
  });
}

function withQuestion(plan: AnalysisPlan, found: readonly StandIn[], question: PlanQuestion): AnalysisPlan {
  const own = (q: PlanQuestion): boolean => q.id === ROC_CUTS || (CUT.test(q.question) && !q.id.startsWith("codes_") && found.some((f) => q.question.toLowerCase().includes(f.marker.label.toLowerCase())));
  const at = plan.questions.findIndex(own);
  const rest = plan.questions.filter((q) => !own(q));
  const place = at < 0 ? rest.filter((q) => q.id.startsWith("codes_")).length : Math.min(at, rest.length);
  return { ...plan, questions: [...rest.slice(0, place), question, ...rest.slice(place)] };
}

/** Puts the cut-off with the highest Youden index, from the plan's own ROC analysis, in place of each stand-in. */
export function fillCutoffs(plan: AnalysisPlan, dataset: Dataset, text: string, answers: readonly GivenAnswer[] = []): AnalysisPlan {
  const context = toContext(dataset);
  const found = standIns(plan, context, text);
  if (found.length === 0) return plan;
  const whole = prepare(dataset, plan).dataset;
  const filled: { from: StandIn; number: number; outcome: string }[] = [];
  let next = plan;
  for (const from of found) {
    if (!from.roc) continue;
    const result = rocAnalysis(applyFilters(whole, from.roc.filter), { outcome: from.roc.outcome, marker: from.marker.id, cutoff: "youden" });
    const best = result.status === "ok" ? (result.details.cutoff as CutoffPerformance | null) : null;
    if (!best) continue;
    const direction = result.details.direction as Direction;
    const outcome = whole.columns.find((c) => c.id === from.roc?.outcome)?.label ?? from.roc.outcome;
    const number = shortest(best);
    filled.push({ from, number, outcome });
    next = withNumber(next, from, number, direction);
  }
  if (filled.length === 0 || (answers.some((a) => CUT.test(a.question)) && !plan.questions.some((q) => q.id === ROC_CUTS && !answers.some((a) => a.question === q.question)))) return next;
  const list = filled.map(({ from, number }) => `"${from.marker.label}" ${number}`).join(", ");
  return withQuestion(next, found, {
    id: ROC_CUTS,
    question: `Your Methods take the cut-off${filled.length > 1 ? "s" : ""} from a ROC curve and give no number. Against "${filled[0].outcome}", the curve${filled.length > 1 ? "s" : ""} from this sheet give${filled.length > 1 ? "" : "s"} ${list}. Which should be used?`,
    options: [USE_THEM, OWN_NUMBERS],
    assumed: USE_THEM,
  });
}

/** The shortest number, of two decimals or more where they are needed, that divides these patients in the same way. The threshold lies half-way to the next value. */
function shortest({ observed, threshold }: CutoffPerformance): number {
  if (!Number.isFinite(threshold)) return observed;
  for (let digits = 0; digits < 8; digits++) {
    if (Number(observed.toFixed(digits)) === observed) return observed;
    const short = Number(threshold.toFixed(digits));
    if (digits >= 2 && Math.abs(short - threshold) < Math.abs(observed - threshold)) return short;
  }
  return observed;
}

/** On the curve "positive" is at or above the cut-off, or at or below it when low values mean the outcome. */
function withNumber(plan: AnalysisPlan, { derivation, number }: StandIn, now: number, direction: Direction): AnalysisPlan {
  const high = direction === "higher";
  const was = String(number).replace(".", "\\.");
  const operator = (op: string, signs: boolean): string => (op.startsWith(">") || op === "≥" ? (high ? (signs ? "≥" : ">=") : ">") : high ? "<" : signs ? "≤" : "<=");
  const reworded = (text: string): string =>
    text
      .replace(new RegExp(`\\([^()]*\\b(?:median|provisional|stand-?in|for now)\\b[^()]*\\)`, "gi"), `(ROC cut-off ${now})`)
      .replace(new RegExp(`(>=|<=|>|<|≥|≤)(\\s*)${was}(?![\\d.]*\\d)`, "g"), (_, op: string, gap: string) => `${operator(op, true)}${gap}${now}`)
      .replace(new RegExp(`(?<![\\d.])${was}(?!\\d|\\.\\d)`, "g"), String(now));
  const settled = (text: string): string => reworded(text).split(/(?<=[.;])\s+/).filter((s) => !/\b(provisional|stand-?in|for now|until)\b|\bmedian\b.*\bcut|\bcut.*\bmedian\b/i.test(s)).join(" ");
  const expression = derivation.expression.replace(new RegExp(`(>=|<=|>|<)(\\s*)${was}(?!\\d|\\.\\d)`, "g"), (_, op: string, gap: string) => `${operator(op, false)}${gap}${now}`);
  return {
    ...plan,
    derivations: plan.derivations.map((d) => (d.id === derivation.id ? { ...d, expression, label: reworded(d.label), ...(d.levels ? { levels: d.levels.map((l) => ({ ...l, label: reworded(l.label) })) } : {}) } : d)),
    analyses: plan.analyses.map((spec) => (columnsOf(spec).includes(derivation.id) ? { ...spec, title: reworded(spec.title), ...(spec.rationale ? { rationale: settled(spec.rationale) } : {}) } : spec)),
  };
}

/** A cut-off that the ROC curve of these same patients gave, and the new columns made with it. */
export interface RocCut {
  marker: string;
  /** What the curve was drawn against; unknown once the curve is no longer in the plan. */
  outcome?: string;
  number: number;
  derivations: string[];
}

/**
 * Found from the results, so that the chapter can warn about it. `text` is the
 * question with the Methods: a number they fix beforehand owes nothing to the
 * curve, even when the curve happens to give the same one.
 */
export function cutsFromRoc(plan: AnalysisPlan, dataset: Dataset, outputs: readonly Pick<AnalysisOutput, "spec" | "results">[], text = ""): RocCut[] {
  const context = toContext(dataset);
  const label = (id: string): string => [...context.columns, ...plan.derivations].find((c) => c.id === id)?.label ?? id;
  const fixed = namesRocCut(text) ? new Set<number>() : numbersIn(text);
  const curves = outputs.flatMap(({ spec, results }) => {
    if (spec.type !== "roc" || typeof spec.cutoff === "number") return [];
    return results.flatMap(({ key, result }) => {
      const best = result.status === "ok" ? (result.details.cutoff as CutoffPerformance | null | undefined) : null;
      return best ? [{ marker: key, number: shortest(best), outcome: label(spec.outcome) }] : [];
    });
  });
  // The question about them still names the numbers when the curve itself has been taken out of the plan.
  const asked = plan.questions.find((q) => q.id === ROC_CUTS && !/stand-in/.test(q.question))?.question ?? "";
  const found = new Map<string, RocCut>();
  for (const [id, tree] of formulas(plan, context)) {
    const derivation = plan.derivations.find((d) => d.id === id);
    const named = [derivation?.label, ...(derivation?.levels ?? []).map((l) => l.label)].join(" ").match(/\bROC cut-off (\d+(?:\.\d+)?)/);
    walk(tree, (node) => {
      if (node.kind !== "binary" || !["<", "<=", ">", ">="].includes(node.op)) return;
      const [column, value] = node.left.kind === "column" ? [node.left, node.right] : [node.right, node.left];
      if (column.kind !== "column" || value.kind !== "literal") return;
      const number = Number(value.value);
      const curve = curves.find((c) => c.marker === column.id && c.number === number);
      if (fixed.has(number) || (!curve && Number(named?.[1]) !== number && !asked.includes(`"${label(column.id)}" ${number}`))) return;
      const key = `${column.id} ${number}`;
      const cut = found.get(key) ?? { marker: label(column.id), ...(curve ? { outcome: curve.outcome } : {}), number, derivations: [] };
      if (!cut.derivations.includes(id)) cut.derivations.push(id);
      found.set(key, cut);
    });
  }
  return [...found.values()];
}
