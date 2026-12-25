/** An analysis plan in words a resident uses, and the edits they can make to it. */
import type { AnalysisPlan, AnalysisSpec, AnalysisType, Column, Dataset, Derivation, Filter } from "@/lib/results-chapter/types";
import { listText } from "@/lib/results-chapter/write/format";

/** What the plan can point at: the sheet's columns and the ones made from them. */
export type PlanColumns = Pick<Column, "id" | "label" | "kind" | "levels" | "unit">[];

export function planColumns(dataset: Dataset, derivations: Derivation[]): PlanColumns {
  return [...dataset.columns, ...derivations.filter((d) => !dataset.columns.some((c) => c.id === d.id))];
}

export const labelOf = (columns: PlanColumns, id: string): string => columns.find((c) => c.id === id)?.label ?? id;

const isCategory = (c: PlanColumns[number]) => c.kind === "binary" || c.kind === "nominal" || c.kind === "ordinal";
const isNumber = (c: PlanColumns[number]) => c.kind === "continuous" || c.kind === "ordinal";
const isTwoWay = (c: PlanColumns[number]) => c.kind === "binary" || (isCategory(c) && c.levels?.length === 2);
const isUsable = (c: PlanColumns[number]) => c.kind !== "id" && c.kind !== "text" && c.kind !== "date";

// ── What each kind of analysis is made of ──────────────────────────────────
export interface Role {
  key: string;
  label: string;
  many: boolean;
  optional?: boolean;
  /** Order matters (first, second, ... measurement). */
  ordered?: boolean;
  accepts: (column: PlanColumns[number]) => boolean;
}

export interface Choice {
  key: string;
  label: string;
  options: { value: string; label: string }[];
}

interface KindOfAnalysis {
  /** The question it answers; also its name in the "Add" menu. */
  name: string;
  hint: string;
  roles: Role[];
  choices: Choice[];
}

const SUMMARY: Choice = {
  key: "summary",
  label: "Show measurements as",
  options: [
    { value: "auto", label: "Whichever suits each one" },
    { value: "mean_sd", label: "Mean ± SD" },
    { value: "median_iqr", label: "Median (IQR)" },
    { value: "mean_se", label: "Mean ± SE" },
  ],
};

