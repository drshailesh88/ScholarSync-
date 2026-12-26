import { z } from "zod";
import type { AnalysisPlan, AnalysisSpec, Column, Derivation, Filter, Norm } from "../types";
import { planCautions } from "./cautions";
import { enteredAsNumber, isCategorical, isNumeric, toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";
import { SMALL_REFERENCE } from "./references";
import { splitChoices } from "./questions";
import { columnsUsed, parseExpression, type Expr } from "../run/expression";

// ── Shape ──────────────────────────────────────────────────────────────────
const cellValue = z.union([z.string(), z.number()]);
const columnKind = z.enum(["continuous", "ordinal", "binary", "nominal", "date", "id", "text"]);
const summaryStyle = z.enum(["mean_sd", "median_iqr", "mean_se", "both", "auto"]);
const groupTest = z.enum([
  "auto", "student_t", "welch_t", "mann_whitney", "anova", "welch_anova", "kruskal",
  "chi_square", "chi_square_yates", "fisher",
]);
const ids = z.array(z.string());

const filterSchema = z.strictObject({
  columnId: z.string(),
  op: z.enum(["==", "!=", ">", ">=", "<", "<=", "in", "notMissing"]),
  value: z.union([cellValue, z.array(cellValue)]).optional(),
});

export const derivationSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  kind: columnKind,
  expression: z.string(),
  unit: z.string().optional(),
  levels: z.array(z.strictObject({ value: cellValue, label: z.string() })).optional(),
  cut: z
    .strictObject({
      at: z.enum(["median", "tertiles", "quartiles", "mean_sd"]),
      sd: z.array(z.number()).optional(),
      equal: z.enum(["lower", "upper"]).optional(),
      among: z.array(filterSchema).optional(),
    })
    .optional(),
});

const normSchema = z.strictObject({
  value: z.number(),
  level: cellValue.optional(),
  source: z.string().optional(),
  test: z.enum(["auto", "one_sample_t", "signed_rank", "exact_binomial", "z_proportion"]).optional(),
});

export const backwardSchema = z.discriminatedUnion("by", [
  z.strictObject({ by: z.literal("p"), removeAbove: z.number(), test: z.enum(["lr", "wald"]).optional() }),
  z.strictObject({ by: z.literal("aic") }),
]);

const base = {
  id: z.string(),
  title: z.string(),
  objective: z.string().optional(),
  filter: z.array(filterSchema).optional(),
  rationale: z.string().optional(),
};

export const analysisSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("describe"),
    variables: ids,
    summary: summaryStyle.optional(),
    norms: z.record(z.string(), normSchema).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("compare_groups"),
    group: z.string(),
    variables: ids,
    summary: summaryStyle.optional(),
    test: groupTest.optional(),
    tests: z.record(z.string(), groupTest).optional(),
    posthoc: z.enum(["none", "tukey", "bonferroni", "dunn", "holm", "games_howell"]).optional(),
    ordered: z.boolean().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("paired"),
    measures: ids,
    group: z.string().optional(),
    test: z
      .enum([
        "auto", "paired_t", "wilcoxon_signed_rank", "mcnemar", "mcnemar_exact", "cochran_q",
        "rm_anova", "friedman", "lmm",
      ])
      .optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("correlation"),
    variables: ids,
    with: ids.optional(),
    method: z.enum(["auto", "pearson", "spearman", "kendall"]).optional(),
    by: z.string().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("regression"),
    family: z.enum(["linear", "logistic", "poisson", "cox"]),
    outcome: z.string(),
    time: z.string().optional(),
    predictors: ids,
    reference: z.record(z.string(), cellValue).optional(),
    univariable: z.boolean().optional(),
    multivariable: z.boolean().optional(),
    keep: ids.optional(),
    select: z.strictObject({ below: z.number() }).optional(),
    backward: backwardSchema.optional(),
    firth: z.boolean().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("survival"),
    time: z.string(),
    event: z.string(),
    group: z.string().optional(),
    timeUnit: z.string().optional(),
    at: z.array(z.number()).optional(),
    ratePer: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("roc"),
    outcome: z.string(),
    markers: ids,
    compare: z.boolean().optional(),
    cutoff: z.union([z.literal("youden"), z.number()]).optional(),
    models: z.array(z.strictObject({ label: z.string(), predictors: ids })).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("diagnostic"),
    reference: z.string(),
    tests: ids,
    ci: z.enum(["wilson", "clopper_pearson"]).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("agreement"),
    raters: ids,
    method: z
      .enum(["auto", "kappa", "weighted_kappa", "icc", "bland_altman", "cronbach"])
      .optional(),
  }),
]);

export const analysisPlanSchema = z.strictObject({
  studyTitle: z.string().optional(),
  question: z.string(),
  design: z.enum([
    "cross_sectional", "case_control", "cohort", "rct", "before_after", "diagnostic",
    "survival", "agreement", "other",
  ]),
  primaryOutcome: z.string().optional(),
  derivations: z.array(derivationSchema),
  analyses: z.array(analysisSchema),
  questions: z.array(
    z.strictObject({
      id: z.string(),
      question: z.string(),
      options: z.array(z.string()),
      assumed: z.string(),
      multiple: z.boolean().optional(),
    }),
  ),
});

// Fails to compile when this schema and types.ts drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const schemaMatchesContract: Same<z.infer<typeof analysisPlanSchema>, AnalysisPlan> = true;
void schemaMatchesContract;

// ── Reading a model's reply ────────────────────────────────────────────────
export type ParsedPlan = { ok: true; plan: AnalysisPlan; tables?: unknown; leftOut?: unknown } | { ok: false; errors: string[] };

/** Finds the JSON in a reply (code fences and stray prose allowed) and checks its shape. */
export function parsePlan(reply: string): ParsedPlan {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return { ok: false, errors: ["The reply holds no JSON object. Return the plan as one JSON object."] };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(reply.slice(start, end + 1));
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`The reply is not valid JSON (${why}). Return one complete JSON object and nothing else.`] };
  }
  // The record of planned tables and the list of what is left out travel with the plan but are not part of it.
  const { tables, leftOut, ...plan } = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const parsed = analysisPlanSchema.safeParse(withoutNulls(plan));
  if (parsed.success) return { ok: true, plan: parsed.data, tables, leftOut };
  return {
    ok: false,
    errors: parsed.error.issues.slice(0, 30).map((issue) => {
      const path = issue.path.map(String).join(".") || "plan";
      return `${path}: ${issue.message}`;
    }),
  };
}

