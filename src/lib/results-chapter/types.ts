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
  /** Set by the program on a column made with `Derivation.cut`: the cut-offs that were used. */
  cut?: CutUsed;
}

export interface CutUsed {
  /** The cut-offs, lowest first. */
  at: number[];
  /** Patients whose values set them. */
  n: number;
  /** Columns the groups were made from. */
  from: string[];
  /** One sentence for the reader: where the cut-offs are and where an equal value falls. */
  text: string;
  /** The same for the Methods, without the numbers. */
  method: string;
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
  /**
   * Turns the number that `expression` gives (a column such as "age", or a
   * change such as "ldl_after - ldl_before") into groups, with the cut-offs
   * worked out from this sample. `kind` is then "ordinal", or "binary" for two
   * groups. `levels` may name the groups, lowest first, with values 1, 2, 3...;
   * without it they are named from the cut-offs, e.g. "≤ 54.5".
   */
  cut?: SampleCut;
}

/** Cut-offs worked out from the sample itself. */
export interface SampleCut {
  /** median: 2 groups; tertiles: 3; quartiles: 4; mean_sd: one more than `sd` has numbers. */
  at: "median" | "tertiles" | "quartiles" | "mean_sd";
  /**
   * For "mean_sd" only: where to cut, in SDs from the mean, smallest first.
   * [2] cuts at mean + 2 SD, [-1] at mean - 1 SD, [-1, 1] at both, [0] at the mean.
   */
  sd?: number[];
  /** Group that a value equal to a cut-off joins. Default "lower" (≤ goes with the lower group). */
  equal?: "lower" | "upper";
  /** Patients whose values set the cut-offs, e.g. healthy controls only. Default: everyone with a value. */
  among?: Filter[];
}

/** A published value, given by the resident, to compare the sample with. */
export interface Norm {
  /** Mean in the column's own unit; for categories the proportion, between 0 and 1. */
  value: number;
  /**
   * For categories: the stored value of the level counted. Needed unless the two
   * categories read yes and no (or present/absent, positive/negative, true/false,
   * done/not done); any other column is refused without it, never guessed.
   */
  level?: string | number;
  /** Where the value comes from, in the resident's words. Printed under the table. */
  source?: string;
  /**
   * Numbers: "one_sample_t" or "signed_rank" (the norm is then a median).
   * Categories: "exact_binomial" or "z_proportion". "auto" is the t test, or signed
   * rank for a small sample that is not normal; for categories the exact test.
   */
  test?: "auto" | "one_sample_t" | "signed_rank" | "exact_binomial" | "z_proportion";
}

/**
 * Backward selection: start from the full model and remove one predictor at a
 * time. "p" removes the least significant while its P is above `removeAbove`
 * (0.10 is usual); "aic" removes whichever lowers the AIC most.
 */
export type BackwardSelection =
  | { by: "p"; removeAbove: number; /** Default "lr", the likelihood-ratio test. */ test?: "lr" | "wald" }
  | { by: "aic" };

interface SpecBase {
  id: string;
  title: string;
  /** Which study objective this answers. */
  objective?: string;
  filter?: Filter[];
  /** Why this analysis: taught to the resident in plain words. */
  rationale?: string;
}

/** "both": mean ± SD and median (IQR) on two lines under each measurement. The test is chosen as for "auto". */
export type SummaryStyle = "mean_sd" | "median_iqr" | "mean_se" | "both" | "auto";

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
      /** Published values to compare the sample with, by column id; these need not be in `variables`. */
      norms?: Record<string, Norm>;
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
      /**
       * True when the groups have an order that matters: periods, stages, doses,
       * grades. The order is that of the levels of `group`, first to last. Every
       * variable then gets a test for trend beside its overall test, in the same
       * table and sentence, whichever of the two is significant. Needs three or
       * more groups with patients. `group` should be "ordinal"; a "nominal" one is
       * accepted only when the numbers in its labels rise or fall from level to
       * level (2001-2005, 2006-2010; Stage I, II, III). Otherwise the trend is
       * refused with the reason and the overall test stands alone.
       */
      ordered?: boolean;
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
      /** Always in the multivariable model, whatever `select` or `backward` does. */
      keep?: string[];
      /** Enter only predictors whose univariable P is below this value. */
      select?: { below: number };
      /** Backward selection, logistic and cox only; after `select` if both are given. The full model is reported beside it. */
      backward?: BackwardSelection;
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
