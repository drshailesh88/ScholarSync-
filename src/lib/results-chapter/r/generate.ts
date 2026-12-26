/**
 * Writes one R script that reads the exported clean CSV and prints every
 * number in the chapter, with standard packages and comments for a beginner.
 */
import type { AnalysisOutput, AnalysisPlan, Column, Dataset, Derivation, SampleCut } from "../types";
import { cutsOf, isCategorical, isScore, levelOfRow, levelsOf, type Finished, type SpecOf } from "../run/context";
import { expressionToR, parseExpression, R_EXPRESSION_HELPERS } from "../run/expression";
import { isBlank, prepare } from "../run/prepare";
import { compareCode, describeCode } from "./groupCode";
import { helpersFor } from "./helpers";
import { agreementCode, correlationCode, pairedCode } from "./measureCode";
import { diagnosticCode, regressionCode, rocCode, survivalCode } from "./modelCode";
import { filterCode, frameCode, isNumericColumn, note, report, rLevels, rName, rString, rVector } from "./rcode";

/** The clean data as CSV: stored codes, blanks for missing, one header row of column ids. */
export function datasetToCsv(dataset: Dataset): string {
  const quote = (v: string | number): string => {
    const s = String(v);
    return typeof v === "number" ? s : `"${s.replace(/"/g, '""')}"`;
  };
  const levels = new Map(dataset.columns.filter(isCategorical).map((c) => [c.id, levelsOf(dataset, c)]));
  const lines = dataset.rows.map((row) => dataset.columns.map((c) => {
    const v = row[c.id];
    if (isBlank(v)) return "";
    const own = levels.get(c.id);
    if (own && !isScore(c)) { const hit = levelOfRow(own, row, c.id); return hit ? quote(hit.value) : ""; }
    if (isNumericColumn(c)) { const x = Number(v); return Number.isFinite(x) ? String(x) : ""; }
    return quote(String(v).replace(/\r?\n/g, " "));
  }).join(","));
  return `${[dataset.columns.map((c) => c.id).join(","), ...lines].join("\n")}\n`;
}

/** R for one analysis, without the shared set-up. Put in AnalysisOutput.rCode. */
export function analysisCode(f: Finished, data: Dataset): string {
  const failed = f.results.length === 1 && f.results[0].key === "analysis" && f.results[0].result.status === "refused";
  const head = [`# ---- ${(f.spec.title || f.spec.id).replace(/\s+/g, " ")} ----`];
  if (failed) return [...head, note(`Not run: ${f.results[0].result.refusal ?? ""}`)].join("\n");
  const body = ((): string[] => {
    const { spec } = f;
    switch (spec.type) {
      case "describe": return describeCode(f as Finished<SpecOf<"describe">>);
      case "compare_groups": return compareCode(f as Finished<SpecOf<"compare_groups">>);
      case "regression": return regressionCode(f as Finished<SpecOf<"regression">>);
      case "survival": return survivalCode(f as Finished<SpecOf<"survival">>);
      case "roc": return rocCode(f as Finished<SpecOf<"roc">>);
      case "diagnostic": return diagnosticCode(f as Finished<SpecOf<"diagnostic">>);
      case "paired": return pairedCode(f as Finished<SpecOf<"paired">>);
      case "correlation": return correlationCode(f as Finished<SpecOf<"correlation">>);
      case "agreement": return agreementCode(f as Finished<SpecOf<"agreement">>);
    }
  })();
  const cuts = cutsOf(f.results).flatMap((c) => c.at.map((_, i) => report(`${f.spec.id}.cut.${c.id}.${i + 1}`, `cuts$${rName(c.id)}[${i + 1}]`, "Cut-off taken from the sample")));
  return [...head, frameCode(data, f.spec), ...(cuts.length ? ["", ...cuts] : []), "", body.join("\n\n")].join("\n");
}

function columnCode(data: Dataset, c: Column, frame: "d" | "raw"): string | null {
  const at = `${frame}$${rName(c.id)}`;
  if (!isCategorical(c) || isScore(c)) return null;
  const levels = rLevels(levelsOf(data, c));
  return `${at} <- factor(${at}, levels = ${rVector(levels.map((l) => l.value))},\n  labels = ${rVector(levels.map((l) => l.label))})`;
}

const CUT_SAMPLE = `# Groups made at cut-offs that come from the sample itself.
# share: 0.5 is the median, c(1/3, 2/3) the tertiles; sds: that many SDs from the mean.
cuts <- list()
cut_sample <- function(x, share = NULL, sds = NULL, upper = FALSE, own = TRUE) {
  own <- x[which(own & !is.na(x))]              # the patients who set the cut-offs
  at <- if (is.null(sds)) quantile(own, share, names = FALSE) else mean(own) + sds * sd(own)
  tiny <- 1e-9 * max(abs(x), na.rm = TRUE)      # equal numbers can differ in the last stored digit
  group <- rep(1, length(x))
  for (k in at) group <- group + (if (upper) x >= k - tiny else x > k + tiny)
  list(at = at, group = group)
}`;
const SHARES = { median: "0.5", tertiles: "c(1/3, 2/3)", quartiles: "c(1/4, 2/4, 3/4)", mean_sd: "" } as const;

