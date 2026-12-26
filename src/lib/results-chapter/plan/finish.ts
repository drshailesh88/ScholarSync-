/**
 * The last steps on a finished plan, all in code except one short request:
 * values that look impossible are kept and flagged, skewed measurements are
 * printed both ways when nobody said how, and settings that the Methods name
 * (backward selection, cut-offs from the sample, published values) are added.
 */
import { z } from "zod";
import { parseExpression, type Expr } from "../run/expression";
import type { AnalysisPlan, AnalysisSpec, Column, Derivation } from "../types";
import { toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";
import { columnsOf, type GivenAnswer } from "./questions";
import { analysisSchema, backwardSchema, derivationSchema, reviewPlan } from "./schema";

/** What was said about the study: the question with the Methods, and the resident's answers. */
export interface StudyText {
  text: string;
  answers?: readonly GivenAnswer[];
}

// ── Settings that the Methods or an answer name ────────────────────────────
/** Settings that are named in words and that the plan has nowhere, as short notes for the model. */
export function missingSettings(plan: AnalysisPlan, study: StudyText): string[] {
  const text = [study.text, ...(study.answers ?? []).map((a) => a.answer)].join("\n");
  const backward = /backward|stepwise/i.test(text) && plan.analyses.some((a) => a.type === "regression" && (a.family === "logistic" || a.family === "cox") && a.multivariable !== false && a.predictors.length > 1) && !plan.analyses.some((a) => a.type === "regression" && a.backward);
  const cut = /\b(median (value|split|cut|as)|(at|by|above|below|the) (the |its |their )?median\b|tertiles?|quartiles? of|(high|low)[^.]{0,60}\bmedian|(mean|average) ?(\+|±|plus|minus|-) ?\d? ?(SD|standard dev))/i.test(text) && !plan.derivations.some((d) => d.cut);
  const norm = /\b(norms?|normative|published (values?|data|mean|prevalence)|general population|reference population|one[- ]sample)\b/i.test(text) && !plan.analyses.some((a) => a.type === "describe" && a.norms);
  return [
    ...(backward ? ["The Methods or an answer mention stepwise or backward selection, and no model uses it."] : []),
    ...(cut ? ["The Methods or an answer mention the median, tertiles, quartiles or SDs of a measurement, and no category is made at the sample's own cut-off."] : []),
    ...(norm ? ["The Methods or an answer mention published or normative values, and no analysis compares the sample with them."] : []),
  ];
}

const SETTINGS = `Settings that the text mentions and the plan does not use. Add one only when the text really asks for it.
Backward or stepwise selection: return {"id": the logistic or cox model it is meant for, "backward": {"by": "p", "removeAbove": 0.1} or {"by": "aic"}} in "change", with the stated limit. The full model is printed beside the final one.
Groups cut at this sample's own median, tertiles, quartiles or SDs: a derivation whose expression is the measurement itself, with kind "ordinal", or "binary" for two groups, and "cut": {"at": "median" | "tertiles" | "quartiles" | "mean_sd", "sd": [cut-offs in SDs from the mean, for mean_sd only], "equal": "lower" | "upper"}; the groups have the values 1, 2, 3, lowest first. The median used to describe a measurement is not a cut-off.
Published values to compare the sample with: a describe analysis with "norms": {column id: {"value": number, "level": the level counted, for a category, "source": "as given"}}. The number must stand in the question, the Methods or an answer. Never supply one from memory.`;

/** What the extra request may also do about an analysis that the text names. */
const ABSENT = `An analysis that the text names, or that a question of the plan assumes away: add it whenever the sheet can carry it, as one table for all the items it covers. If the sheet cannot carry it, say so in "leftOut": {"what": the analysis in a few words, "why": the reason in a few words}.`;

/** The message for the extra request; the system text is the planner's own. `study` is the user text the plan was made from. */
export function buildSettingsPrompt(study: string, plan: AnalysisPlan, missing: readonly string[]): string {
  const { questions, ...rest } = plan;
  const asked = questions.filter((q) => missing.some((note) => note.includes(`"${q.id}"`)));
  return [
    study,
    `<finished_plan>\n${JSON.stringify({ ...rest, questions: asked })}\n</finished_plan>`,
    `<possible_gaps>\n${SETTINGS}\n${ABSENT}\n${missing.map((note) => `- ${note}`).join("\n")}\n</possible_gaps>`,
    `The plan in <finished_plan> stands. A program listed possible gaps in it; it cannot judge which of them matter, so you do. Return only what must be added, as one JSON object:
{"derivations": [new derivations], "analyses": [new analyses], "extend": [{"id": "id of an analysis in the plan", "variables": ["columns to add to its variables"]}], "change": [{"id": "id of a regression in the plan", "backward": {...}, "predictors": [the full list, only when a note above asks for it]}], "leftOut": [{"what", "why"}], "assumed": {"id of a question in the plan": "the option that now holds"}}
Each list may be empty, and all of them empty is a good answer when the plan is complete. Do not repeat anything the plan already has. Prefer "extend" to a new table. A result that no reader of this study would look for makes the chapter worse, not better. Follow every rule about ids, tests, sample size and headings given above. Nothing else in the reply.`,
  ].join("\n\n");
}

const additionsSchema = z.object({
  derivations: z.array(derivationSchema).default([]),
  analyses: z.array(analysisSchema).default([]),
  extend: z.array(z.object({ id: z.string(), variables: z.array(z.string()) })).default([]),
  change: z.array(z.object({ id: z.string(), backward: backwardSchema.optional().catch(undefined), predictors: z.array(z.string()).optional().catch(undefined) })).default([]).catch([]),
  leftOut: z.unknown().optional(),
  assumed: z.record(z.string(), z.string()).default({}).catch({}),
});

/** Adds what the model returned and keeps only what fits the data; the plan as it was is never harmed. */
export function addToPlan(plan: AnalysisPlan, reply: string, data: PlanData): { plan: AnalysisPlan; added: string[]; leftOut?: unknown } {
  const context = toContext(data);
  const read = additionsSchema.safeParse(jsonIn(reply));
  if (!read.success) return { plan, added: [] };
  const before = new Set(errorsOf(plan, context));
  const sound = (next: AnalysisPlan): boolean => errorsOf(next, context).every((e) => before.has(e));
  const known = new Set([...context.columns.map((c) => c.id), ...plan.derivations.map((d) => d.id)]);
  let now = plan;
  for (const d of read.data.derivations) {
    if (known.has(d.id)) continue;
    const next = { ...now, derivations: [...now.derivations, d] };
    if (sound(next)) now = next;
  }
  const added: string[] = [];
  for (const { id, backward, predictors } of read.data.change) {
    const change = (a: Regression): Regression => {
      const model = predictors && predictors.length > 0 ? withPredictors(a, [...new Set(predictors)]) : a;
      return backward ? withBackward(model, backward) : model;
    };
    const next = { ...now, analyses: now.analyses.map((a) => (a.id === id && a.type === "regression" ? change(a) : a)) };
    if (JSON.stringify(next) !== JSON.stringify(now) && sound(next)) {
      now = next;
      added.push(id);
    }
  }
  for (const { id, variables } of read.data.extend) {
    const next = { ...now, analyses: now.analyses.map((a) => (a.id === id && (a.type === "describe" || a.type === "compare_groups" || a.type === "correlation") ? { ...a, variables: [...new Set([...a.variables, ...variables])] } : a)) };
    if (JSON.stringify(next) !== JSON.stringify(now) && sound(next)) {
      now = next;
      added.push(id);
    }
  }
  for (const spec of read.data.analyses) {
    if (now.analyses.some((a) => a.id === spec.id)) continue;
    const next = { ...now, analyses: [...now.analyses, spec] };
    if (sound(next)) {
      now = next;
      added.push(spec.id);
    }
  }
  const used = new Set(now.analyses.flatMap(columnsOf));
  const fresh = new Set(read.data.derivations.map((d) => d.id));
  const needed = (id: string): boolean => used.has(id) || now.derivations.some((d) => d.id !== id && new RegExp(`\\b${id}\\b`).test(d.expression));
  // An assumption changes only when something was added that may carry it, and only to an answer on offer.
  const questions = now.questions.map((q) => (added.length > 0 && !q.multiple && q.options.includes(read.data.assumed[q.id]) ? { ...q, assumed: read.data.assumed[q.id] } : q));
  return { plan: { ...now, questions, derivations: now.derivations.filter((d) => known.has(d.id) || !fresh.has(d.id) || needed(d.id)) }, added, leftOut: read.data.leftOut };
}

type Regression = Extract<AnalysisSpec, { type: "regression" }>;
function withPredictors(spec: Regression, predictors: string[]): Regression {
  const reference = Object.fromEntries(Object.entries(spec.reference ?? {}).filter(([id]) => predictors.includes(id)));
  return { ...spec, predictors, reference, ...(spec.keep ? { keep: spec.keep.filter((id) => predictors.includes(id)) } : {}) };
}
function withBackward(spec: Regression, backward: NonNullable<Regression["backward"]>): Regression {
  // The reason may say that stepwise selection had to be left out, which is no longer so.
  const rationale = (spec.rationale ?? "").split(/(?<=[.;])\s+/).filter((s) => !/stepwise|backward/i.test(s)).join(" ");
  return { ...spec, backward, rationale: rationale || "The model with the selection that the Methods describe; the full model stands beside it." };
}

function errorsOf(plan: AnalysisPlan, context: PlanContext): string[] {
  return reviewPlan(plan, context).filter((i) => i.severity === "error").map((i) => i.message);
}
function jsonIn(reply: string): unknown {
  try {
    return JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    return undefined;
  }
}

// ── Values that look impossible ────────────────────────────────────────────
const MISSING_CODE = /^-?(9+|8+|9+8|7+)(\.0*)?$/;
export const REPEAT = "_checked";
const TWIN = "_recorded";
const SAID_SO = " (as recorded, including values that look impossible)";
const FLAG = " (all values as recorded, including some that look impossible)";
const WITHOUT = ", leaving out values that look impossible";
const KEEP = "Keep them as recorded, and repeat the analysis without them";
const LEAVES_OUT = /missing|blank|leav\w+ (them|it|these|out)|leave out|exclud|remov|delet|set aside/i;

/**
 * A value that looks impossible is the resident's to correct, not the plan's to
 * delete. Analyses use the values as recorded and say so in the title, and the
 * first analysis of each such measurement is repeated without them. What the
 * Methods or an answer told the plan to leave out stays left out.
 */
export function keepRecordedValues(written: AnalysisPlan, data: PlanData, study: StudyText): AnalysisPlan {
  let plan = written;
  const context = toContext(data);
  const columns = new Map(context.columns.map((c) => [c.id, c]));
  const known = [...context.columns, ...plan.derivations.map((d) => ({ ...d, present: context.n }))];
  const raw = new Map<string, string>();
  const twins: Derivation[] = [];
  const own = new Set<string>();
  for (const d of plan.derivations) {
    const source = d.kind === "continuous" ? blankedSource(d.expression, known) : undefined;
    const column = source === undefined ? undefined : columns.get(source);
    if (column && !toldToLeaveOut(column, study)) {
      // The resident chose to see both, and the plan that came back already uses the values as recorded.
      if (choseBoth(column, study) && plan.analyses.some((spec) => columnsOf(spec).includes(column.id))) own.add(column.id);
      else raw.set(d.id, column.id);
    } else if (d.kind === "continuous") {
      // A measurement made from a blanked one, such as a change, gets a twin made from the recorded values.
      const expression = [...raw].reduce((text, [id, recorded]) => text.replace(new RegExp(`\\b${id}\\b`, "g"), recorded), d.expression);
      if (expression === d.expression) continue;
      twins.push({ ...d, id: `${d.id}${TWIN}`, label: withoutCleaningNote(d.label), expression });
      raw.set(d.id, `${d.id}${TWIN}`);
    }
  }
  if (own.size > 0) plan = saySo(plan, own);
  if (raw.size === 0) return plan;
  const to = (id: string): string => raw.get(id) ?? id;
  const bare = (spec: AnalysisSpec): string => JSON.stringify({ ...spec, id: "", title: "", rationale: "", objective: "" });
  const there = new Set(plan.analyses.map(bare));
  const done = new Set<string>();
  // The plan may hold both versions already.
  const paired = (spec: AnalysisSpec): boolean => columnsOf(spec).some((id) => raw.has(id)) && there.has(bare(rename(spec, to)));
  for (const spec of plan.analyses.filter(paired)) columnsOf(spec).filter((id) => raw.has(id)).forEach((id) => done.add(id));
  const touched = (spec: AnalysisSpec): boolean => !paired(spec) && columnsOf(spec).some((id) => raw.has(id));
  const recorded = plan.analyses.map((spec) =>
    touched(spec) ? { ...rename(spec, to), title: `${spec.title}${FLAG}`, rationale: withoutCleaning(spec.rationale ?? "") } : spec,
  );
  const repeats: AnalysisSpec[] = [];
  for (const spec of plan.analyses.filter(touched).sort((a, b) => Number(a.type === "describe") - Number(b.type === "describe"))) {
    const mine = columnsOf(spec).filter((id) => raw.has(id) && !done.has(id));
    if (mine.length === 0) continue;
    mine.forEach((id) => done.add(id));
    const only = spec.type === "compare_groups" ? { ...spec, variables: spec.variables.filter((id) => raw.has(id)), tests: undefined } : spec.type === "describe" ? { ...spec, variables: mine } : spec;
    const { tests, ...rest } = only as typeof only & { tests?: unknown };
    void tests;
    repeats.push({ ...rest, id: `${spec.id}${REPEAT}`, title: `${spec.title}${WITHOUT}`, rationale: "The same analysis without the values that look impossible, to show whether the result rests on them." } as AnalysisSpec);
  }
  const shown = new Set([...recorded, ...repeats].flatMap(columnsOf));
  const derivations = [...plan.derivations, ...twins.filter((t) => shown.has(t.id) || twins.some((other) => other.expression.includes(t.id)))];
  const names = [...new Set(raw.values())].flatMap((id) => columns.get(id)?.label ?? []).map(plainWords);
  const questions = plan.questions.map((q) =>
    q.multiple || q.assumed === KEEP || !LEAVES_OUT.test(q.assumed) || !names.some((name) => ` ${plainWords(q.question)} `.includes(` ${name} `)) || !/impossible|not possible|cannot be|can't be|believable|implausible|not fit|\bup to\b|\breach|\bas low as\b|mean/i.test(q.question)
      ? q
      : { ...q, options: [KEEP, ...q.options.filter((o) => o !== KEEP)], assumed: KEEP },
  );
  const next = { ...plan, questions, derivations, analyses: [...recorded, ...repeats], ...(plan.primaryOutcome ? { primaryOutcome: to(plan.primaryOutcome) } : {}) };
  return errorsOf(next, context).length > errorsOf(plan, context).length ? plan : next;
}

/** Titles of analyses that hold recorded values the plan elsewhere leaves out say so. */
function saySo(plan: AnalysisPlan, sources: ReadonlySet<string>): AnalysisPlan {
  return {
    ...plan,
    analyses: plan.analyses.map((spec) =>
      columnsOf(spec).some((id) => sources.has(id)) && !/as recorded|impossible|implausible/i.test(spec.title) ? { ...spec, title: `${spec.title}${SAID_SO}` } : spec,
    ),
  };
}

function choseBoth(column: PlanColumn, { answers = [] }: StudyText): boolean {
  return answers.some(({ question, answer }) => answer === KEEP && ` ${plainWords(question)} `.includes(` ${plainWords(column.label)} `));
}

/** "Change in SBP (impossible value set to missing)" without the note, for the column that keeps the value. */
function withoutCleaningNote(label: string): string {
  const note = "[^(),;]*(?:missing|impossible|implausible|left out|leaving out|blank|exclud)[^(),;]*";
  return label.replace(new RegExp(`\\s*\\(${note}\\)`, "gi"), "").replace(new RegExp(`\\s*[,;]${note}`, "gi"), "").trim() || label;
}

/** True when the Methods or an answer say to leave out values of this column. */
function toldToLeaveOut(column: PlanColumn, { text, answers = [] }: StudyText): boolean {
  const name = ` ${plainWords(column.label)} `;
  const names = (words: string): boolean => ` ${plainWords(words)} `.includes(name);
  return (
    answers.some(({ question, answer }) => answer !== KEEP && LEAVES_OUT.test(answer) && names(`${question} ${answer}`)) ||
    text.split(/(?<=[.;])\s+/).some((s) => /outlier|implausible|impossible|out of range|(set|treated|regarded) (to|as) missing/i.test(s) && names(s))
  );
}

/** Puts a plan back as the model wrote it, so that a second round starts from the model's own draft. */
export function asDrafted(plan: AnalysisPlan, data: PlanData): AnalysisPlan {
  const context = toContext(data);
  const known = [...context.columns, ...plan.derivations.map((d) => ({ ...d, present: context.n }))];
  const blanked = new Map(plan.derivations.flatMap((d) => { const source = d.kind === "continuous" ? blankedSource(d.expression, known) : undefined; return source === undefined ? [] : [[source, d.id]]; }));
  for (const d of plan.derivations) if (d.id.endsWith(TWIN) && plan.derivations.some((x) => `${x.id}${TWIN}` === d.id)) blanked.set(d.id, d.id.slice(0, -TWIN.length));
  const to = (id: string): string => blanked.get(id) ?? id;
  return {
    ...plan,
    derivations: plan.derivations.filter((d) => !(d.id.endsWith(TWIN) && blanked.has(d.id))),
    ...(plan.primaryOutcome && plan.analyses.some((a) => a.title.endsWith(FLAG)) ? { primaryOutcome: to(plan.primaryOutcome) } : {}),
    analyses: plan.analyses
      .filter((spec) => !(spec.id.endsWith(REPEAT) && spec.title.endsWith(WITHOUT)))
      .map((spec) => (spec.title.endsWith(FLAG) ? { ...rename(spec, to), title: spec.title.slice(0, -FLAG.length) } : spec.title.endsWith(SAID_SO) ? { ...spec, title: spec.title.slice(0, -SAID_SO.length) } : spec))
      .map((spec) => ((spec.type === "describe" || spec.type === "compare_groups") && spec.summary === "both" ? { ...spec, summary: "auto" } : spec)),
  };
}

/** The reason given for an analysis, without the sentences on values that are no longer left out. */
function withoutCleaning(rationale: string): string {
  const kept = rationale.split(/(?<=[.;])\s+/).filter((s) => !/missing|impossible|implausible|entry error|typing error|blank|left out|leaving out|excluded|not recorded/i.test(s)).join(" ");
  return kept || "Uses the values as they were recorded.";
}

/** The column behind `if(x > limit, NA, x)`: a limit on size. A code for missing, a zero and "users only" are not mistakes of entry. */
function blankedSource(expression: string, columns: readonly PlanColumn[]): string | undefined {
  const tree = parsed(expression, columns);
  if (tree?.kind !== "call" || tree.fn !== "if" || tree.args[1].kind !== "na" || tree.args[2].kind !== "column") return undefined;
  const limits = (node: Expr): boolean => {
    if (node.kind !== "binary") return false;
    if (node.op === "or" || node.op === "and") return limits(node.left) && limits(node.right);
    if (![">", ">=", "<", "<="].includes(node.op) || node.left.kind !== "column" || node.right.kind !== "literal") return false;
    return Number(node.right.value) !== 0 && !MISSING_CODE.test(String(node.right.value));
  };
  return limits(tree.args[0]) ? tree.args[2].id : undefined;
}

function rename(spec: AnalysisSpec, to: (id: string) => string): AnalysisSpec {
  const many = (ids: readonly string[]): string[] => [...new Set(ids.map(to))];
  const keys = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).map(([id, value]) => [to(id), value]));
  const filter = spec.filter?.map((f) => ({ ...f, columnId: to(f.columnId) }));
  const base = { ...spec, ...(filter ? { filter } : {}) };
  switch (base.type) {
    case "describe": return { ...base, variables: many(base.variables) };
    case "compare_groups": return { ...base, group: to(base.group), variables: many(base.variables), ...(base.tests ? { tests: keys(base.tests) } : {}) };
    case "paired": return { ...base, measures: many(base.measures), ...(base.group ? { group: to(base.group) } : {}) };
    case "correlation": return { ...base, variables: many(base.variables), ...(base.with ? { with: many(base.with) } : {}) };
    case "regression": return { ...base, outcome: to(base.outcome), predictors: many(base.predictors), ...(base.time ? { time: to(base.time) } : {}), ...(base.keep ? { keep: many(base.keep) } : {}), ...(base.reference ? { reference: keys(base.reference) } : {}) };
    case "survival": return { ...base, time: to(base.time) };
    case "roc": return { ...base, markers: many(base.markers), ...(base.models ? { models: base.models.map((m) => ({ ...m, predictors: many(m.predictors) })) } : {}) };
    case "diagnostic": return base;
    case "agreement": return { ...base, raters: many(base.raters) };
  }
}