/** Models often write null for "not given"; the contract leaves the key out. */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, inner]) => inner !== null)
      .map(([key, inner]) => [key, withoutNulls(inner)]),
  );
}

// ── Meaning ────────────────────────────────────────────────────────────────
export interface PlanIssue {
  /** The analysis or derivation at fault, when there is one. */
  where?: { analysis?: string; derivation?: string };
  severity: "error" | "warning";
  message: string;
}

/** Every problem, in words a model or a person can act on. Empty = ready to run. */
export function validatePlan(plan: AnalysisPlan, data: PlanData): string[] {
  return reviewPlan(plan, data)
    .filter((issue) => issue.severity === "error")
    .map((issue) => issue.message);
}

export function reviewPlan(plan: AnalysisPlan, data: PlanData): PlanIssue[] {
  const context = toContext(data);
  const issues = new Reviewer(plan, context).run();
  // Said only where the rows are at hand.
  const cautions = context.dataset ? planCautions(plan, context.dataset) : [];
  return [...issues, ...cautions.map(({ analysis, message }): PlanIssue => ({ where: { analysis }, severity: "warning", message: `Analysis "${analysis}": ${message}` }))];
}

const ID = /^[a-z][a-z0-9_]*$/;
const NUMERIC_TESTS = ["student_t", "welch_t", "mann_whitney", "anova", "welch_anova", "kruskal"];
const TWO_GROUP_TESTS = ["student_t", "welch_t", "mann_whitney"];
const MAX_GROUP_LEVELS = 12;

class Reviewer {
  private readonly issues: PlanIssue[] = [];
  private readonly columns = new Map<string, PlanColumn>();
  /** Original columns each column is computed from. */
  private readonly sources = new Map<string, Set<string>>();
  private readonly n: number;
  private where: PlanIssue["where"];

  constructor(
    private readonly plan: AnalysisPlan,
    context: PlanContext,
  ) {
    this.n = context.n;
    for (const column of context.columns) this.columns.set(column.id, column);
  }

  run(): PlanIssue[] {
    for (const derivation of this.plan.derivations) this.derivation(derivation);
    this.where = undefined;
    if (this.plan.analyses.length === 0) this.error("The plan has no analyses. Add at least one.");
    if (this.plan.primaryOutcome !== undefined && !this.columns.has(this.plan.primaryOutcome)) {
      this.error(
        `primaryOutcome "${this.plan.primaryOutcome}" is not a column or derivation id.${this.suggest(this.plan.primaryOutcome)}`,
      );
    }
    const seen = new Set<string>();
    for (const spec of this.plan.analyses) {
      this.where = { analysis: spec.id };
      if (!ID.test(spec.id)) this.error(`Analysis id "${spec.id}" must be lower-case letters, digits and underscores, starting with a letter.`);
      if (seen.has(spec.id)) this.error(`Two analyses share the id "${spec.id}". Give each its own id.`);
      seen.add(spec.id);
      for (const filter of spec.filter ?? []) this.filter(spec, filter);
      this.analysis(spec);
    }
    this.where = undefined;
    this.questions();
    return this.issues;
  }

  private questions(): void {
    const ids = new Set<string>();
    for (const { id, options, assumed, multiple } of this.plan.questions) {
      const name = `Question "${id}"`;
      if (ids.has(id)) this.error(`${name}: two questions share this id. Give each its own.`);
      ids.add(id);
      if (!multiple) {
        // Several may be left open ("none"), a single choice may not.
        if (assumed.trim() === "") this.error(`${name} needs "assumed": the choice the plan uses until it is answered.`);
        continue;
      }
      if (options.some((option) => option.includes(";"))) this.error(`${name}: an option contains ";", which separates the choices of a "multiple" question. Reword it.`);
      const stray = splitChoices(assumed).filter((choice) => !options.includes(choice));
      if (stray.length > 0) this.error(`${name}: "assumed" names ${stray.map(quote).join(", ")}, which is not among its options. Write the chosen options exactly, joined by "; ".`);
    }
  }

  private error(message: string): void {
    this.issues.push({ where: this.where, severity: "error", message });
  }
  private warn(message: string): void {
    this.issues.push({ where: this.where, severity: "warning", message });
  }

  // ── Columns ──────────────────────────────────────────────────────────────
  /** Finds a column for a role, reporting an unknown id or one that can never be analysed. */
  private use(spec: AnalysisSpec, id: string, role: string): PlanColumn | undefined {
    const column = this.columns.get(id);
    if (!column) {
      this.error(`${tag(spec)}: ${role} "${id}" does not exist in the data or the derivations.${this.suggest(id)}`);
      return undefined;
    }
    if (column.kind === "id" || column.kind === "text") {
      this.error(`${tag(spec)}: ${role} "${id}" is ${column.kind === "id" ? "an identifier" : "free text"} and cannot be analysed. Remove it, or derive a category from it.`);
      return undefined;
    }
    if (column.kind === "date") {
      this.error(`${tag(spec)}: ${role} "${id}" is a date. Derive a duration first, e.g. days(start_date, ${id}), and use that.`);
      return undefined;
    }
    if (column.present === 0) {
      this.error(`${tag(spec)}: ${role} "${id}" has no values.`);
      return undefined;
    }
    return column;
  }

  private useAll(spec: AnalysisSpec, list: string[], role: string, fewest: number): PlanColumn[] {
    if (list.length < fewest) this.error(`${tag(spec)}: needs at least ${fewest} ${role}${fewest > 1 ? "s" : ""}, got ${list.length}.`);
    const repeated = list.filter((id, i) => list.indexOf(id) !== i);
    if (repeated.length > 0) this.error(`${tag(spec)}: ${role} listed twice: ${[...new Set(repeated)].join(", ")}.`);
    return [...new Set(list)].flatMap((id) => this.use(spec, id, role) ?? []);
  }

