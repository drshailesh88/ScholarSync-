/**
 * Shared contract for "Master Chart → results chapter".
 *
 * raw file → RawWorkbook → (ingest) CleanResult → (plan) AnalysisPlan
 *   → (run) AnalysisOutput[] → (write) ResultsChapter → Studio / Word
 *
 * Rules every module keeps:
 *  - Pure TypeScript, no Node-only API in src/lib/results-chapter (it runs in
 *    the browser too, so patient rows need never leave the user's machine).
 *  - A printed number always comes from an AnalysisOutput. Model prose may refer
 *    to a number only through a {{analysisId.path}} placeholder.
 *  - When a choice is not determined by the data, state it in `choices`.
 *  - Refuse (status "refused") rather than print a misleading model.
 */

export type Cell = string | number | boolean | null;
export type Row = Record<string, string | number | null>;

export interface RawSheet {
  name: string;
  /** Rectangular grid. Dates are ISO strings, blanks are null. */
  rows: Cell[][];
}
export interface RawWorkbook {
  fileName: string;
  sheets: RawSheet[];
}

// ── Cleaned data ───────────────────────────────────────────────────────────
export type ColumnKind =
  | "continuous"
  | "ordinal"
  | "binary"
  | "nominal"
  | "date"
  | "id"
  | "text";

export interface Level {
  /** Value stored in Dataset.rows. */
  value: string | number;
  label: string;
}

export interface Column {
  /** Stable, unique, valid as an R name: /^[a-z][a-z0-9_]*$/ */
  id: string;
  /** Heading as the user typed it, tidied. */
  label: string;
  kind: ColumnKind;
  unit?: string;
  /** Ordered for ordinal; for binary the second level is the "event". */
  levels?: Level[];
  decimals?: number;
  missing: number;
  /** Zero-based column index in the original sheet. */
  sourceIndex: number;
}

export interface Dataset {
  name: string;
  columns: Column[];
  rows: Row[];
}

export interface CleaningChange {
  /** 1-based row in the original sheet, null for a whole-column change. */
  row: number | null;
  columnId: string | null;
  before: Cell;
  after: Cell;
  rule: string;
  /** One plain sentence for the resident. */
  reason: string;
  /** True when a person must confirm (e.g. an implausible value). */
  needsReview: boolean;
}

export interface CleanResult {
  dataset: Dataset;
  changes: CleaningChange[];
  /** Columns removed because they identify a patient (name, phone, MRN...). */
  removedIdentifiers: string[];
  questions: CleaningQuestion[];
}

export interface CleaningQuestion {
  id: string;
  columnId: string | null;
  question: string;
  options: string[];
  /** What was assumed so the user can carry on without answering. */
  assumed: string;
}

// ── Analysis plan ──────────────────────────────────────────────────────────
export interface Filter {
  columnId: string;
  op: "==" | "!=" | ">" | ">=" | "<" | "<=" | "in" | "notMissing";
  value?: string | number | (string | number)[];
}

/** A derived column computed before analysis (e.g. BMI, age ≥ 60). */
export interface Derivation {
  id: string;
  label: string;
  kind: ColumnKind;
  /** Arithmetic/comparison expression over column ids. Parsed, never eval'd. */
  expression: string;
  unit?: string;
  levels?: Level[];
}

interface SpecBase {
  id: string;
  title: string;
  /** Which study objective this answers. */
  objective?: string;
  filter?: Filter[];
  /** Why this analysis: taught to the resident in plain words. */
  rationale?: string;
}

export type SummaryStyle = "mean_sd" | "median_iqr" | "mean_se" | "auto";

export type GroupTest =
  | "auto"
  | "student_t"
  | "welch_t"
  | "mann_whitney"
  | "anova"
  | "welch_anova"
  | "kruskal"
  | "chi_square"
  | "chi_square_yates"
  | "fisher";