export const ANALYSES: Record<AnalysisType, KindOfAnalysis> = {
  describe: {
    name: "Describe the patients",
    hint: "Counts, means and medians for everyone",
    roles: [{ key: "variables", label: "Columns to describe", many: true, accepts: isUsable }],
    choices: [SUMMARY],
  },
  compare_groups: {
    name: "Compare groups",
    hint: "Two or more separate groups of patients",
    roles: [
      { key: "group", label: "Groups", many: false, accepts: isCategory },
      { key: "variables", label: "What to compare", many: true, accepts: isUsable },
    ],
    choices: [
      {
        key: "test",
        label: "Test",
        options: [
          { value: "auto", label: "Let the data decide" },
          { value: "student_t", label: "Student's t test" },
          { value: "welch_t", label: "Welch's t test" },
          { value: "mann_whitney", label: "Mann-Whitney U test" },
          { value: "anova", label: "One-way ANOVA" },
          { value: "welch_anova", label: "Welch's ANOVA" },
          { value: "kruskal", label: "Kruskal-Wallis test" },
          { value: "chi_square", label: "Chi-square test" },
          { value: "chi_square_yates", label: "Chi-square with Yates correction" },
          { value: "fisher", label: "Fisher's exact test" },
        ],
      },
      {
        key: "posthoc",
        label: "Pairs of groups",
        options: [
          { value: "", label: "Only if the overall test is significant" },
          { value: "none", label: "Do not compare pairs" },
          { value: "tukey", label: "Tukey" },
          { value: "bonferroni", label: "Bonferroni" },
          { value: "holm", label: "Holm" },
          { value: "games_howell", label: "Games-Howell" },
          { value: "dunn", label: "Dunn" },
        ],
      },
      SUMMARY,
    ],
  },
  paired: {
    name: "Before and after",
    hint: "The same patients measured more than once",
    roles: [
      { key: "measures", label: "Measurements, earliest first", many: true, ordered: true, accepts: isUsable },
      { key: "group", label: "Compare the change between", many: false, optional: true, accepts: isCategory },
    ],
    choices: [
      {
        key: "test",
        label: "Test",
        options: [
          { value: "auto", label: "Let the data decide" },
          { value: "paired_t", label: "Paired t test" },
          { value: "wilcoxon_signed_rank", label: "Wilcoxon signed-rank test" },
          { value: "mcnemar", label: "McNemar's test" },
          { value: "mcnemar_exact", label: "McNemar's exact test" },
          { value: "cochran_q", label: "Cochran's Q test" },
          { value: "rm_anova", label: "Repeated-measures ANOVA" },
          { value: "friedman", label: "Friedman test" },
          { value: "lmm", label: "Linear mixed model" },
        ],
      },
    ],
  },
  correlation: {
    name: "Relationship between measurements",
    hint: "Do two numbers rise and fall together?",
    roles: [
      { key: "variables", label: "Measurements", many: true, accepts: isNumber },
      { key: "with", label: "Against", many: true, optional: true, accepts: isNumber },
      { key: "by", label: "Also within each group of", many: false, optional: true, accepts: isCategory },
    ],
    choices: [
      {
        key: "method",
        label: "Method",
        options: [
          { value: "auto", label: "Let the data decide" },
          { value: "pearson", label: "Pearson" },
          { value: "spearman", label: "Spearman" },
          { value: "kendall", label: "Kendall" },
        ],
      },
    ],
  },
  regression: {
    name: "What predicts an outcome",
    hint: "Several factors considered together",
    roles: [
      { key: "outcome", label: "Outcome", many: false, accepts: isUsable },
      { key: "time", label: "Follow-up time (Cox only)", many: false, optional: true, accepts: isNumber },
      { key: "predictors", label: "Predictors", many: true, accepts: isUsable },
    ],
    choices: [
      {
        key: "family",
        label: "Model",
        options: [
          { value: "logistic", label: "Logistic: a yes/no outcome" },
          { value: "linear", label: "Linear: a measured outcome" },
          { value: "poisson", label: "Poisson: a count" },
          { value: "cox", label: "Cox: time to an event" },
        ],
      },
    ],
  },
  survival: {
    name: "Time to an event",
    hint: "Kaplan-Meier curves and the log-rank test",
    roles: [
      { key: "time", label: "Follow-up time", many: false, accepts: isNumber },
      { key: "event", label: "Event", many: false, accepts: isTwoWay },
      { key: "group", label: "Compare curves between", many: false, optional: true, accepts: isCategory },
    ],
    choices: [],
  },
  roc: {
    name: "Best cut-off for a marker",
    hint: "ROC curve, area under it and a cut-off",
    roles: [
      { key: "outcome", label: "Condition to detect", many: false, accepts: isTwoWay },
      { key: "markers", label: "Markers", many: true, accepts: isNumber },
    ],
    choices: [],
  },
  diagnostic: {
    name: "Test against the gold standard",
    hint: "Sensitivity, specificity and predictive values",
    roles: [
      { key: "reference", label: "Gold standard", many: false, accepts: isTwoWay },
      { key: "tests", label: "Tests to check", many: true, accepts: isTwoWay },
    ],
    choices: [
      {
        key: "ci",
        label: "Confidence interval",
        options: [
          { value: "wilson", label: "Wilson" },
          { value: "clopper_pearson", label: "Exact (Clopper-Pearson)" },
        ],
      },
    ],
  },
  agreement: {
    name: "Agreement between observers",
    hint: "Kappa, intraclass correlation, Bland-Altman",
    roles: [{ key: "raters", label: "Observers or methods", many: true, accepts: isUsable }],
    choices: [
      {
        key: "method",
        label: "Method",
        options: [
          { value: "auto", label: "Let the data decide" },
          { value: "kappa", label: "Cohen's or Fleiss' kappa" },
          { value: "weighted_kappa", label: "Weighted kappa" },
          { value: "icc", label: "Intraclass correlation (ICC)" },
          { value: "bland_altman", label: "Bland-Altman" },
          { value: "cronbach", label: "Cronbach's alpha" },
        ],
      },
    ],
  },
};