  private varies(spec: AnalysisSpec, column: PlanColumn, role: string): void {
    if (column.distinct === 1) this.error(`${tag(spec)}: ${role} "${column.id}" has the same value in every patient, so nothing can be estimated. Remove it.`);
  }

  private suggest(id: string): string {
    const words = id.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
    const close = [...this.columns.keys()].filter((known) => words.some((word) => known.includes(word) || known.split("_").some((part) => part.length > 2 && word.startsWith(part))));
    return close.length > 0 ? ` Did you mean ${close.slice(0, 5).join(", ")}?` : "";
  }

  /** Levels left after the analysis' own filters. */
  private levels(spec: AnalysisSpec, column: PlanColumn): (string | number)[] | undefined {
    if (!column.levels) return undefined;
    let left = column.levels.filter((level) => level.count !== 0).map((level) => level.value);
    for (const { columnId, op, value } of spec.filter ?? []) {
      if (columnId !== column.id || value === undefined) continue;
      const wanted = (Array.isArray(value) ? value : [value]).map(String);
      if (op === "==" || op === "in") left = left.filter((level) => wanted.includes(String(level)));
      if (op === "!=") left = left.filter((level) => !wanted.includes(String(level)));
    }
    return left;
  }

  private group(spec: AnalysisSpec, id: string): PlanColumn | undefined {
    const column = this.use(spec, id, "group");
    if (!column) return undefined;
    const count = this.levels(spec, column)?.length ?? column.distinct;
    if (!isCategorical(column)) {
      this.error(`${tag(spec)}: group "${id}" is a measurement, not a set of groups. Derive categories from it first (e.g. a stated cut-off), or use correlation/regression.`);
      return undefined;
    }
    if (count !== undefined && count < 2) {
      this.error(`${tag(spec)}: group "${id}" has fewer than two groups${spec.filter?.length ? " after the filter" : ""}, so there is nothing to compare.`);
    } else if (count !== undefined && count > MAX_GROUP_LEVELS) {
      this.error(`${tag(spec)}: group "${id}" has ${count} levels. Merge them into a few groups in a derivation.`);
    }
    return column;
  }

