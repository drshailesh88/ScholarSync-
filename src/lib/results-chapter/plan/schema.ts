import { z } from "zod";
import type { AnalysisPlan, AnalysisSpec, Column, Derivation, Filter } from "../types";
import { enteredAsNumber, isCategorical, isNumeric, toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";
import { SMALL_REFERENCE } from "./references";
import { columnsUsed, parseExpression, type Expr } from "../run/expression";

// ── Shape ──────────────────────────────────────────────────────────────────
const cellValue = z.union([z.string(), z.number()]);
const columnKind = z.enum(["continuous", "ordinal", "binary", "nominal", "date", "id", "text"]);
const summaryStyle = z.enum(["mean_sd", "median_iqr", "mean_se", "auto"]);
const ids = z.array(z.string());

const filterSchema = z.strictObject({
  columnId: z.string(),
  op: z.enum(["==", "!=", ">", ">=", "<", "<=", "in", "notMissing"]),
  value: z.union([cellValue, z.array(cellValue)]).optional(),
});

const derivationSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  kind: columnKind,
  expression: z.string(),
  unit: z.string().optional(),
  levels: z.array(z.strictObject({ value: cellValue, label: z.string() })).optional(),
});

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
  }),
  z.strictObject({
    ...base,
    type: z.literal("compare_groups"),
    group: z.string(),
    variables: ids,
    summary: summaryStyle.optional(),
    test: z
      .enum([
        "auto", "student_t", "welch_t", "mann_whitney", "anova", "welch_anova", "kruskal",
        "chi_square", "chi_square_yates", "fisher",
      ])
      .optional(),
    posthoc: z.enum(["none", "tukey", "bonferroni", "dunn", "holm", "games_howell"]).optional(),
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
  }),
  z.strictObject({
    ...base,
    type: z.literal("survival"),
    time: z.string(),
    event: z.string(),
    group: z.string().optional(),
    timeUnit: z.string().optional(),
    at: z.array(z.number()).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("roc"),
    outcome: z.string(),
    markers: ids,
    compare: z.boolean().optional(),
    cutoff: z.union([z.literal("youden"), z.number()]).optional(),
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
    }),
  ),
});

// Fails to compile when this schema and types.ts drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const schemaMatchesContract: Same<z.infer<typeof analysisPlanSchema>, AnalysisPlan> = true;
void schemaMatchesContract;

// ── Reading a model's reply ────────────────────────────────────────────────
export type ParsedPlan = { ok: true; plan: AnalysisPlan } | { ok: false; errors: string[] };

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
  const parsed = analysisPlanSchema.safeParse(withoutNulls(raw));
  if (parsed.success) return { ok: true, plan: parsed.data };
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
  return new Reviewer(plan, toContext(data)).run();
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
    for (const question of this.plan.questions) {
      if (question.assumed.trim() === "") {
        this.error(`Question "${question.id}" needs "assumed": the choice the plan uses until it is answered.`);
      }
    }
    return this.issues;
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
    const levels = derivation.levels ?? (derivation.kind === "binary" ? NO_YES : undefined);
    let present = this.n;
    try {
      const tree = parseExpression(derivation.expression, [...this.columns.values()].map(this.asColumn));
      const read = columnsUsed(tree);
      if (read.length === 0) this.error(`${name}: the expression uses no column.`);
      this.comparedValues(name, tree);
      this.derivedLevels(name, derivation, tree, levels);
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
    if (!results) return;
    const known = new Set(levels.map((level) => String(level.value)));
    const stray = [...new Set(results.map(String))].filter((value) => !known.has(value));
    if (stray.length > 0) {
      this.error(`${name}: the expression can give ${stray.map(quote).join(", ")}, which is not in its levels (${[...known].map(quote).join(", ")}).`);
    }
    const never = [...known].filter((value) => !results.map(String).includes(value));
    if (never.length > 0) this.error(`${name}: level ${never.map(quote).join(", ")} is listed but the expression never gives it.`);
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
    if (!column.levels || column.levels.some((level) => String(level.value) === String(value))) return;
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
    if (["==", "!=", "in"].includes(filter.op)) values.forEach((value) => this.knownLevel(`${tag(spec)} filter`, column, value));
    else if (!isNumeric(column) && column.kind !== "date") this.error(`${tag(spec)}: filter "${filter.op}" on "${column.id}" needs an ordered column. Use == or in.`);
  }

  // ── Analyses ─────────────────────────────────────────────────────────────
  private analysis(spec: AnalysisSpec): void {
    switch (spec.type) {
      case "describe": {
        const variables = this.useAll(spec, spec.variables, "variable", 1);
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
          else if (column.kind === "ordinal" && spec.method === "pearson") this.warn(`${tag(spec)}: "${column.id}" is ordinal; Spearman is safer than Pearson.`);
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
    this.sampleSize(spec, predictors);
    if (spec.multivariable !== false) {
      for (const predictor of predictors) {
        const from = this.sources.get(predictor.id);
        const twin = from?.size === 1 ? predictors.find((p) => from.has(p.id)) : undefined;
        if (twin) this.warn(`${tag(spec)}: "${predictor.id}" is made from "${twin.id}" and both are in the same model. Keep one.`);
      }
    }
  }

  private sampleSize(spec: Extract<AnalysisSpec, { type: "regression" }>, predictors: PlanColumn[]): void {
    const cost = (column: PlanColumn): number =>
      isCategorical(column) && !enteredAsNumber(column) ? Math.max(1, (this.levels(spec, column)?.length ?? column.distinct ?? 2) - 1) : 1;
    const terms = predictors.map(cost);
    const parameters = spec.multivariable === false ? Math.max(0, ...terms) : terms.reduce((a, b) => a + b, 0);
    if (parameters === 0) return;
    const rows = Math.min(this.n, ...[...predictors.map((p) => p.id), spec.outcome].map((id) => this.columns.get(id)?.present ?? this.n));
    if (rows <= parameters + 2 || rows < MIN_PATIENTS * parameters) {
      this.error(`${tag(spec)}: ${parameters} coefficients cannot be estimated from ${rows} patients with data. Use at most ${Math.max(1, Math.floor(rows / 10))} coefficient(s), or only univariable models.`);
      return;
    }
    const outcome = this.columns.get(spec.outcome);
    const counts = outcome?.levels?.map((level) => level.count);
    if ((spec.family !== "logistic" && spec.family !== "cox") || !counts || counts.length !== 2) return;
    const [no, yes] = counts;
    if (no === undefined || yes === undefined) return;
    const events = spec.family === "cox" ? yes : Math.min(no, yes);
    if (events === 0) this.error(`${tag(spec)}: "${spec.outcome}" never happens (or always happens), so it cannot be modelled.`);
    else if (events < MIN_EVENTS * parameters) {
      const text = `${tag(spec)}: ${parameters} coefficients from only ${events} events (the program refuses fewer than ${MIN_EVENTS} events per coefficient)`;
      const most = Math.floor(events / MIN_EVENTS);
      // One predictor at a time, only the predictors with too many categories are lost.
      if (most === 0) this.error(`${text}. That is too few for any model: compare the groups instead.`);
      else if (spec.multivariable === false) this.warn(`${text}. Some of these models will be left out.`);
      else this.error(`${text}. Keep the exposure and the most important covariates, at most ${most} coefficient(s), or give only univariable models.`);
    }
    else if (events < 10 * parameters) this.warn(`${tag(spec)}: ${(events / parameters).toFixed(1)} events per coefficient (fewer than 10), so estimates may be unstable.`);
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