/** The spec's own keys, for reading and changing one by name. */
type Fields = Record<string, unknown>;
const fields = (spec: AnalysisSpec): Fields => spec as unknown as Fields;

export function roleValue(spec: AnalysisSpec, key: string): string[] {
  const value = fields(spec)[key];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return typeof value === "string" && value ? [value] : [];
}
export function choiceValue(spec: AnalysisSpec, key: string): string {
  const value = fields(spec)[key];
  return typeof value === "string" ? value : "";
}

/** Sets one key; an empty value removes it. */
export function withField(spec: AnalysisSpec, key: string, value: string | string[] | undefined): AnalysisSpec {
  const next: Fields = { ...fields(spec) };
  const role = ANALYSES[spec.type].roles.find((r) => r.key === key);
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0 && role?.optional)) delete next[key];
  else next[key] = value;
  // Settings for single columns go with those columns, and one test chosen for all replaces them.
  const { variables, predictors, tests, keep } = next as { variables?: string[]; predictors?: string[]; tests?: Record<string, string>; keep?: string[] };
  if (key === "test") delete next.tests;
  if (key === "variables" && tests) next.tests = Object.fromEntries(Object.entries(tests).filter(([id]) => variables?.includes(id)));
  if (key === "predictors" && keep) next.keep = keep.filter((id) => predictors?.includes(id));
  return next as unknown as AnalysisSpec;
}

// ── Sentences ──────────────────────────────────────────────────────────────
const quote = (columns: PlanColumns, ids: string[], most = 6): string => {
  const names = ids.map((id) => labelOf(columns, id));
  return names.length > most ? `${names.slice(0, most - 1).join(", ")} and ${names.length - most + 1} more` : listText(names);
};

function groupsOf(columns: PlanColumns, id: string): string {
  const levels = columns.find((c) => c.id === id)?.levels ?? [];
  const label = labelOf(columns, id);
  return levels.length >= 2 && levels.length <= 4 ? `${label} (${levels.map((l) => l.label).join(" / ")})` : label;
}

/** What the analysis does, in one sentence. */
export function sentence(spec: AnalysisSpec, columns: PlanColumns): string {
  switch (spec.type) {
    case "describe":
      return `Describe ${quote(columns, spec.variables)} in all patients.`;
    case "compare_groups":
      return `Compare ${quote(columns, spec.variables)} between the groups of ${groupsOf(columns, spec.group)}.`;
    case "paired":
      return `Follow the same patients across ${quote(columns, spec.measures)}${spec.group ? `, and compare the change between the groups of ${groupsOf(columns, spec.group)}` : ""}.`;
    case "correlation":
      return spec.with?.length
        ? `See whether ${quote(columns, spec.variables)} ${spec.variables.length === 1 ? "rises or falls" : "rise or fall"} with ${quote(columns, spec.with)}.`
        : `See whether ${quote(columns, spec.variables)} rise or fall together.`;
    case "regression":
      return `Find which of ${quote(columns, spec.predictors)} are linked to ${labelOf(columns, spec.outcome)}${spec.multivariable === false ? ", one at a time" : ", one at a time and then together"}.`;
    case "survival":
      return `Follow patients over ${labelOf(columns, spec.time)} until ${labelOf(columns, spec.event)}${spec.group ? `, comparing the groups of ${groupsOf(columns, spec.group)}` : ""}.`;
    case "roc":
      return `See how well ${quote(columns, spec.markers)} detect${spec.markers.length === 1 ? "s" : ""} ${labelOf(columns, spec.outcome)}, and find the best cut-off.`;
    case "diagnostic":
      return `Check ${quote(columns, spec.tests)} against ${labelOf(columns, spec.reference)} as the gold standard.`;
    case "agreement":
      return `Measure how closely ${quote(columns, spec.raters)} agree.`;
  }
}

/** Checks name analyses and columns by id; the screen already shows which one is meant, so say it with the column names. */
export function plainMessage(message: string, columns: PlanColumns): string {
  const text = message
    .replace(/^(Analysis|Derivation) "[^"]*"(?: \([^)]*\))?:\s*/, "")
    .replace(/"([^"]+)"/g, (whole, id: string) => (columns.some((c) => c.id === id) ? `"${labelOf(columns, id)}"` : whole));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** An expression with column names in place of ids. */