  // ── Derivations and filters ──────────────────────────────────────────────
  private derivation(derivation: Derivation): void {
    this.where = { derivation: derivation.id };
    const name = `Derivation "${derivation.id}"`;
    if (!ID.test(derivation.id)) this.error(`${name}: the id must be lower-case letters, digits and underscores, starting with a letter.`);
    if (this.columns.has(derivation.id)) {
      this.error(`${name}: that id already belongs to a column or an earlier derivation. Choose a new id.`);
      return;
    }
    const levels = derivation.cut ? this.cutLevels(name, derivation) : (derivation.levels ?? (derivation.kind === "binary" ? NO_YES : undefined));
    let present = this.n;
    try {
      const tree = parseExpression(derivation.expression, [...this.columns.values()].map(this.asColumn));
      const read = columnsUsed(tree);
      if (read.length === 0) this.error(`${name}: the expression uses no column.`);
      this.comparedValues(name, tree);
      if (!derivation.cut) this.derivedLevels(name, derivation, tree, levels);
      else if (tree.type !== "number") this.error(`${name}: "cut" divides a number into groups, but the expression does not give a number. Write the measurement itself, for example "age".`);
      this.sources.set(derivation.id, new Set(read.flatMap((id) => [...(this.sources.get(id) ?? [id])])));
      if (!skipsMissing(tree)) present = Math.min(present, ...read.map((id) => this.columns.get(id)?.present ?? this.n));
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const missing = /no column called "([^"]+)"/.exec(why)?.[1];
      const later = this.plan.derivations.some((other) => other.id === missing);
      const hint = missing === undefined ? "" : later ? " It is derived later: put derivations in the order they are needed." : this.suggest(missing);
      this.error(`${name}: cannot use the expression "${derivation.expression}". ${why}${hint}`);
    }
    if ((derivation.kind === "nominal" || derivation.kind === "ordinal") && !levels) {
      this.error(`${name}: a ${derivation.kind} derivation must list its levels.`);
    }
    this.columns.set(derivation.id, {
      id: derivation.id,
      label: derivation.label,
      kind: derivation.kind,
      unit: derivation.unit,
      levels: levels?.map((level) => ({ ...level })),
      present,
    });
  }

  /** Groups 1, 2, 3... of a cut made by the program, with the counts such a cut gives. */
  private cutLevels(name: string, { cut, kind, levels }: Derivation): PlanColumn["levels"] {
    if (!cut) return undefined;
    const { at, sd = [], among = [] } = cut;
    if (at === "mean_sd" && (sd.length === 0 || sd.some((x, i) => i > 0 && x <= sd[i - 1]))) this.error(`${name}: a "mean_sd" cut needs "sd", the cut-offs in SDs from the mean, smallest first, such as [-1, 1] or [2].`);
    if (at !== "mean_sd" && cut.sd !== undefined) this.error(`${name}: "sd" belongs to a "mean_sd" cut only. Remove it.`);
    const count = at === "median" ? 2 : at === "tertiles" ? 3 : at === "quartiles" ? 4 : sd.length + 1;
    if (kind !== "ordinal" && !(kind === "binary" && count === 2)) this.error(`${name}: a cut into ${count} groups has kind "ordinal"${count === 2 ? ' or "binary"' : ""}, not "${kind}".`);
    const values = Array.from({ length: count }, (_, i) => i + 1);
    if (levels && levels.map((l) => String(l.value)).join() !== values.join()) this.error(`${name}: the groups of this cut have the values ${values.join(", ")}, lowest first. Name exactly those in levels, or leave levels out.`);
    for (const { columnId, op, value } of among) {
      const column = this.columns.get(columnId);
      if (!column) this.error(`${name}: "among" names "${columnId}", which does not exist.${this.suggest(columnId)}`);
      else if (value !== undefined && ["==", "!=", "in"].includes(op)) (Array.isArray(value) ? value : [value]).forEach((v) => this.knownLevel(`${name} "among"`, column, v));
    }
    return values.map((value) => ({
      value,
      label: levels?.find((l) => String(l.value) === String(value))?.label ?? `group ${value}`,
      ...(at === "mean_sd" ? {} : { count: Math.floor(this.n / count) }),
    }));
  }

  private readonly asColumn = (column: PlanColumn): Column => ({
    id: column.id,
    label: column.label,
    kind: column.kind,
    levels: column.levels,
    missing: this.n - column.present,
    sourceIndex: 0,
  });

  private derivedLevels(name: string, derivation: Derivation, tree: Expr, levels?: { value: string | number }[]): void {
    if (derivation.kind === "binary" && levels && levels.length !== 2) {
      this.error(`${name}: a binary derivation needs exactly two levels, the event second.`);
    }
    if (!levels) return;
    const results = literalResults(tree);
    if (!results) return this.recordedLevels(name, tree, levels);
    const known = new Set(levels.map((level) => String(level.value)));
    const stray = [...new Set(results.map(String))].filter((value) => !known.has(value));
    if (stray.length > 0) {
      this.error(`${name}: the expression can give ${stray.map(quote).join(", ")}, which is not in its levels (${[...known].map(quote).join(", ")}).`);
    }
    const never = [...known].filter((value) => !results.map(String).includes(value));
    if (never.length > 0) this.error(`${name}: level ${never.map(quote).join(", ")} is listed but the expression never gives it.`);
  }

  /** A formula that hands on the categories of a column can only give the ones that column has. */
  private recordedLevels(name: string, tree: Expr, levels: { value: string | number }[]): void {
    const given = this.givenValues(tree);
    if (!given) return;
    const never = levels.map((level) => String(level.value)).filter((value) => !given.has(value));
    if (never.length > 0) this.error(`${name}: level ${never.map(quote).join(", ")} is listed, but the expression never gives it. It gives ${[...given].slice(0, 12).map(quote).join(", ")}; write these exactly as they are stored.`);
  }

  private givenValues(tree: Expr): Set<string> | undefined {
    if (tree.kind === "na") return new Set();
    if (tree.kind === "literal") return new Set([String(typeof tree.value === "boolean" ? Number(tree.value) : tree.value)]);
    if (tree.kind === "column") {
      const column = this.columns.get(tree.id);
      return column?.levels && !column.hidden ? new Set(column.levels.map((level) => String(level.value))) : undefined;
    }
    if (tree.kind !== "call" || (tree.fn !== "if" && tree.fn !== "coalesce")) return undefined;
    const parts = (tree.fn === "if" ? tree.args.slice(1) : tree.args).map((arg) => this.givenValues(arg));
    return parts.includes(undefined) ? undefined : new Set(parts.flatMap((part) => [...(part ?? [])]));
  }

  /** The parser rejects unknown labels; this also catches unknown number codes. */
  private comparedValues(name: string, tree: Expr): void {
    walk(tree, (node) => {
      if (node.kind !== "binary" || (node.op !== "==" && node.op !== "!=")) return;
      const [column, literal] = node.left.kind === "column" ? [node.left, node.right] : [node.right, node.left];
      if (column.kind !== "column" || literal.kind !== "literal" || typeof literal.value === "boolean") return;
      const known = this.columns.get(column.id);
      if (known) this.knownLevel(name, known, literal.value);
    });
  }

  private knownLevel(name: string, column: PlanColumn, value: string | number): void {
    const named = (column.levels ?? []).filter((level) => String(level.value) === String(value)).length;
    if (named > 1) this.error(`${name}: Two categories of "${column.id}" have the long name ${quote(String(value))}, which is cut here, so it could mean either. Do not name them: use "${column.id}" as it is recorded.`);
    if (!column.levels || named > 0) return;
    this.error(`${name}: "${column.id}" has no level ${quote(String(value))}. Its levels are ${listLevels(column)}; use the stored value exactly.`);
  }

  private filter(spec: AnalysisSpec, filter: Filter): void {
    const column = this.columns.get(filter.columnId);
    if (!column) {
      this.error(`${tag(spec)}: filter column "${filter.columnId}" does not exist.${this.suggest(filter.columnId)}`);
      return;
    }
    if (filter.op === "notMissing") return;
    if (filter.value === undefined) {
      this.error(`${tag(spec)}: the filter on "${column.id}" needs a value.`);
      return;
    }
    if (Array.isArray(filter.value) !== (filter.op === "in")) {
      this.error(`${tag(spec)}: filter on "${column.id}": use a list with "in" and a single value with the other operators.`);
      return;
    }
    const values = Array.isArray(filter.value) ? filter.value : [filter.value];
    if (values.some((value) => /^(na|n\/a|nan|null|missing)?$/i.test(String(value).trim()) && !column.levels?.some((level) => level.value === value))) {
      this.error(`${tag(spec)}: the filter on "${column.id}" compares with a blank, and a blank is never equal to anything. To keep the patients with a value use op "notMissing"; to keep those without one, derive a yes/no column with is_missing(${column.id}) and filter on that.`);
      return;
    }
    if (["==", "!=", "in"].includes(filter.op)) values.forEach((value) => this.knownLevel(`${tag(spec)} filter`, column, value));
    else if (!isNumeric(column) && column.kind !== "date") this.error(`${tag(spec)}: filter "${filter.op}" on "${column.id}" needs an ordered column. Use == or in.`);
  }

  // ── Analyses ─────────────────────────────────────────────────────────────
  private analysis(spec: AnalysisSpec): void {
    switch (spec.type) {
      case "describe": {
        const norms = Object.entries(spec.norms ?? {});
        const variables = this.useAll(spec, spec.variables, "variable", norms.length > 0 ? 0 : 1);
        for (const [id, norm] of norms) this.norm(spec, id, norm);
        if (spec.summary && spec.summary !== "auto" && variables.length > 0 && !variables.some(isNumeric)) {
          this.error(`${tag(spec)}: summary "${spec.summary}" asks for averages, but every variable is a category (${variables.map((v) => v.id).join(", ")}). Leave summary out to get counts and percentages.`);
        }
        return;
      }
      case "compare_groups":
        return this.compareGroups(spec);
      case "paired":
        return this.paired(spec);
      case "correlation": {
        const variables = this.useAll(spec, spec.variables, "variable", spec.with ? 1 : 2);
        const others = spec.with ? this.useAll(spec, spec.with, "with-variable", 1) : [];
        // A column on both sides is harmless unless it would only be compared with itself.
        if (spec.with && new Set([...spec.variables, ...spec.with]).size < 2) this.error(`${tag(spec)}: a column cannot be correlated with itself. Name a second one.`);
        for (const column of [...variables, ...others]) {
          if (column.kind === "nominal") this.error(`${tag(spec)}: "${column.id}" is a set of unordered categories, so a correlation is meaningless. Use compare_groups.`);
          else if (column.kind === "binary") this.warn(`${tag(spec)}: "${column.id}" has two values; compare_groups usually reads better than a correlation.`);
          if (column.kind === "ordinal" && spec.method === "pearson") this.warn(`${tag(spec)}: "${column.id}" is ordinal; Spearman is safer than Pearson.`);
        }
        if (spec.by !== undefined) {
          this.group(spec, spec.by);
          if ([...spec.variables, ...(spec.with ?? [])].includes(spec.by)) this.error(`${tag(spec)}: "${spec.by}" is both a correlated variable and the grouping "by". Remove it from one.`);
        }
        return;
      }
      case "regression":
        return this.regression(spec);
      case "survival": {
        this.timeAndEvent(spec, spec.time, spec.event);
        if (spec.group !== undefined) {
          this.group(spec, spec.group);
          if (spec.group === spec.event || spec.group === spec.time) this.error(`${tag(spec)}: the group cannot also be the time or the event.`);
        }
        if (spec.at?.some((time) => time < 0)) this.error(`${tag(spec)}: "at" times must not be negative.`);
        if (spec.ratePer !== undefined && spec.ratePer <= 0) this.error(`${tag(spec)}: ratePer must be above 0, for example 1000.`);
        return;
      }
      case "roc": {
        this.twoValued(spec, spec.outcome, "outcome");
        const markers = this.useAll(spec, spec.markers, "marker", spec.compare ? 2 : 1);
        if (spec.markers.includes(spec.outcome)) this.error(`${tag(spec)}: the outcome is also listed as a marker. Remove it from markers.`);
        for (const marker of markers) {
          this.madeFromOutcome(spec, marker, spec.outcome);
          if (marker.kind === "nominal") this.error(`${tag(spec)}: marker "${marker.id}" is a set of unordered categories. A ROC curve needs a measurement or an ordered score.`);
          if (marker.kind === "binary") this.warn(`${tag(spec)}: marker "${marker.id}" has two values; use a "diagnostic" analysis for sensitivity and specificity.`);
        }
        this.rocModels(spec);
        return;
      }
      case "diagnostic": {
        this.twoValued(spec, spec.reference, "reference standard");
        if (spec.tests.includes(spec.reference)) this.error(`${tag(spec)}: the reference standard is also listed as a test.`);
        for (const test of this.useAll(spec, spec.tests, "test", 1)) {
          if (test.kind !== "binary") this.error(`${tag(spec)}: test "${test.id}" is ${test.kind}. Sensitivity needs a positive/negative result: derive one from a cut-off, or use "roc".`);
          this.madeFromOutcome(spec, test, spec.reference);
        }
        return;
      }
      case "agreement":
        return this.agreement(spec);
    }
  }

  private norm(spec: AnalysisSpec, id: string, { value, level, source, test = "auto" }: Norm): void {
    const column = this.use(spec, id, "norm");
    if (!column) return;
    if (source === undefined || source.trim() === "") this.warn(`${tag(spec)}: the published value for "${column.label}" has no source. Ask the resident where it comes from.`);
    if (!isNumeric(column) || level !== undefined) {
      if (value < 0 || value > 1) this.error(`${tag(spec)}: the published value for "${id}" is a proportion and lies between 0 and 1, not ${value}.`);
      if (level === undefined) this.error(`${tag(spec)}: say which "level" of "${id}" the published proportion counts. Its levels are ${listLevels(column)}.`);
      else this.knownLevel(`${tag(spec)} norm`, column, level);
      if (test === "one_sample_t" || test === "signed_rank") this.error(`${tag(spec)}: ${test} compares measurements. Use exact_binomial, z_proportion or auto for "${id}".`);
    } else if (test === "exact_binomial" || test === "z_proportion") this.error(`${tag(spec)}: ${test} compares proportions, but "${id}" is a measurement. Use one_sample_t, signed_rank or auto.`);
  }

  private rocModels(spec: Extract<AnalysisSpec, { type: "roc" }>): void {
    const labels = new Set<string>();
    for (const model of spec.models ?? []) {
      const name = `model "${model.label}"`;
      if (model.label.trim() === "" || labels.has(model.label)) this.error(`${tag(spec)}: every model needs a label of its own.`);
      labels.add(model.label);
      const predictors = this.useAll(spec, model.predictors, `predictor of ${name}`, 1);
      if (model.predictors.includes(spec.outcome)) this.error(`${tag(spec)}: the outcome is a predictor of ${name}. Remove it.`);
      for (const predictor of predictors) this.madeFromOutcome(spec, predictor, spec.outcome);
      this.sampleSize({ id: spec.id, title: spec.title, type: "regression", family: "logistic", outcome: spec.outcome, predictors: model.predictors, filter: spec.filter }, predictors, `${tag(spec)}, ${name}`);
    }
  }

  private compareGroups(spec: Extract<AnalysisSpec, { type: "compare_groups" }>): void {
    const group = this.group(spec, spec.group);
    const variables = this.useAll(spec, spec.variables, "variable", 1);
    if (spec.variables.includes(spec.group)) this.error(`${tag(spec)}: the group "${spec.group}" is also listed as a variable. Remove it from variables.`);
    if (group) for (const variable of variables) this.madeFromOutcome(spec, variable, spec.group, true);
    const levels = group ? (this.levels(spec, group)?.length ?? group.distinct) : undefined;
    const test = spec.test ?? "auto";
    if (levels !== undefined && levels > 2 && TWO_GROUP_TESTS.includes(test)) {
      this.error(`${tag(spec)}: ${test} compares two groups but "${spec.group}" has ${levels}. Use ${test === "mann_whitney" ? "kruskal" : "anova"}, or filter to the two groups wanted.`);
    }
    if (levels === 2 && spec.posthoc !== undefined && spec.posthoc !== "none") {
      this.error(`${tag(spec)}: post-hoc tests need three or more groups; "${spec.group}" has two. Remove posthoc.`);
    }
    if (variables.length === 0) return;
    if (NUMERIC_TESTS.includes(test) && !variables.some(isNumeric)) {
      this.error(`${tag(spec)}: ${test} needs measurements, but every variable is a category. Use chi_square, fisher or auto.`);
    }
    if (["chi_square", "chi_square_yates", "fisher"].includes(test) && !variables.some(isCategorical)) {
      this.error(`${tag(spec)}: ${test} needs categories, but every variable is a measurement. Use a t test, a rank test or auto.`);
    }
    if (spec.summary && spec.summary !== "auto" && !variables.some(isNumeric)) {
      this.error(`${tag(spec)}: summary "${spec.summary}" asks for averages, but every variable is a category. Leave summary out.`);
    }
    for (const [id, own] of Object.entries(spec.tests ?? {})) {
      const column = variables.find((v) => v.id === id);
      if (!spec.variables.includes(id)) this.error(`${tag(spec)}: "tests" names "${id}", which is not among its variables.`);
      if (!column || own === "auto") continue;
      if (NUMERIC_TESTS.includes(own) ? !isNumeric(column) : !isCategorical(column)) {
        this.error(`${tag(spec)}: ${own} does not fit "${id}", which is ${column.kind}. Use ${isCategorical(column) ? "chi_square, fisher" : "a t test, a rank test"} or auto.`);
      } else if (levels !== undefined && levels > 2 && TWO_GROUP_TESTS.includes(own)) {
        this.error(`${tag(spec)}: ${own} compares two groups but "${spec.group}" has ${levels}. Use ${own === "mann_whitney" ? "kruskal" : "anova"} for "${id}".`);
      }
    }
  }

  private paired(spec: Extract<AnalysisSpec, { type: "paired" }>): void {
    const measures = this.useAll(spec, spec.measures, "measure", 2);
    if (spec.group !== undefined) {
      this.group(spec, spec.group);
      if (spec.measures.includes(spec.group)) this.error(`${tag(spec)}: the group is also listed as a measure.`);
    }
    if (measures.length < 2) return;
    const test = spec.test ?? "auto";
    const count = measures.length;
    const numeric = measures.every(isNumeric);
    const binary = measures.every((m) => m.kind === "binary");
    const sameKind = numeric || measures.every((m) => m.kind === measures[0].kind);
    if (!sameKind) {
      this.error(`${tag(spec)}: the measures are of different kinds (${measures.map((m) => `${m.id}: ${m.kind}`).join(", ")}). They must be the same measurement repeated.`);
      return;
    }
    const units = new Set(measures.flatMap((m) => (m.unit ? [m.unit.toLowerCase()] : [])));
    if (units.size > 1) this.error(`${tag(spec)}: the measures have different units (${[...units].join(", ")}), so they are not the same measurement repeated.`);
    if (["paired_t", "wilcoxon_signed_rank", "mcnemar", "mcnemar_exact"].includes(test) && count !== 2) {
      this.error(`${tag(spec)}: ${test} compares exactly two time points, got ${count}. Use one analysis per pair, or ${test.startsWith("mcnemar") ? "cochran_q" : "rm_anova or friedman"}.`);
    }
    // With groups, repeated-measures ANOVA on two time points is the usual group-by-time test.
    if (["rm_anova", "friedman", "cochran_q"].includes(test) && count < 3 && !(test === "rm_anova" && spec.group !== undefined)) {
      this.error(`${tag(spec)}: ${test} needs three or more time points, got ${count}.`);
    }
    if (["mcnemar", "mcnemar_exact", "cochran_q"].includes(test) && !binary) {
      this.error(`${tag(spec)}: ${test} needs yes/no measures.`);
    }
    if (["paired_t", "wilcoxon_signed_rank", "rm_anova", "friedman", "lmm"].includes(test) && !numeric) {
      this.error(`${tag(spec)}: ${test} needs measurements, not categories.`);
    }
  }

  private agreement(spec: Extract<AnalysisSpec, { type: "agreement" }>): void {
    const raters = this.useAll(spec, spec.raters, "rater", 2);
    if (raters.length < 2) return;
    const method = spec.method ?? "auto";
    if (method === "bland_altman" && raters.length !== 2) this.error(`${tag(spec)}: Bland-Altman compares exactly two methods, got ${raters.length}.`);
    if ((method === "bland_altman" || method === "icc") && !raters.every(isNumeric)) this.error(`${tag(spec)}: ${method} needs measurements. Use kappa for categories.`);
    if (method === "weighted_kappa" && !raters.every((r) => r.kind === "ordinal")) this.error(`${tag(spec)}: weighted_kappa needs ordered categories.`);
    if (method === "kappa" && !raters.every(isCategorical)) this.error(`${tag(spec)}: kappa needs categories. Use icc or bland_altman for measurements.`);
    const [first, ...rest] = raters;
    if (rest.some((r) => isCategorical(r) !== isCategorical(first) && !(isNumeric(r) && isNumeric(first)))) {
      this.error(`${tag(spec)}: the raters are on different scales.`);
    }
  }

  private regression(spec: Extract<AnalysisSpec, { type: "regression" }>): void {
    const { family } = spec;
    if (family === "cox") {
      if (spec.time === undefined) this.error(`${tag(spec)}: a Cox model needs "time" (follow-up) as well as "outcome" (the event).`);
      else this.timeAndEvent(spec, spec.time, spec.outcome);
    } else if (spec.time !== undefined) {
      this.error(`${tag(spec)}: "time" is only for cox. Remove it, or use family "cox".`);
    }
    if (family === "logistic") this.twoValued(spec, spec.outcome, "outcome");
    if (family === "linear" || family === "poisson") {
      const outcome = this.use(spec, spec.outcome, "outcome");
      if (outcome && family === "linear" && !isNumeric(outcome)) {
        this.error(`${tag(spec)}: linear regression needs a measured outcome, but "${outcome.id}" is ${outcome.kind}.${outcome.kind === "binary" ? ' Use family "logistic".' : ""}`);
      } else if (outcome && family === "poisson" && outcome.kind !== "binary" && (!isNumeric(outcome) || (outcome.min !== undefined && outcome.min < 0))) {
        this.error(`${tag(spec)}: Poisson regression needs a count of 0 or more, and "${outcome.id}" is not one.`);
      }
      if (outcome) this.varies(spec, outcome, "outcome");
    }
    const predictors = this.useAll(spec, spec.predictors, "predictor", 1);
    if (spec.predictors.includes(spec.outcome)) this.error(`${tag(spec)}: the outcome "${spec.outcome}" is also a predictor. Remove it from predictors.`);
    if (spec.time !== undefined && spec.predictors.includes(spec.time)) this.error(`${tag(spec)}: the follow-up time "${spec.time}" is also a predictor. Remove it from predictors.`);
    for (const predictor of predictors) {
      this.varies(spec, predictor, "predictor");
      this.madeFromOutcome(spec, predictor, spec.outcome);
    }
    for (const [id, level] of Object.entries(spec.reference ?? {})) {
      const column = this.columns.get(id);
      if (!spec.predictors.includes(id)) this.error(`${tag(spec)}: a reference level is given for "${id}", which is not a predictor.`);
      else if (column) {
        if (!isCategorical(column)) this.error(`${tag(spec)}: "${id}" is a measurement and has no reference level.`);
        this.knownLevel(`${tag(spec)} reference`, column, level);
      }
    }
    for (const predictor of predictors) {
      if (!isCategorical(predictor) || enteredAsNumber(predictor)) continue;
      const used = predictor.levels?.filter((level) => level.count !== 0) ?? [];
      const level = used.find((l) => String(l.value) === String(spec.reference?.[predictor.id])) ?? used[0];
      if (level?.count !== undefined && level.count < SMALL_REFERENCE) {
        this.warn(`${tag(spec)}: the reference category "${level.label}" of "${predictor.label}" has fewer than ${SMALL_REFERENCE} patients, so ratios against it are unreliable.`);
      }
    }
    if (spec.univariable === false && spec.multivariable === false) this.error(`${tag(spec)}: both univariable and multivariable are false, so nothing would run.`);
    for (const id of spec.keep ?? []) if (!spec.predictors.includes(id)) this.error(`${tag(spec)}: "keep" names "${id}", which is not a predictor. Add it to predictors.`);
    if (spec.select && !(spec.select.below > 0 && spec.select.below <= 1)) this.error(`${tag(spec)}: select.below is a P value, for example 0.1 or 0.05.`);
    if (spec.select && spec.multivariable === false) this.error(`${tag(spec)}: "select" chooses predictors for the multivariable model, so multivariable cannot be false.`);
    if (spec.backward) {
      if (family !== "logistic" && family !== "cox") this.error(`${tag(spec)}: backward selection is available for logistic and cox models only. Remove "backward" and keep the full model.`);
      if (spec.firth) this.error(`${tag(spec)}: backward selection cannot be combined with firth. Remove one of them.`);
      if (spec.multivariable === false) this.error(`${tag(spec)}: "backward" removes predictors from the multivariable model, so multivariable cannot be false.`);
      if (spec.backward.by === "p" && !(spec.backward.removeAbove > 0 && spec.backward.removeAbove < 1)) this.error(`${tag(spec)}: backward.removeAbove is a P value, for example 0.1.`);
    }
    if (spec.firth && family !== "logistic") this.error(`${tag(spec)}: firth is for logistic regression only.`);
    this.sampleSize(spec, predictors);
    if (spec.multivariable !== false) {
      for (const predictor of predictors) {
        const from = this.sources.get(predictor.id);
        const twin = from?.size === 1 ? predictors.find((p) => from.has(p.id)) : undefined;
        if (twin) this.warn(`${tag(spec)}: "${predictor.id}" is made from "${twin.id}" and both are in the same model. Keep one.`);
      }
    }
  }

  private sampleSize(spec: Extract<AnalysisSpec, { type: "regression" }>, all: PlanColumn[], name = tag(spec)): void {
    // With `select` only the kept predictors are sure to enter; the program checks the rest once P values are known.
    const predictors = spec.select ? all.filter((p) => spec.keep?.includes(p.id)) : all;
    const fewest = spec.firth ? MIN_EVENTS_FIRTH : MIN_EVENTS;
    const cost = (column: PlanColumn): number =>
      isCategorical(column) && !enteredAsNumber(column) ? Math.max(1, (this.levels(spec, column)?.length ?? column.distinct ?? 2) - 1) : 1;
    const terms = predictors.map(cost);
    const parameters = spec.multivariable === false ? Math.max(0, ...terms) : terms.reduce((a, b) => a + b, 0);
    if (parameters === 0) return;
    const rows = Math.min(this.n, ...[...predictors.map((p) => p.id), spec.outcome].map((id) => this.columns.get(id)?.present ?? this.n));
    if (rows <= parameters + 2 || rows < MIN_PATIENTS * parameters) {
      this.error(`${name}: ${parameters} coefficients cannot be estimated from ${rows} patients with data. Use at most ${coefficients(Math.max(1, Math.floor(rows / 10)))}, or only univariable models.`);
      return;
    }
    const outcome = this.columns.get(spec.outcome);
    const counts = outcome?.levels?.map((level) => level.count);
    if ((spec.family !== "logistic" && spec.family !== "cox") || !counts || counts.length !== 2) return;
    const [no, yes] = counts;
    if (no === undefined || yes === undefined) return;
    const events = spec.family === "cox" ? yes : Math.min(no, yes);
    if (events === 0) this.error(`${name}: "${spec.outcome}" never happens (or always happens), so it cannot be modelled.`);
    else if (events < fewest * parameters) {
      const text = `${name}: ${parameters} coefficients from only ${events} events (the program refuses fewer than ${fewest} events per coefficient)`;
      const most = Math.floor(events / fewest);
      // One predictor at a time, only the predictors with too many categories are lost.
      if (most === 0) this.error(`${text}. That is too few for any model: compare the groups instead.`);
      else if (spec.multivariable === false) this.warn(`${text}. Some of these models will be left out.`);
      else this.error(`${text}. Keep the exposure and the most important covariates, at most ${coefficients(most)}, or give only univariable models.`);
    }
    else if (events < 10 * parameters) this.warn(`${name}: ${(events / parameters).toFixed(1)} events per coefficient (fewer than 10), so estimates may be unstable.`);
  }

  private twoValued(spec: AnalysisSpec, id: string, role: string): PlanColumn | undefined {
    const column = this.use(spec, id, role);
    if (!column) return undefined;
    const count = this.levels(spec, column)?.length;
    if (column.kind !== "binary" && !(isCategorical(column) && count === 2)) {
      this.error(`${tag(spec)}: ${role} "${id}" must have exactly two values, but it is ${column.kind}${count ? ` with ${count} levels` : ""}. Derive a yes/no version, or choose another analysis.`);
      return undefined;
    }
    this.varies(spec, column, role);
    return column;
  }

  private timeAndEvent(spec: AnalysisSpec, timeId: string, eventId: string): void {
    const time = this.columns.get(timeId);
    const event = this.columns.get(eventId);
    if (timeId === eventId) {
      this.error(`${tag(spec)}: time and event are the same column "${timeId}".`);
      return;
    }
    if (time?.kind === "binary" && event?.kind === "continuous") {
      this.error(`${tag(spec)}: time and event are swapped: "${eventId}" is the follow-up time and "${timeId}" is the event.`);
      return;
    }
    const timeColumn = this.use(spec, timeId, "time");
    if (timeColumn && !isNumeric(timeColumn)) this.error(`${tag(spec)}: time "${timeId}" must be a length of follow-up, but it is ${timeColumn.kind}.`);
    if (timeColumn?.min !== undefined && timeColumn.min < 0) this.warn(`${tag(spec)}: time "${timeId}" has negative values; those patients will be left out.`);
    this.twoValued(spec, eventId, "event");
  }

  /** A column computed only from the outcome predicts it perfectly and says nothing. */
  private madeFromOutcome(spec: AnalysisSpec, column: PlanColumn, outcomeId: string, onlyWarn = false): void {
    const mine = this.sources.get(column.id);
    const outcomes = this.sources.get(outcomeId) ?? new Set([outcomeId]);
    const fromOutcome = mine !== undefined && [...mine].every((id) => outcomes.has(id));
    const definesOutcome = outcomes.size === 1 && outcomes.has(column.id) && column.id !== outcomeId;
    if (!fromOutcome && !definesOutcome) return;
    const message = `${tag(spec)}: "${column.id}" and "${outcomeId}" are computed from the same data, so one predicts the other by definition.`;
    if (onlyWarn) this.warn(`${message} Report it as a description, without a p-value.`);
    else this.error(`${message} Remove "${column.id}".`);
  }
}

