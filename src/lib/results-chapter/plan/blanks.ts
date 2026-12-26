/**
 * A blank is not an answer. A new column that turns one into a category ("No",
 * "0", a group) moves patients nobody asked, or whose value was never written
 * down, into a result. Found here from the formula and the column counts alone,
 * so it works without patient rows.
 */
import { SMALL_CELL } from "../ingest/profile";
import type { AnalysisPlan, AnalysisSpec, Derivation } from "../types";
import { columnsUsed, type Expr } from "../run/expression";
import { isCategorical, toContext, type PlanColumn, type PlanContext, type PlanData, type PlanLevel } from "./context";
import { ANY, formulas, possibleValues, walk, type Possible } from "./possible";
import { NOT_SURE, columnsOf, type GivenAnswer, type PlanQuestion } from "./questions";

export const BLANKS = "blanks_";
export const LEAVE_BLANKS = "Leave them out";
export const BLANK_IS_THAT = "Yes, a blank means that";
const BLANK_OUT = "No, leave these patients out";

interface Finding {
  derivation: Derivation;
  /** The columns whose blanks are counted. */
  columns: PlanColumn[];
  /** The category they are put in. */
  as: string;
  /** "out": the blanks are left out. "kept": the sheet has no other way to say "no", so the plan reads a blank as that. */
  verdict: "out" | "kept";
  /** The column holds nothing but one other column. */
  same?: string;
  /** The blank belongs to people who were not asked. */
  gate?: true;
  expression: string;
}

const NEGATIVE = /^(0|n|no|none|nil|never|negative|neg|absent|not .+|without .+|no .+|false)$/i;
/** "CT done", "Follow-up recorded": the new column is about whether something was written down, and says so. */
const ABOUT_RECORDS = /\b(record\w*|available|availability|done|performed|taken|measured|samples?|entry|entries|blank|missing|absent|known|attended|returned|tested|not (asked|applicable|assessed))\b/i;
/** What a person was asked about first; without it the next question was not put. */
const ASKED_FIRST = /know|aware|heard|asked|understand|familiar/i;

/** Blanks that a new column of this plan counts as an answer. */
export function countedBlanks(plan: AnalysisPlan, context: PlanContext): Finding[] {
  // A new column that only picks rows, or serves another, is no result by itself; the formula of the other holds it.
  const used = new Set(plan.analyses.flatMap((spec) => columnsOf({ ...spec, filter: undefined })));
  const trees = formulas(plan, context);
  const columns = new Map(context.columns.map((c) => [c.id, c]));
  return plan.derivations.flatMap((d) => {
    const tree = trees.get(d.id);
    if (!tree || !used.has(d.id) || !isCategorical(d)) return [];
    const found = explicit(d, tree, columns, context.n) ?? unasked(d, tree, columns, context.n);
    return found ? [found] : [];
  });
}