export const expressionInWords = (expression: string, columns: PlanColumns): string =>
  expression.replace(/[A-Za-z_]\w*/g, (word) => columns.find((c) => c.id === word)?.label ?? word);

const optionLabel = (type: AnalysisType, key: string, value: string): string => ANALYSES[type].choices.find((c) => c.key === key)?.options.find((o) => o.value === value)?.label ?? value;

/** The test that will be used, or how it will be chosen. */
export function testInWords(spec: AnalysisSpec, columns: PlanColumns): string {
  const kindsOf = (ids: string[]) => columns.filter((c) => ids.includes(c.id));
  const named = (key: string) => ANALYSES[spec.type].choices.find((c) => c.key === key)?.options.find((o) => o.value === choiceValue(spec, key))?.label;
  switch (spec.type) {
    case "describe":
      return "No test: mean ± SD or median (IQR), and n (%)";
    case "compare_groups":
      return [
        spec.test && spec.test !== "auto"
          ? `${named("test")}`
          : comparisonTests(kindsOf(spec.variables.filter((id) => !spec.tests?.[id])), columns.find((c) => c.id === spec.group)?.levels?.length ?? 2),
        ...Object.entries(spec.tests ?? {}).map(([id, test]) => `${optionLabel(spec.type, "test", test)} for ${labelOf(columns, id)}`),
      ].join("; ");
    case "paired":
      return spec.test && spec.test !== "auto"
        ? `${named("test")}`
        : pairedTests(kindsOf(spec.measures).every(isCategory), spec.measures.length);
    case "correlation":
      return spec.method && spec.method !== "auto" ? `${named("method")} correlation` : "Pearson when both are bell-shaped, Spearman when not";
    case "regression":
      return [
        { logistic: "Logistic regression, odds ratios", linear: "Linear regression, coefficients", poisson: "Poisson regression, rate ratios", cox: "Cox regression, hazard ratios" }[spec.family],
        ...(spec.firth ? ["Firth's method, made for few events"] : []),
        ...(spec.select ? [`only factors with P below ${spec.select.below} on their own go into the adjusted model${spec.keep?.length ? `, and ${quote(columns, spec.keep)} always` : ""}`] : []),
      ].join("; ");
    case "survival":
      return `${spec.group ? "Kaplan-Meier curves with the log-rank test" : "Kaplan-Meier curve"}${spec.ratePer ? `; events per ${spec.ratePer.toLocaleString("en-IN")} units of follow-up` : ""}`;
    case "roc":
      return `${spec.models?.length ? `Logistic model${spec.models.length > 1 ? "s" : ""} combining ${spec.models.map((m) => quote(columns, m.predictors)).join("; and ")}. ` : ""}` + (typeof spec.cutoff === "number" ? `ROC curve, cut-off fixed at ${spec.cutoff}` : "ROC curve, cut-off by Youden's index");
    case "diagnostic":
      return "Sensitivity, specificity, predictive values and accuracy with 95% CI";
    case "agreement":
      return spec.method && spec.method !== "auto" ? `${named("method")}` : "Kappa for categories, ICC and Bland-Altman for numbers";
  }
}

function comparisonTests(variables: PlanColumns, groups: number): string {
  const parts: string[] = [];
  if (variables.some((c) => !isCategory(c))) {
    parts.push(groups > 2 ? "one-way ANOVA when values are bell-shaped, Kruskal-Wallis when not" : "t test when values are bell-shaped, Mann-Whitney when not");
  }
  if (variables.some(isCategory)) parts.push("chi-square for categories, or Fisher's exact when counts are small");
  const text = parts.join("; ");
  if (text.startsWith("t test")) return text;
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Chosen when you add a column";
}

function pairedTests(categories: boolean, times: number): string {
  if (categories) return times > 2 ? "Cochran's Q test" : "McNemar's test";
  return times > 2 ? "Repeated-measures ANOVA when values are bell-shaped, Friedman when not" : "Paired t test when the changes are bell-shaped, Wilcoxon signed-rank when not";
}