const NO_YES = [
  { value: 0, label: "No" },
  { value: 1, label: "Yes" },
];

function walk(tree: Expr, visit: (node: Expr) => void): void {
  visit(tree);
  if (tree.kind === "unary") walk(tree.arg, visit);
  if (tree.kind === "binary") [tree.left, tree.right].forEach((side) => walk(side, visit));
  if (tree.kind === "call") tree.args.forEach((arg) => walk(arg, visit));
}

function coefficients(n: number): string {
  return n === 1 ? "1 coefficient" : `${n} coefficients`;
}

function skipsMissing(tree: Expr): boolean {
  let found = false;
  walk(tree, (node) => {
    if (node.kind === "call" && ["missing", "coalesce", "sum", "mean", "min", "max"].includes(node.fn)) found = true;
    if (node.kind === "binary" && node.op === "or") found = true;
  });
  return found;
}

/** Every value an if-chain can return, or null when it returns a calculation. */
function literalResults(tree: Expr): (string | number)[] | null {
  if (tree.type === "boolean") return [0, 1];
  if (tree.kind === "na") return [];
  if (tree.kind === "literal") return [typeof tree.value === "boolean" ? Number(tree.value) : tree.value];
  if (tree.kind === "unary" && tree.op === "+" && tree.arg.type === "boolean") return [0, 1];
  if (tree.kind === "call" && tree.fn === "if") {
    const [yes, no] = [literalResults(tree.args[1]), literalResults(tree.args[2])];
    return yes && no ? [...yes, ...no] : null;
  }
  return null;
}