/** The formula names the blank itself: is_missing(x) or coalesce(x, 0). */
function explicit(d: Derivation, tree: Expr, columns: ReadonlyMap<string, PlanColumn>, n: number): Finding | undefined {
  const named = new Set<string>();
  let readsValue = false;
  const visit = (node: Expr, inMissing: boolean): void => {
    if (node.kind === "column" && named.has(node.id) && !inMissing) readsValue = true;
    if (node.kind === "unary") visit(node.arg, inMissing);
    if (node.kind === "binary") [node.left, node.right].forEach((side) => visit(side, inMissing));
    if (node.kind === "call") node.args.forEach((arg) => visit(arg, inMissing || node.fn === "missing"));
  };
  walk(tree, (node) => {
    if (node.kind !== "call" || (node.fn !== "missing" && !(node.fn === "coalesce" && node.args.at(-1)?.kind === "literal"))) return;
    node.args.flatMap(columnsUsed).filter((id) => gaps(columns.get(id), n) > 0).forEach((id) => named.add(id));
  });
  if (named.size === 0 || !answersFromNothing(tree)) return undefined;
  visit(tree, false);
  const about = [...named].flatMap((id) => columns.get(id) ?? []);
  const blank = new Map(about.map((c) => [c.id, null]));
  // What another column settles by itself would be so without any mention of the blank.
  const settled = possibleValues(unhandled(tree), blank);
  const whenBlank = answersIn(possibleValues(tree, blank)).filter((v) => !settled.has(v));
  if (whenBlank.length === 0) return undefined;
  const whenRecorded = new Set<Possible>();
  for (const c of about) for (const value of recorded(c)) possibleValues(tree, new Map(value === ANY ? [] : [[c.id, value]])).forEach((v) => whenRecorded.add(v));
  const own = whenBlank.filter((v) => !whenRecorded.has(v));
  const merged = whenBlank.filter((v) => whenRecorded.has(v));
  // A category of its own that says what it is misleads nobody.
  if (merged.length === 0 && own.every((v) => ABOUT_RECORDS.test(labelOf(d, v)))) return undefined;
  if (!readsValue && ABOUT_RECORDS.test([d.label, ...(d.levels ?? []).map((l) => l.label)].join(" "))) return undefined;
  // A "no" that was written down once beside a hundred blanks does not show that the others were left open.
  const saysNo = (c: PlanColumn): boolean => {
    const no = seen(c).filter((l) => NEGATIVE.test(String(l.value)) || NEGATIVE.test(l.label.trim())).reduce((sum, l) => sum + (l.count ?? 0), 0);
    return no >= Math.max(1, 0.1 * gaps(c, n));
  };
  const canSayNo = about.some((c) => saysNo(c) || (c.kind === "continuous" && (c.min ?? 1) <= 0));
  const twoAnswers = merged.length > 0 && about.some((c) => c.kind === "binary" && seen(c).length > 1 && seen(c).every((l) => (l.count ?? 0) >= 0.1 * gaps(c, n)));
  const as = labelOf(d, merged[0] ?? own[0]);
  const all = about.map((c) => `is_missing(${c.id})`).join(" and ");
  // Known answers in the other columns still count: "any day with delirium" stays yes when a later day is blank.
  const plain = withoutDefaults(d.expression);
  const alone = about.every((c) => possibleIn(plain, d, c.id, columns));
  const expression = /\bcoalesce\(/.test(d.expression) && !/missing\(/.test(d.expression) && plain !== d.expression && alone ? plain : `if(${all}, NA, ${d.expression})`;
  return { derivation: d, columns: about, as, verdict: canSayNo || twoAnswers ? "out" : "kept", expression };
}

/**
 * A rule for blanks that looks further in another column ("the ratio, or the
 * level when there is no ratio") counts no blank. One that gives an answer
 * with nothing recorded anywhere does.
 */
function answersFromNothing(tree: Expr): boolean {
  const none = new Map(columnsUsed(tree).map((id) => [id, null]));
  const onBlanks = (node: Expr): boolean => {
    let found = false;
    walk(node, (e) => { if (e.kind === "call" && (e.fn === "missing" || (e.fn === "coalesce" && e.args.at(-1)?.kind === "literal"))) found = true; });
    return found;
  };
  let some = false;
  const visit = (node: Expr): void => {
    if (some || !onBlanks(node)) return;
    const choice = node.kind === "call" && node.fn === "if";
    const own = choice ? onBlanks(node.args[0]) : node.kind !== "call" || node.fn !== "missing";
    if (own && answersIn(possibleValues(node, none)).length > 0) { some = true; return; }
    if (node.kind === "unary") visit(node.arg);
    if (node.kind === "binary") [node.left, node.right].forEach(visit);
    if (node.kind === "call") (choice ? node.args.slice(1) : node.args).forEach(visit);
  };
  visit(tree);
  return some;
}

/** The formula as if it had no rule for blanks. */
function unhandled(e: Expr): Expr {
  if (e.kind === "unary") return { ...e, arg: unhandled(e.arg) };
  if (e.kind === "binary") return { ...e, left: unhandled(e.left), right: unhandled(e.right) };
  if (e.kind !== "call") return e;
  if (e.fn === "missing") return { kind: "na", type: "boolean" };
  const args = e.args.map(unhandled);
  return { ...e, args: e.fn === "coalesce" ? args.filter((arg) => arg.kind !== "literal") : args };
}

/** True when the formula without its stand-ins still gives answers for a row in which only this column is blank. */
function possibleIn(plain: string, d: Derivation, id: string, columns: ReadonlyMap<string, PlanColumn>): boolean {
  const context: PlanContext = { n: 1, columns: [...columns.values()] };
  const again = formulas({ question: "", design: "other", analyses: [], questions: [], derivations: [{ ...d, expression: plain }] }, context).get(d.id);
  return again !== undefined && answersIn(possibleValues(again, new Map([[id, null]]))).length > 0;
}

/** `coalesce(day1, 1)` → `day1`. */
function withoutDefaults(expression: string): string {
  return expression.replace(/\bcoalesce\(\s*([a-z][a-z0-9_]*)\s*,\s*(?:-?[\d.]+|"[^"]*"|'[^']*')\s*\)/g, "$1");
}

/** `if(knows == 0, 0, does)`: the second question was never put to those who answered the first with no. */
function unasked(d: Derivation, tree: Expr, columns: ReadonlyMap<string, PlanColumn>, n: number): Finding | undefined {
  const ids = columnsUsed(tree);
  for (const id of ids) {
    const x = columns.get(id);
    if (!x || !isCategorical(x) || x.kind === "nominal" || gaps(x, n) === 0) continue;
    for (const [gateId, value] of comparedWith(tree)) {
      const gate = columns.get(gateId);
      const level = gate?.levels?.find((l) => String(l.value) === String(value));
      if (!gate || gateId === id || !level || gaps(x, n) < 0.8 * (level.count ?? Infinity)) continue;
      const others = seen(gate).filter((l) => l !== level).map((l) => l.value);
      if (others.length === 0) continue;
      const closed = answersIn(possibleValues(tree, new Map([[gateId, level.value], [id, null]])));
      const open = others.flatMap((o) => answersIn(possibleValues(tree, new Map([[gateId, o], [id, null]]))));
      if (closed.length !== 1 || open.length > 0) continue;
      const given = others.flatMap((o) => recorded(x).flatMap((v) => [...possibleValues(tree, new Map<string, string | number | null>([[gateId, o], ...(v === ANY ? [] : [[id, v] as const])]))]));
      if (!given.includes(closed[0])) continue;
      // Late pneumonia is ruled out for someone without pneumonia: that is known, not unasked.
      if (!ASKED_FIRST.test(`${gate.label} ${gate.id}`) && wordsOf(gate).some((word) => wordsOf(x).includes(word))) continue;
      const same = recorded(x).every((v) => v !== ANY && others.every((o) => { const out = [...possibleValues(tree, new Map([[gateId, o], [id, v]]))]; return out.length === 1 && String(out[0]) === String(v); }));
      return { derivation: d, columns: [x], as: labelOf(d, closed[0]), verdict: "out", expression: `if(is_missing(${id}), NA, ${d.expression})`, gate: true, ...(same ? { same: id } : {}) };
    }
  }
  return undefined;
}

function comparedWith(tree: Expr): [string, string | number][] {
  const out: [string, string | number][] = [];
  walk(tree, (node) => {
    if (node.kind !== "binary" || node.op !== "==") return;
    const [column, value] = node.left.kind === "column" ? [node.left, node.right] : [node.right, node.left];
    if (column.kind === "column" && value.kind === "literal" && typeof value.value !== "boolean") out.push([column.id, value.value]);
  });
  return out;
}
const gaps = (column: PlanColumn | undefined, n: number): number => (column ? n - column.present : 0);
/** Categories that patients really have. A profile hides counts of one or two, and none; the number of different values tells which. */
function seen(c: PlanColumn): PlanLevel[] {
  const some = (c.levels ?? []).filter((l) => l.count !== 0);
  const sure = some.filter((l) => (l.count ?? SMALL_CELL) >= SMALL_CELL);
  return c.distinct !== undefined && sure.length >= c.distinct ? sure : some;
}
const recorded = (c: PlanColumn): (string | number | typeof ANY)[] => (c.levels?.length ? seen(c).map((l) => l.value) : [ANY]);
const answersIn = (set: Set<Possible>): (string | number)[] => [...set].filter((v): v is string | number => typeof v === "string" || typeof v === "number");
const wordsOf = (c: PlanColumn): string[] => `${c.label} ${c.id}`.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !["pre", "post", "the", "and", "for", "with", "yes", "not"].includes(w));
function labelOf(d: Derivation, value: Possible): string {
  return d.levels?.find((l) => String(l.value) === String(value))?.label ?? (d.kind === "binary" ? (Number(value) === 1 ? "Yes" : "No") : String(value));
}

// ── What the plan does about it ────────────────────────────────────────────
/** Leaves the blanks out, or keeps the plan's reading where nothing else can be meant, and asks. An answer already given is followed. */
export function leaveBlanksOut(written: AnalysisPlan, data: PlanData, answers: readonly GivenAnswer[] = [], draft?: AnalysisPlan): AnalysisPlan {
  const context = toContext(data);
  const found = countedBlanks(written, context);
  if (found.length === 0) return written;
  const isAbout = (q: PlanQuestion, f: Finding): boolean => concerns(`${q.question} ${between(q.question, context.columns)}`, f);
  const said = (f: Finding): "out" | "kept" | undefined => {
    const about = answers.filter((a) => ON_BLANKS.test(a.question) && f.columns.some((c) => names(a.question, c)));
    if (about.some((a) => LEFT_OUT.test(a.answer))) return "out";
    if (f.gate && answers.some((a) => /\basked (only|of)\b/i.test(a.question) && /count\w*[^.]{0,30} as\b/i.test(a.answer))) return "kept";
    return about.some((a) => a.answer.trim() !== "" && a.answer !== NOT_SURE) ? "kept" : undefined;
  };
  // The planner asks about several columns at once: what must be kept for one of them holds for all.
  const sets = written.questions.filter((q) => found.some((f) => f.verdict === "kept" && isAbout(q, f)));
  // The plan holds the same categories without the blanks as well: then it does not take a blank for an answer itself.
  const twins = sameWithoutBlanks(written, context, found);
  // The first plan left them out and no answer says otherwise: a revision does not turn them into an answer.
  const before = new Set(draft ? countedBlanks({ ...draft, analyses: written.analyses }, context).map((f) => f.derivation.id) : []);
  const wereOut = (f: Finding): boolean => draft !== undefined && !before.has(f.derivation.id) && draft.derivations.some((d) => d.id === f.derivation.id);
  const verdicts = found.map((f) => ({ ...f, answered: said(f), verdict: said(f) ?? (wereOut(f) || twins.has(f.derivation.id) ? "out" as const : sets.some((q) => isAbout(q, f)) ? "kept" as const : f.verdict) }));
  const out = verdicts.filter((f) => f.verdict === "out");
  // The planner asks it already, on the same assumption.
  const asked = (f: Finding): boolean => written.questions.some((q) => isAbout(q, f) && (f.verdict === "kept" || LEFT_OUT.test(q.assumed)));
  const open = verdicts.filter((f) => f.answered === undefined && !asked(f));
  const formula = new Map(out.map((f) => [f.derivation.id, f.expression]));
  const questions = [
    ...ask(open.filter((f) => f.verdict === "out"), context.n, "out"),
    ...ask(open.filter((f) => f.verdict === "kept"), context.n, "kept"),
  ];
  // The planner's own question on the same blanks would stand beside a plan that no longer does what it assumed.
  const doubled = (q: PlanQuestion): boolean => !answers.some((a) => a.question === q.question) && open.some((f) => f.verdict === "out" && isAbout(q, f));
  const counted = (q: PlanQuestion): PlanQuestion => {
    const about = [...new Map(found.filter((f) => isAbout(q, f)).flatMap((f) => f.columns).map((c) => [c.id, c])).values()].filter((c) => names(q.question, c));
    if (about.length === 0 || about.some((c) => q.question.includes(String(gaps(c, context.n)))) || answers.some((a) => a.question === q.question)) return q;
    return { ...q, question: `${q.question.trim()} (Blank: ${about.slice(0, 6).map((c) => `"${c.label}" ${gaps(c, context.n)}`).join(", ")} patients.)` };
  };
  const plan: AnalysisPlan = {
    ...written,
    derivations: written.derivations.map((d) => {
      const expression = formula.get(d.id);
      return expression === undefined ? d : { ...d, expression, label: unmarked(d.label), ...(d.levels ? { levels: d.levels.map((l) => ({ ...l, label: unmarked(l.label) })) } : {}) };
    }),
    questions: [...questions, ...written.questions.filter((q) => questions.length === 0 || !doubled(q)).map(counted)],
  };
  return withoutRepeats(withoutTwins(plan, new Map([...twins].filter(([id]) => formula.has(id)))), out);
}

/** New columns that count blanks, each with the one that gives the same categories to the same values and leaves blanks blank. */
function sameWithoutBlanks(plan: AnalysisPlan, context: PlanContext, found: readonly Finding[]): Map<string, string> {
  const trees = formulas(plan, context);
  const counting = new Set(found.map((f) => f.derivation.id));
  const give = (id: string, column: string, value: string | number | null): string => { const tree = trees.get(id); return tree ? [...possibleValues(tree, new Map([[column, value]]))].map(String).sort().join() : "?"; };
  return new Map(found.flatMap((f): [string, string][] => {
    const tree = trees.get(f.derivation.id);
    const [column] = f.columns;
    if (!tree || new Set(columnsUsed(tree)).size !== 1 || !column.levels?.length) return [];
    const values = seen(column).map((l) => l.value);
    const twin = plan.derivations.find((d) => {
      const other = trees.get(d.id);
      return !counting.has(d.id) && other !== undefined && columnsUsed(other).every((id) => id === column.id) && give(d.id, column.id, null) === "null" && values.every((v) => give(d.id, column.id, v) === give(f.derivation.id, column.id, v));
    });
    return twin ? [[f.derivation.id, twin.id]] : [];
  }));
}

/** Without its blanks the column is its twin: one row of the two is enough. */
function withoutTwins(plan: AnalysisPlan, twins: ReadonlyMap<string, string>): AnalysisPlan {
  if (twins.size === 0) return plan;
  const once = (ids: string[]): string[] => ids.filter((id) => { const twin = twins.get(id); return twin === undefined || !ids.includes(twin); });
  return { ...plan, analyses: plan.analyses.map((spec) => (spec.type === "describe" || spec.type === "compare_groups" ? { ...spec, variables: once(spec.variables) } : spec)) };
}

/** A name without the note that blanks are counted, which no longer holds. */
function unmarked(label: string): string {
  return label.replace(/\s*\([^()]*\b(blanks?|missing|counted as|not asked|not know\w*)\b[^()]*\)/gi, "").replace(/,? \(?all (patients|participants|respondents)\)?/gi, "").trim() || label;
}

const ON_BLANKS = /\bblanks?\b|missing|\basked\b|no (answer|entry|value)|not recorded/i;
const LEFT_OUT = /leav\w* |left out|exclud|as missing|only (those|patients) asked/i;
const concerns = (text: string, f: Finding): boolean => ON_BLANKS.test(text) && (f.columns.some((c) => names(text, c)) || (f.verdict === "out" && /\basked (only|of)\b/i.test(text)));

/** `"Nausea" to "Rash"` speaks of every column from the one to the other. */
function between(text: string, columns: readonly PlanColumn[]): string {
  return [...text.matchAll(/["“]([^"”]+)["”] (?:to|through) ["“]([^"”]+)["”]/g)].flatMap(([, first, last]) => {
    const [from, to] = [first, last].map((label) => columns.findIndex((c) => c.label.trim().toLowerCase() === label.trim().toLowerCase()));
    return from >= 0 && to > from ? columns.slice(from, to + 1).map((c) => `"${c.label}"`) : [];
  }).join(" ");
}

function ask(found: readonly Finding[], n: number, kind: Finding["verdict"]): PlanQuestion[] {
  if (found.length === 0) return [];
  const columns = [...new Map(found.flatMap((f) => f.columns).map((c) => [c.id, c])).values()].sort((a, b) => gaps(b, n) - gaps(a, n));
  const list = columns.slice(0, 5).map((c) => `"${c.label}" (${gaps(c, n)} patients)`).join(", ") + (columns.length > 5 ? ` and ${columns.length - 5} more columns` : "");
  const plainAnswer = (f: Finding): boolean => /^(yes|no|0|1)$/i.test(f.as);
  const as = [...new Set(found.map((f) => (plainAnswer(f) ? `"${f.as}" for "${f.derivation.label}"` : `"${f.as}"`)))];
  const category = as.length === 1 ? as[0] : "an answer";
  return [kind === "out"
    ? {
        id: BLANKS + columns[0].id,
        question: `How should a blank count in ${list}? Those patients were not asked, or nothing was written down.`,
        options: [LEAVE_BLANKS, `Count a blank as ${category}`, "It differs, and I will say how"],
        assumed: LEAVE_BLANKS,
      }
    : {
        id: `${BLANKS}no_${columns[0].id}`,
        question: `Does a blank in ${list} mean ${as.slice(0, 3).join(" or ")}? The sheet has no other entry for that.`,
        options: [BLANK_IS_THAT, BLANK_OUT, NOT_SURE],
        assumed: BLANK_IS_THAT,
      }];
}

function names(text: string, column: PlanColumn): boolean {
  const plain = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  if (plain(text).includes(plain(column.label))) return true;
  // "HYPOGLYCEMIA RESPONSE" stands for the columns before and after.
  return [...text.matchAll(/["“]([^"”]{6,})["”]/g)].some(([, quoted]) => plain(column.label).includes(plain(quoted)));
}

/** An analysis "in all patients" that now holds only those asked is dropped when the plan has it already, and renamed when not. */
function withoutRepeats(plan: AnalysisPlan, out: readonly Finding[]): AnalysisPlan {
  const touched = new Set(out.map((f) => f.derivation.id));
  const same = new Map(out.flatMap((f) => (f.same ? [[f.derivation.id, f.same] as const] : [])));
  const bare = (spec: AnalysisSpec): string => {
    const text = JSON.stringify({ ...spec, id: "", title: "", objective: "", rationale: "", test: "" });
    return [...same].reduce((t, [id, source]) => t.replaceAll(`"${id}"`, `"${source}"`), text);
  };
  const seen = new Set(plan.analyses.filter((spec) => !columnsOf(spec).some((id) => touched.has(id))).map(bare));
  const analyses = plan.analyses.flatMap((spec) => {
    if (!columnsOf(spec).some((id) => touched.has(id))) return [spec];
    if (seen.has(bare(spec))) return [];
    seen.add(bare(spec));
    const asked = (text: string): string => text.replace(/\b(in|among) all (?:the )?(patients|participants|respondents|subjects)\b/i, "$1 $2 with a recorded answer");
    return [{ ...spec, title: asked(spec.title) }];
  });
  return analyses.length === 0 ? plan : { ...plan, analyses };
}