export type AnalysisSpec =
  | (SpecBase & {
      type: "describe";
      variables: string[];
      summary?: SummaryStyle;
    })
  /** "Table 1": variables by group, choosing or using the stated test. */
  | (SpecBase & {
      type: "compare_groups";
      group: string;
      variables: string[];
      summary?: SummaryStyle;
      test?: GroupTest;
      /** Test for one variable, by column id; wins over `test`. */
      tests?: Record<string, GroupTest>;
      posthoc?: "none" | "tukey" | "bonferroni" | "dunn" | "holm" | "games_howell";
    })
  /** Same patients measured more than once; columns in time order. */
  | (SpecBase & {
      type: "paired";
      measures: string[];
      group?: string;
      test?:
        | "auto"
        | "paired_t"
        | "wilcoxon_signed_rank"
        | "mcnemar"
        | "mcnemar_exact"
        | "cochran_q"
        | "rm_anova"
        | "friedman"
        | "lmm";
    })
  | (SpecBase & {
      type: "correlation";
      variables: string[];
      with?: string[];
      method?: "auto" | "pearson" | "spearman" | "kendall";
      /** Also report the correlations inside each group of this column. */
      by?: string;
    })
  | (SpecBase & {
      type: "regression";
      family: "linear" | "logistic" | "poisson" | "cox";
      outcome: string;
      /** Follow-up time, for cox. */
      time?: string;
      predictors: string[];
      /** Reference level per categorical predictor. */
      reference?: Record<string, string | number>;
      univariable?: boolean;
      multivariable?: boolean;
      /** Always in the multivariable model, whatever `select` does. */
      keep?: string[];
      /** Enter only predictors whose univariable P is below this value. */
      select?: { below: number };
      /** Firth's penalised likelihood, for few events; logistic only. */
      firth?: boolean;
    })
  | (SpecBase & {
      type: "survival";
      time: string;
      event: string;
      group?: string;
      timeUnit?: string;
      /** Times at which to print survival probabilities. */
      at?: number[];
      /** Also report events per this much person-time, e.g. 1000. */
      ratePer?: number;
    })
  | (SpecBase & {
      type: "roc";
      outcome: string;
      markers: string[];
      compare?: boolean;
      cutoff?: "youden" | number;
      /** Logistic models scored as markers beside the single ones. */
      models?: { label: string; predictors: string[] }[];
    })
  | (SpecBase & {
      type: "diagnostic";
      reference: string;
      tests: string[];
      ci?: "wilson" | "clopper_pearson";
    })
  | (SpecBase & {
      type: "agreement";
      raters: string[];
      method?: "auto" | "kappa" | "weighted_kappa" | "icc" | "bland_altman" | "cronbach";
    });

export type AnalysisType = AnalysisSpec["type"];

export interface AnalysisPlan {
  studyTitle?: string;
  question: string;
  design:
    | "cross_sectional"
    | "case_control"
    | "cohort"
    | "rct"
    | "before_after"
    | "diagnostic"
    | "survival"
    | "agreement"
    | "other";
  primaryOutcome?: string;
  derivations: Derivation[];
  analyses: AnalysisSpec[];
  /** Things only the resident or guide can decide; asked before running. */
  questions: {
    id: string;
    question: string;
    options: string[];
    /** With `multiple`, the chosen options joined by "; ". */
    assumed: string;
    /** Several options may be chosen; no option may then contain ";". */
    multiple?: boolean;
  }[];
}

// ── Results ────────────────────────────────────────────────────────────────
export interface Interval {
  low: number;
  high: number;
  level: number;
}

export interface Estimate {
  /** e.g. "odds_ratio", "mean_difference", "auc", "hazard_ratio". */
  name: string;
  label: string;
  value: number;
  se?: number;
  ci?: Interval;
  p?: number;
}

/** One test or model run by the engine. */
export interface StatResult {
  /** e.g. "welch_t", "fisher", "cox". */
  method: string;
  /** e.g. "Welch's t test". */
  label: string;
  n: number;
  statistic?: { name: string; value: number; df?: number | [number, number] };
  p?: number;
  estimates: Estimate[];
  /** Method-specific numbers (group summaries, coefficients, curves...). */
  details: Record<string, unknown>;
  /** Settings a reader needs to reproduce it: "continuity correction: no". */
  choices: string[];
  /** Checks run and what they showed. */
  assumptions: { name: string; passed: boolean | null; detail: string }[];
  warnings: string[];
  status: "ok" | "refused";
  refusal?: string;
}

export interface TableCell {
  text: string;
  /** Exact number(s) behind the text, for tracing and scoring. */
  values?: number[];
  align?: "left" | "center" | "right";
  bold?: boolean;
  indent?: number;
  colSpan?: number;
}

export interface ResultTable {
  id: string;
  title: string;
  header: TableCell[][];
  rows: TableCell[][];
  footnotes: string[];
}

export interface ResultFigure {
  id: string;
  title: string;
  legend: string;
  /** Self-contained SVG, fonts by family name, light background. */
  svg: string;
  width: number;
  height: number;
}

export interface AnalysisOutput {
  spec: AnalysisSpec;
  results: { key: string; result: StatResult }[];
  tables: ResultTable[];
  figures: ResultFigure[];
  /** R that reproduces every number in `results` from the exported CSV. */
  rCode: string;
}

export interface TeachingNote {
  analysisId: string;
  /** What the test is, why it was chosen, how to read it. Plain words. */
  what: string;
  why: string;
  howToRead: string;
  viva: { question: string; answer: string }[];
}

export type ChapterBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "table"; tableId: string }
  | { type: "figure"; figureId: string };

export interface ResultsChapter {
  title: string;
  blocks: ChapterBlock[];
  tables: ResultTable[];
  figures: ResultFigure[];
  methodsParagraph: string;
  teaching: TeachingNote[];
  rScript: string;
  warnings: string[];
}