// ── How the thesis reports ─────────────────────────────────────────────────
/** "means" or "ranks" when an answer or the Methods settle it for the whole thesis, otherwise undefined. */
export function reportingStyle(study: StudyText): "means" | "ranks" | undefined {
  const about = (study.answers ?? []).filter((a) => /report|present|summar|described?\b/i.test(a.question) && /mean|median|measurement/i.test(`${a.question} ${a.answer}`));
  for (const { answer } of about) {
    if (/distribut|each (variable|measurement)|spread|normal/i.test(answer)) return undefined;
    const [mean, median] = [/\bmeans?\b/i.test(answer), /\bmedians?\b/i.test(answer)];
    if (mean !== median) return mean ? "means" : "ranks";
  }
  return undefined;
}

function saysHow({ text }: StudyText): boolean {
  return /\b(mean|median|standard deviation|interquartile|IQR)\b/i.test(text);
}

/** Nobody said means or medians: a table with a clearly skewed measurement prints both. */
function printBoth(plan: AnalysisPlan, data: PlanData): AnalysisPlan {
  const skewed = new Set(toContext(data).columns.filter(isSkewed).map((c) => c.id));
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => ((spec.type === "describe" || spec.type === "compare_groups") && (spec.summary ?? "auto") === "auto" && spec.variables.some((id) => skewed.has(id)) ? { ...spec, summary: "both" } : spec)),
  };
}
function isSkewed({ kind, min, median, max }: PlanColumn): boolean {
  if (kind !== "continuous" || min === undefined || median === undefined || max === undefined) return false;
  const [below, above] = [median - min, max - median];
  return Math.max(below, above) > 3 * Math.min(below, above);
}