function cutCode(data: Dataset, d: Derivation, cut: SampleCut, column: Column, value: string): string {
  const id = rName(d.id);
  const sds = [...new Set(cut.sd ?? [])].sort((a, b) => a - b);
  const own = cut.among?.length ? `, own = ${cut.among.map((f) => filterCode(data, f)).join(" & ")}` : "";
  return [
    note(column.cut?.text ?? d.label),
    `made <- cut_sample(with(raw, ${value}), ${cut.at === "mean_sd" ? `sds = ${rVector(sds)}` : `share = ${SHARES[cut.at]}`}${cut.equal === "upper" ? ", upper = TRUE" : ""}${own})`,
    `cuts$${id} <- made$at`,
    `raw$${id} <- ${rVector((column.levels ?? []).map((l) => l.value))}[made$group]`,
  ].join("\n");
}

const TO_CODE = [
  "to_code <- function(x, codes, labels) {   # accepts a category's code or its label",
  "  at <- match(tolower(x), tolower(codes))",
  "  codes[ifelse(is.na(at), match(tolower(x), tolower(labels)), at)]",
  "}",
].join("\n");

/** The add-on packages the script loads. */
export function packagesUsed(outputs: readonly AnalysisOutput[]): string[] {
  const body = outputs.map((o) => o.rCode).join("\n");
  return packagesIn(body, helpersFor(body));
}
function packagesIn(body: string, helpers: string): string[] {
  return [
    ...(/\b(Surv|coxph|survfit)\(/.test(body) ? ["survival"] : []),
    ...(/\b(roc|auc|ci\.auc|coords)\(/.test(body) ? ["pROC"] : []),
    ...(/\blmer\(/.test(body) ? ["lme4", "lmerTest"] : []),
    ...(/\bAnova\(/.test(helpers) ? ["car"] : []),
  ];
}

export function generateRScript(dataset: Dataset, plan: AnalysisPlan, outputs: readonly AnalysisOutput[], csvName = "clean_data.csv"): string {
  const prepared = prepare(dataset, plan);
  const made = plan.derivations.filter((d) => !prepared.failed.has(d.id));
  const columns = [...dataset.columns];
  const derived = made.map((d) => {
    const tree = parseExpression(d.expression, columns);
    const column = prepared.dataset.columns.find((c) => c.id === d.id);
    if (column) columns.push(column);
    const code = expressionToR(tree);
    if (d.cut && column?.cut) return cutCode({ ...dataset, columns }, d, d.cut, column, code);
    const value = tree.type === "boolean" ? `as.numeric(${code})` : tree.type === "date" ? `as.character(${code})` : code;
    // The rule may give stored codes or their labels; both become the codes.
    const levels = column?.levels;
    const recode = levels && tree.type === "string" && levels.some((l) => String(l.value) !== l.label)
      ? `\nraw$${rName(d.id)} <- to_code(raw$${rName(d.id)}, ${rVector(levels.map((l) => l.value))}, ${rVector(levels.map((l) => l.label))})` : "";
    return `${note(`${d.label} = ${d.expression}`)}\nraw$${rName(d.id)} <- with(raw, ${value})${recode}`;
  });
  const numeric = dataset.columns.filter(isNumericColumn).map((c) => c.id);
  const factors = prepared.dataset.columns.map((c) => columnCode(prepared.dataset, c, "d")).filter((x): x is string => x !== null);
  const body = outputs.map((o) => o.rCode).join("\n\n\n");
  const helpers = helpersFor(body);
  const packages = packagesIn(body, helpers);
  const parts = [
    [
      note(`Statistical analysis: ${(plan.studyTitle || plan.question || dataset.name).replace(/\s+/g, " ")}`),
      "#",
      note("How to use this script"),
      note(`1. Install R (https://cran.r-project.org) and RStudio. 2. Put this file and ${csvName} in the same folder. 3. In RStudio choose Session > Set Working Directory > To Source File Location. 4. Press Source. Each line printed is one number in the results chapter: its name, its value, and what it is.`),
      ...(packages.length ? ["#", note("The first time only, install the packages by running this line without the #:"), `# install.packages(${rVector(packages)})`, ...packages.map((p) => `suppressPackageStartupMessages(library(${p}))`)] : []),
    ].join("\n"),
    [
      "# ---- Settings ----",
      'DIGITS <- as.integer(Sys.getenv("DIGITS", "6"))   # significant digits to print',
      "options(warn = 1, contrasts = c(\"contr.treatment\", \"contr.poly\"))",
    ].join("\n"),
    [
      "# ---- Read the data ----",
      "# One row per patient. Blank cells are missing values (NA in R).",
      `raw <- read.csv(${rString(csvName)}, colClasses = "character", na.strings = "", check.names = FALSE)`,
      ...(numeric.length ? [`numbers <- ${rVector(numeric)}`, "raw[numbers] <- lapply(raw[numbers], as.numeric)"] : []),
    ].join("\n"),
    ...(derived.length ? ["# ---- New columns ----", ...(derived.some((d) => /(finite_only|safe_divide|row_mean|row_sum|first_present|round_half_up)\(/.test(d)) ? [R_EXPRESSION_HELPERS.trim()] : []), ...(derived.some((d) => d.includes("to_code(")) ? [TO_CODE] : []), ...(derived.some((d) => d.includes("cut_sample(")) ? [CUT_SAMPLE] : []), derived.join("\n")] : []),
    ["# ---- Name the categories ----", "# The first category of each is the reference unless a model says otherwise.", "d <- raw", ...factors].join("\n"),
    ["# ---- Small functions that print the results ----", helpers].join("\n"),
    body,
  ];
  return `${parts.join("\n\n")}\n`;
}