/** The runner refuses models below these; the limits are its own. */
const MIN_EVENTS = 5;
const MIN_EVENTS_FIRTH = 2;
const MIN_PATIENTS = 3;

function tag(spec: AnalysisSpec): string {
  return `Analysis "${spec.id}" (${spec.type})`;
}
function quote(value: string): string {
  return `"${value}"`;
}
function listLevels(column: PlanColumn): string {
  return (column.levels ?? []).slice(0, 12).map((level) => (typeof level.value === "string" ? quote(level.value) : String(level.value))).join(", ");
}

/** A t test named for a whole table is meant for its measurements: categories in the same table keep the automatic choice, and the reverse. */
export function nameTestsByKind(plan: AnalysisPlan, context: PlanContext): AnalysisPlan {
  const kinds = new Map([...context.columns, ...plan.derivations].map((column) => [column.id, column.kind]));
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      const named = spec.type === "compare_groups" ? spec.test : undefined;
      if (spec.type !== "compare_groups" || !named || named === "auto") return spec;
      // A rank test and a test of means both suit an ordered scale; only named and yes/no categories do not.
      const fits = (id: string): boolean => (NUMERIC_TESTS.includes(named) ? !["binary", "nominal"].includes(kinds.get(id) ?? "") : kinds.get(id) !== "continuous");
      if (spec.variables.every(fits) || !spec.variables.some(fits)) return spec;
      return { ...spec, test: "auto", tests: { ...Object.fromEntries(spec.variables.filter(fits).map((id) => [id, named])), ...spec.tests } };
    }),
  };
}