const OPERATORS: Record<Filter["op"], string> = {
  "==": "is", "!=": "is not", ">": "is above", ">=": "is at least", "<": "is below", "<=": "is at most", in: "is one of", notMissing: "is recorded",
};
export const FILTER_WORDS = OPERATORS;

export function filterInWords(filter: Filter, columns: PlanColumns): string {
  const column = columns.find((c) => c.id === filter.columnId);
  const name = (v: string | number) => column?.levels?.find((l) => String(l.value) === String(v))?.label ?? String(v);
  const value = filter.value === undefined ? "" : ` ${listText((Array.isArray(filter.value) ? filter.value : [filter.value]).map(name), "or")}`;
  return `${labelOf(columns, filter.columnId)} ${OPERATORS[filter.op]}${value}`;
}

// ── Edits ──────────────────────────────────────────────────────────────────
export function newAnalysis(type: AnalysisType, plan: AnalysisPlan, columns: PlanColumns): AnalysisSpec {
  const taken = new Set(plan.analyses.map((a) => a.id));
  let number = plan.analyses.length + 1;
  while (taken.has(`added_${number}`)) number += 1;
  const kind = ANALYSES[type];
  const spec: Fields = { id: `added_${number}`, type, title: kind.name };
  if (type === "regression") {
    spec.family = "logistic";
    spec.univariable = true;
    spec.multivariable = true;
  }
  const used = new Set<string>();
  const outcome = columns.find((c) => c.id === plan.primaryOutcome);
  for (const role of kind.roles) {
    if (role.optional) continue;
    if (role.many) {
      spec[role.key] = [];
      continue;
    }
    const isOutcome = role.key === "outcome" || role.key === "event" || role.key === "reference";
    const wanted = type === "regression" ? isTwoWay : role.accepts;
    const pick = (isOutcome && outcome && wanted(outcome) ? outcome : undefined) ?? columns.find((c) => wanted(c) && !used.has(c.id));
    if (pick) used.add(pick.id);
    spec[role.key] = pick?.id ?? "";
  }
  return spec as unknown as AnalysisSpec;
}

/**
 * Trades places between two columns wherever one plays a part, so that choosing
 * a different group or outcome leaves the old one among the variables.
 */
export function exchangeColumns(plan: AnalysisPlan, from: string, to: string): AnalysisPlan {
  const trade = (id: string) => (id === from ? to : id === to ? from : id);
  const analyses = plan.analyses.map((spec) => {
    let next = spec;
    for (const role of ANALYSES[spec.type].roles) {
      const now = roleValue(spec, role.key);
      const traded = [...new Set(now.map(trade))];
      if (traded.join("\n") !== now.join("\n")) next = withField(next, role.key, role.many ? traded : traded[0]);
    }
    return next;
  });
  return { ...plan, ...(plan.primaryOutcome ? { primaryOutcome: trade(plan.primaryOutcome) } : {}), analyses };
}

export function replaceAnalysis(plan: AnalysisPlan, spec: AnalysisSpec): AnalysisPlan {
  return { ...plan, analyses: plan.analyses.map((a) => (a.id === spec.id ? spec : a)) };
}

export function moveAnalysis(plan: AnalysisPlan, id: string, by: -1 | 1): AnalysisPlan {
  const at = plan.analyses.findIndex((a) => a.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= plan.analyses.length) return plan;
  const analyses = [...plan.analyses];
  [analyses[at], analyses[to]] = [analyses[to], analyses[at]];
  return { ...plan, analyses };
}

export const DESIGNS: { value: AnalysisPlan["design"]; label: string }[] = [
  { value: "cross_sectional", label: "Cross-sectional" },
  { value: "case_control", label: "Case-control" },
  { value: "cohort", label: "Cohort" },
  { value: "rct", label: "Randomised trial" },
  { value: "before_after", label: "Before and after" },
  { value: "diagnostic", label: "Diagnostic accuracy" },
  { value: "survival", label: "Survival" },
  { value: "agreement", label: "Agreement" },
  { value: "other", label: "Other" },
];