/** A published value that stands nowhere in the question, the Methods or the answers was made up: it is taken out. */
export function dropInventedNorms(plan: AnalysisPlan, study: StudyText): AnalysisPlan {
  const text = [study.text, ...(study.answers ?? []).map((a) => a.answer)].join("\n").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const given = new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  const known = (value: number): boolean => [value, Math.abs(value), value * 100].some((v) => given.has(Number(v.toFixed(6))));
  return {
    ...plan,
    analyses: plan.analyses.flatMap((spec): AnalysisSpec[] => {
      if (spec.type !== "describe" || !spec.norms) return [spec];
      const { norms, ...rest } = spec;
      const kept = Object.entries(norms).filter(([, norm]) => known(norm.value));
      if (kept.length > 0) return [{ ...rest, norms: Object.fromEntries(kept) }];
      return rest.variables.length > 0 ? [rest] : [];
    }),
  };
}

/** Carries the answer on how to report into tables, tests and correlations that were left open or contradict it. */
export function followReporting(plan: AnalysisPlan, data: PlanData, study: StudyText): AnalysisPlan {
  const style = reportingStyle(study);
  if (!style) return saysHow(study) ? plan : printBoth(plan, data);
  const kinds = new Map([...toContext(data).columns, ...plan.derivations].map((c) => [c.id, c.kind]));
  return {
    ...plan,
    analyses: plan.analyses.map((spec): AnalysisSpec => {
      if (spec.type === "correlation") {
        const measured = [...spec.variables, ...(spec.with ?? [])].every((id) => kinds.get(id) === "continuous");
        return style === "ranks" ? { ...spec, method: spec.method === "kendall" ? "kendall" : "spearman" } : measured ? { ...spec, method: "pearson" } : spec;
      }
      if ((spec.type === "describe" || spec.type === "compare_groups") && spec.variables.some((id) => kinds.get(id) === "continuous") && (spec.summary ?? "auto") === "auto") {
        return { ...spec, summary: style === "means" ? "mean_sd" : "median_iqr" };
      }
      return spec;
    }),
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────
function parsed(expression: string, columns: readonly PlanColumn[]): Expr | undefined {
  const known: Column[] = columns.map((c) => ({ id: c.id, label: c.label, kind: c.kind, levels: c.levels, missing: 0, sourceIndex: 0 }));
  try {
    return parseExpression(expression, known);
  } catch {
    return undefined;
  }
}
function plainWords(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
