/**
 * Two safeguards applied to every plan, with or without AI: a ratio is never
 * taken against a nearly empty category, and unexplained codes are asked about.
 */
import { applyFilters, prepare } from "../run/prepare";
import type { AnalysisPlan, AnalysisSpec, Cell, Dataset } from "../types";
import { enteredAsNumber, isCategorical, toContext, type PlanColumn, type PlanData, type PlanLevel } from "./context";

/** Fewer patients than this in the reference category make every ratio against it unreliable. */
export const SMALL_REFERENCE = 5;

type Regression = Extract<AnalysisSpec, { type: "regression" }>;

/**
 * Moves the reference of a model off a category with too few patients, or with
 * no events or only events, and says so in the rationale. A reference that
 * `named` (the question, Methods and answers) asks for is kept, with a note.
 * Events can only be counted when `data` holds the rows.
 */
export function settleReferences(plan: AnalysisPlan, data: PlanData, named = ""): AnalysisPlan {
  const all = hasRows(data) ? prepare(data, plan).dataset : undefined;
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      if (spec.type !== "regression") return spec;
      const rows = all && inModel(all, spec);
      return settled(spec, new Map(toContext(rows ?? data).columns.map((c) => [c.id, c])), rows, named);
    }),
  };
}

function settled(spec: Regression, columns: Map<string, PlanColumn>, rows: Dataset | undefined, named: string): Regression {
  const reference = { ...spec.reference };
  const notes: string[] = [];
  const outcome = columns.get(spec.outcome);
  for (const id of spec.predictors) {
    const column = columns.get(id);
    if (!column || !isCategorical(column) || enteredAsNumber(column)) continue;
    const levels = (column.levels ?? []).filter((level) => level.count !== 0);
    if (levels.length < 2 || levels.some((level) => level.count === undefined)) continue;
    const at = Math.max(0, levels.findIndex((level) => String(level.value) === String(reference[id])));
    const fault = (level: PlanLevel): string | undefined => {
      if ((level.count ?? 0) < SMALL_REFERENCE) return `has fewer than ${SMALL_REFERENCE} patients`;
      const events = rows && outcome && eventsIn(rows, spec, outcome, id, level.value);
      if (!events) return undefined;
      if (events.yes === 0) return "has no patients with the outcome";
      return events.no === 0 && spec.family === "logistic" ? "has only patients with the outcome" : undefined;
    };
    const why = fault(levels[at]);
    if (!why) continue;
    if (reference[id] !== undefined && isNamed(named, column, levels[at])) {
      notes.push(`${column.label}: the reference category "${levels[at].label}" was kept as asked, although it ${why}, so ratios against it are unreliable.`);
      continue;
    }
    // The next category up the order; for unordered ones, the largest.
    const others = column.kind === "nominal"
      ? levels.filter((_, i) => i !== at).sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      : [...levels.slice(at + 1), ...levels.slice(0, at).reverse()];
    const next = others.find((level) => !fault(level));
    if (!next) {
      notes.push(`${column.label}: every category is thin, so ratios for it are unreliable.`);
      continue;
    }
    reference[id] = next.value;
    notes.push(`${column.label}: compared with "${next.label}", because "${levels[at].label}" ${why}.`);
  }
  if (notes.length === 0) return spec;
  return { ...spec, reference, rationale: [spec.rationale, ...notes].filter(Boolean).join(" ") };
}

function inModel(data: Dataset, spec: Regression): Dataset {
  try {
    return applyFilters(data, spec.filter);
  } catch {
    // A filter that cannot be read is reported by the checks; count everyone here.
    return data;
  }
}

function eventsIn(data: Dataset, spec: Regression, outcome: PlanColumn, id: string, level: Cell): { yes: number; no: number } | undefined {
  const values = outcome.levels ?? [];
  if (spec.family === "linear" || values.length !== 2) return undefined;
  const count = (value: Cell): number => data.rows.filter((row) => String(row[id]) === String(level) && String(row[spec.outcome]) === String(value)).length;
  return { yes: count(values[1].value), no: count(values[0].value) };
}

/** The text sets this category as the reference: "reference: stage I", "compared with never smokers". */
function isNamed(text: string, column: PlanColumn, level: PlanLevel): boolean {
  const mentions = (sentence: string, label: string): boolean => label.trim().length > 1 && sentence.includes(label.trim().toLowerCase());
  return text
    .toLowerCase()
    .split(/[.;\n]+/)
    .some((sentence) => /\breferen(ce|t)\b|\bbaseline category\b|compared (with|to)|\bversus\b|\bvs\b/.test(sentence) && (mentions(sentence, level.label) || (/referen/.test(sentence) && mentions(sentence, column.label))));
}

/** Asks what the codes of a grouping mean when the sheet gives only numbers. The groups are compared all the same. */
export function withCodeQuestions(plan: AnalysisPlan, data: PlanData): AnalysisPlan {
  const columns = new Map(toContext(data).columns.map((c) => [c.id, c]));
  const groups = new Set(plan.analyses.flatMap((spec) => ("group" in spec && spec.group !== undefined ? [spec.group] : [])));
  const questions = [...plan.questions];
  for (const id of groups) {
    const column = columns.get(id);
    const levels = column?.levels ?? [];
    if (!column || levels.length < 2 || !levels.every((level) => /^(code\s*)?\d+$/i.test(level.label.trim()))) continue;
    const asked = questions.some((q) => /code|mean|stand/i.test(q.question) && (q.question.includes(column.label) || q.question.includes(column.id)));
    if (asked) continue;
    const [a, b] = levels;
    const names = levels.map((level) => `"${column.label} = ${String(level.value)}"`);
    questions.push({
      id: `codes_${id}`,
      question: `What do the codes ${levels.map((level) => String(level.value)).join(", ")} in "${column.label}" stand for?`,
      options: levels.length === 2
        ? [`${String(a.value)} = comparison group, ${String(b.value)} = group of interest`, `${String(a.value)} = group of interest, ${String(b.value)} = comparison group`, "They mean something else"]
        : ["I will name each group"],
      assumed: `The groups are compared as ${names.join(", ")} until they are named.`,
    });
  }
  return { ...plan, questions };
}

function hasRows(data: PlanData): data is Dataset {
  return "rows" in data && Array.isArray(data.rows);
}
