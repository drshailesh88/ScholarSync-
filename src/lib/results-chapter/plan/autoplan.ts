/**
 * A plan without any AI: column names, kinds and the words of the question.
 * Used when no model is available or its plans keep failing the checks, so it
 * prefers a short, safe plan over a clever one, and asks about its guesses.
 */
import type { AnalysisPlan, AnalysisSpec, Derivation } from "../types";
import { isCategorical, isNumeric, toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";
import { headingFor, headingNames } from "./headings";
import { withQuestions } from "./questions";
import { settleReferences } from "./references";
import { reviewPlan } from "./schema";

type Design = AnalysisPlan["design"];
/** An analysis before its headings, which are written from its contents. */
type Untitled<T = AnalysisSpec> = T extends AnalysisSpec ? Omit<T, "title" | "objective"> : never;

const GROUP_WORDS = ["group", "grp", "arm", "treatment", "intervention", "allocation", "randomised", "randomized", "exposure", "exposed", "cohort", "therapy", "regimen", "case", "control"];
const OUTCOME_WORDS = ["outcome", "result", "death", "died", "dead", "mortality", "survived", "complication", "complications", "recurrence", "relapse", "success", "successful", "successfully", "completed", "completion", "failure", "response", "cure", "cured", "healed", "readmission", "event", "stay", "los", "improvement", "remission"];
const EVENT_WORDS = ["death", "died", "dead", "mortality", "event", "status", "censor", "censored", "recurrence", "relapse", "progression", "failure", "outcome", "vital", "alive", "expired"];
const TIME_WORDS = ["time", "followup", "follow", "fu", "survival", "duration", "os", "pfs", "dfs", "rfs", "tte", "months", "days", "weeks", "years"];
const REFERENCE_WORDS = ["gold", "reference", "histopathology", "histology", "histopath", "hpe", "biopsy", "culture", "confirmed", "diagnosis", "surgical", "final", "angiography"];
const TEST_WORDS = ["test", "result", "positive", "usg", "ultrasound", "mri", "ct", "scan", "rapid", "elisa", "pcr", "fnac", "smear", "sign"];
const SCORE_WORDS = ["score", "index", "scale", "ratio", "level", "marker", "titre", "titer"];
const CONFOUNDER_WORDS = ["age", "sex", "gender", "bmi", "smoking", "smoker", "diabetes", "diabetic", "dm", "hypertension", "htn", "severity", "stage", "grade", "asa", "comorbidity"];
/** Questions that ask what goes with a yes/no outcome, rather than what a treatment does. */
const EXPLAINS = /predict|risk factor|determinant|biomarker|\bmarkers?\b|associated with|factors (affecting|influencing)/i;
/** Paired-column markers, earliest first. */
const TIME_POINTS: [RegExp, number][] = [
  [/^(pre|preop|before|baseline|base|bl|initial|admission|adm|t0|day0|d0|wk0|m0)$/, 0],
  [/^(during|intraop|intra)$/, 0.5],
  [/^(post|postop|after|final|end|discharge|followup|fu|last)$/, 1e6],
];
const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "among", "between", "patients", "patient", "study", "does", "did", "what", "which", "who", "how", "than", "into", "their", "there", "have", "has", "its", "being", "after", "before", "undergoing", "compare", "compared", "comparison", "effect", "association", "relationship", "predict", "determine", "assess", "evaluate"]);

export function autoPlan(data: PlanData, question: string, design?: string): AnalysisPlan {
  const profile = toContext(data);
  const guide = new Guesser(profile, question, design);
  const plan = settleReferences(guide.plan(), data, question);
  const broken = new Set(
    reviewPlan(plan, profile).flatMap((issue) => (issue.severity === "error" && issue.where?.analysis ? [issue.where.analysis] : [])),
  );
  return withQuestions({ ...plan, analyses: plan.analyses.filter((spec) => !broken.has(spec.id)) }, data, { text: question, covariates: true });
}

class Guesser {
  private readonly asked: string[];
  private readonly usable: PlanColumn[];
  private readonly derivations: Derivation[] = [];
  private readonly questions: AnalysisPlan["questions"] = [];

  constructor(
    private readonly profile: PlanContext,
    private readonly question: string,
    private readonly design?: string,
  ) {
    this.asked = words(question).filter((word) => word.length > 2 && !STOP_WORDS.has(word));
    this.usable = profile.columns.filter(
      (column) =>
        !["id", "text", "date"].includes(column.kind) &&
        column.present > 0 &&
        column.distinct !== 1 &&
        !isRowNumber(column) &&
        !(column.kind === "nominal" && (column.distinct ?? column.levels?.length ?? 0) > 10),
    );
  }

  plan(): AnalysisPlan {
    const analyses: Untitled[] = [];
    const series = this.repeated();
    const inSeries = new Set(series.flatMap((s) => s.map((c) => c.id)));
    const survival = this.survivalPair();
    const diagnostic = this.diagnosticPair();
    const explained = diagnostic || survival ? undefined : this.explainedOutcome();
    const outcome = diagnostic?.reference ?? survival?.event ?? explained ?? this.outcome(inSeries);
    const exposure = diagnostic ? undefined : this.group(new Set([outcome?.id, survival?.time.id]));
    // "What predicts infection?" compares patients with and without infection.
    const group = explained && !(exposure && has(exposure, GROUP_WORDS) && this.mentioned(exposure) > 0) ? explained : exposure;
    const time = survival?.time;

    const rest = this.usable.filter((c) => c !== group && c !== outcome && c !== time);
    if (rest.length > 0 || !group) {
      analyses.push({
        id: "participants",
        type: "describe",
        variables: this.usable.map((c) => c.id),
        summary: "auto",
        rationale: "A results chapter opens by describing the patients.",
      });
    }
    if (group && rest.length > 0) {
      analyses.push({
        id: "baseline_by_group",
        type: "compare_groups",
        group: group.id,
        variables: rest.map((c) => c.id),
        summary: "auto",
        test: "auto",
        rationale: "Shows how the groups differ before looking at the outcome.",
      });
    }
    if (survival) {
      analyses.push({
        id: "survival",
        type: "survival",
        time: survival.time.id,
        event: survival.event.id,
        ...(group ? { group: group.id } : {}),
        ...(survival.time.unit ? { timeUnit: survival.time.unit } : {}),
        rationale: "Patients were followed for different lengths of time, so survival curves are used.",
      });
    } else if (group && outcome && group !== outcome) {
      analyses.push({
        id: "outcome_by_group",
        type: "compare_groups",
        group: group.id,
        variables: [outcome.id],
        summary: "auto",
        test: "auto",
        rationale: "This is the direct answer to the study question.",
      });
      // Who had the outcome is the other half of the story, for any yes/no outcome with enough patients on each side.
      const others = rest.filter((c) => !inSeries.has(c.id)).map((c) => c.id);
      if (outcome.kind === "binary" && others.length > 0 && (outcome.levels ?? []).every((level) => (level.count ?? 0) >= 10)) {
        analyses.push({
          id: "patients_by_outcome",
          type: "compare_groups",
          group: outcome.id,
          variables: others,
          summary: "auto",
          test: "auto",
          rationale: "Shows how patients with the outcome differed from those without it.",
        });
      }
    }
    if (diagnostic) analyses.push(...this.accuracy(diagnostic));
    for (const [i, measures] of series.slice(0, 6).entries()) {
      analyses.push({
        id: `change_${i + 1}`,
        type: "paired",
        measures: measures.map((c) => c.id),
        ...(group ? { group: group.id } : {}),
        test: "auto",
        rationale: "The same patients were measured more than once, so a paired test is needed.",
      });
    }
    if (outcome && !diagnostic) analyses.push(...this.models(outcome, group === outcome ? undefined : group, time, inSeries));

    return {
      question: this.question,
      design: this.guessDesign({ survival: !!survival, diagnostic: !!diagnostic, series: series.length > 0, group: !!group }),
      ...(outcome ? { primaryOutcome: outcome.id } : series[0] ? { primaryOutcome: series[0][series[0].length - 1].id } : {}),
      derivations: this.derivations,
      analyses: analyses.map((spec) => this.titled(spec)),
      questions: [...this.questions, ...this.roleQuestions(group, outcome)],
    };
  }

  private titled(spec: Untitled): AnalysisSpec {
    const heading = headingFor({ ...spec, title: "" }, headingNames(this.profile, this.derivations));
    return { ...spec, title: heading, objective: heading };
  }

  // ── Roles ────────────────────────────────────────────────────────────────
  /** Share of the column's own words that the question mentions. */
  private mentioned(column: PlanColumn): number {
    const own = [...new Set([...words(column.label), ...words(column.id)])].filter((w) => w.length > 1 && !STOP_WORDS.has(w));
    if (own.length === 0) return 0;
    const hits = own.filter((word) => this.asked.some((asked) => sameWord(asked, word))).length;
    return hits / Math.sqrt(own.length);
  }

  private best(columns: PlanColumn[], score: (column: PlanColumn) => number, atLeast: number): PlanColumn | undefined {
    let winner: PlanColumn | undefined;
    let top = atLeast;
    for (const column of columns) {
      const value = score(column);
      if (value > top || (value === top && !winner)) {
        winner = column;
        top = value;
      }
    }
    return winner;
  }

  /** Where in the question a column is named (0 = start), or 0.5 when it is not. */
  private position(column: PlanColumn): number {
    const asked = words(this.question);
    const at = asked.findIndex((word) => word.length > 2 && words(column.label).some((own) => own.length > 2 && sameWord(word, own)));
    return at < 0 || asked.length < 2 ? 0.5 : at / (asked.length - 1);
  }

  private outcome(exclude: Set<string>): PlanColumn | undefined {
    const candidates = this.usable.filter((c) => !exclude.has(c.id) && !has(c, GROUP_WORDS) && !has(c, CONFOUNDER_WORDS) && !has(c, ["month", "period", "year"]));
    return this.best(
      candidates,
      (c) => 2 * this.mentioned(c) + (has(c, OUTCOME_WORDS) ? 1.2 : 0) + (this.mentioned(c) > 0 ? this.position(c) * 0.6 : 0),
      1,
    );
  }

  /** The yes/no outcome of a question about predictors or risk factors. */
  private explainedOutcome(): PlanColumn | undefined {
    if (!EXPLAINS.test(this.question)) return undefined;
    const binary = this.usable.filter((c) => c.kind === "binary" && !has(c, CONFOUNDER_WORDS));
    // A column headed "Group" is what patients are compared by, never an outcome to be explained.
    return this.best(binary.filter((c) => !has(c, GROUP_WORDS)), (c) => 2 * this.mentioned(c) + (has(c, OUTCOME_WORDS) ? 0.8 : 0), 0.7);
  }

  private group(exclude: Set<string | undefined>): PlanColumn | undefined {
    const candidates = this.usable.filter((c) => {
      if (exclude.has(c.id) || !isCategorical(c)) return false;
      const filled = c.levels?.filter((level) => level.count === undefined || level.count >= 3).length ?? c.distinct ?? 0;
      return filled >= 2 && filled <= 6;
    });
    return this.best(
      candidates,
      (c) => 2 * this.mentioned(c) + (has(c, GROUP_WORDS) ? 1.5 : 0) + (isPlainGroup(c) ? 2 : 0) + (this.mentioned(c) > 0 ? (1 - this.position(c)) * 0.6 : 0),
      1,
    );
  }

  private survivalPair(): { time: PlanColumn; event: PlanColumn } | undefined {
    const wanted = /surviv|time to|hazard|kaplan|follow|recurrence|relapse|prognos/i.test(`${this.question} ${this.design ?? ""}`);
    const times = this.usable.filter((c) => c.kind === "continuous" && (c.min ?? 0) >= 0 && has(c, TIME_WORDS) && !has(c, ["age", "stay", "los", "surgery", "operative", "operation", "symptoms", "illness"]));
    const events = this.usable.filter((c) => c.kind === "binary" && has(c, EVENT_WORDS));
    const time = this.best(times, (c) => count(c, TIME_WORDS) + this.mentioned(c), 1);
    if (!time || events.length === 0) return undefined;
    if (!wanted && count(time, ["followup", "follow", "survival", "os", "pfs", "dfs", "rfs"]) === 0) return undefined;
    const event = this.best(events, (c) => count(c, EVENT_WORDS) + 2 * this.mentioned(c) + 0.5 * shared(c, time), 1);
    return event && (wanted || this.mentioned(event) > 0) ? { time, event } : undefined;
  }

  private diagnosticPair(): { reference: PlanColumn; tests: PlanColumn[] } | undefined {
    if (!/diagnos|sensitiv|specific|accura|detect|screening/i.test(`${this.question} ${this.design ?? ""}`)) return undefined;
    const binary = this.usable.filter((c) => c.kind === "binary");
    const reference = this.best(binary, (c) => (has(c, REFERENCE_WORDS) ? 2 : 0) + this.mentioned(c) * 0.5, 2);
    if (!reference) return undefined;
    const tests = this.usable.filter(
      (c) =>
        c !== reference &&
        !has(c, CONFOUNDER_WORDS) &&
        (this.mentioned(c) > 0.4 || (c.kind === "binary" ? has(c, TEST_WORDS) : isNumeric(c) && has(c, SCORE_WORDS))),
    );
    return tests.length > 0 ? { reference, tests } : undefined;
  }

  /** Columns that are one measurement at several times, in time order. */
  private repeated(): PlanColumn[][] {
    const families = new Map<string, { column: PlanColumn; at: number }[]>();
    for (const column of this.usable) {
      const point = timePoint(column.id) ?? timePoint(words(column.label).join("_"));
      if (!point) continue;
      const key = `${point.stem}|${column.kind}`;
      families.set(key, [...(families.get(key) ?? []), { column, at: point.at }]);
    }
    return [...families.values()]
      .filter((members) => members.length >= 2 && new Set(members.map((m) => m.at)).size === members.length)
      .filter((members) => members.every((m) => m.column.kind !== "nominal"))
      .map((members) => members.sort((a, b) => a.at - b.at).map((m) => m.column))
      .sort((a, b) => this.mentioned(b[0]) - this.mentioned(a[0]));
  }

  // ── Analyses ─────────────────────────────────────────────────────────────
  private accuracy({ reference, tests }: { reference: PlanColumn; tests: PlanColumn[] }): Untitled[] {
    const yesNo = tests.filter((c) => c.kind === "binary").map((c) => c.id);
    const markers = tests.filter((c) => c.kind !== "binary" && isNumeric(c)).map((c) => c.id);
    const specs: Untitled[] = [];
    if (yesNo.length > 0) {
      specs.push({
        id: "accuracy", type: "diagnostic",
        reference: reference.id, tests: yesNo, ci: "wilson",
        rationale: "Sensitivity and specificity describe a yes/no test against the reference standard.",
      });
    }
    if (markers.length > 0) {
      specs.push({
        id: "roc", type: "roc",
        outcome: reference.id, markers, compare: markers.length > 1, cutoff: "youden",
        ...(markers.length > 1 && Math.min(...(reference.levels ?? []).map((l) => l.count ?? 0)) >= 10 * markers.length ? { models: [{ label: "All markers together", predictors: markers }] } : {}),
        rationale: "A measurement has no single positive result, so every cut-off is examined with a ROC curve.",
      });
    }
    return specs;
  }

  private models(outcome: PlanColumn, group: PlanColumn | undefined, time: PlanColumn | undefined, inSeries: Set<string>): Untitled[] {
    const events = time ? outcome.levels?.[1]?.count : Math.min(...(outcome.levels ?? []).map((l) => l.count ?? Infinity));
    const family = time ? "cox" : outcome.kind === "binary" ? "logistic" : isNumeric(outcome) ? "linear" : undefined;
    if (!family) return [];
    const base = family === "linear" ? outcome.present : (events ?? 0);
    let budget = Math.min(8, Math.floor((Number.isFinite(base) ? base : 0) / 10));
    const chosen: PlanColumn[] = [];
    const candidates = this.usable.filter((c) => c !== outcome && c !== time && !inSeries.has(c.id) && c.present >= 0.8 * this.profile.n);
    const ranked = [
      ...(group ? [group] : []),
      ...candidates
        .filter((c) => c !== group && (has(c, CONFOUNDER_WORDS) || this.mentioned(c) > 0.4) && !has(c, OUTCOME_WORDS))
        .sort((a, b) => this.mentioned(b) - this.mentioned(a)),
    ];
    for (const column of ranked) {
      const cost = isCategorical(column) ? Math.max(1, (column.levels?.length ?? column.distinct ?? 2) - 1) : 1;
      if (cost > budget) continue;
      chosen.push(column);
      budget -= cost;
    }
    if (chosen.length === 0) return [];
    const biggest = (column: PlanColumn): string | number | undefined =>
      column.kind === "nominal" ? [...(column.levels ?? [])].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0]?.value : column.levels?.[0]?.value;
    const reference = Object.fromEntries(
      chosen.flatMap((c) => {
        const level = isCategorical(c) ? biggest(c) : undefined;
        return level === undefined ? [] : [[c.id, level] as const];
      }),
    );
    return [
      {
        id: "model",
        type: "regression",
        family,
        outcome: outcome.id,
        ...(time ? { time: time.id } : {}),
        predictors: chosen.map((c) => c.id),
        ...(Object.keys(reference).length > 0 ? { reference } : {}),
        univariable: true,
        multivariable: chosen.length > 1,
        rationale: "A regression model shows whether the association holds once other differences are allowed for.",
      },
    ];
  }

  private guessDesign(found: { survival: boolean; diagnostic: boolean; series: boolean; group: boolean }): Design {
    const said = `${this.design ?? ""} ${this.question}`.toLowerCase().replaceAll("_", " ");
    if (/random|\brct\b|\btrial\b/.test(said)) return "rct";
    if (/case.?control/.test(said)) return "case_control";
    if (/cross.?section|prevalence|survey/.test(said)) return "cross_sectional";
    if (/agreement|inter.?rater|inter.?observer|reproducib/.test(said)) return "agreement";
    if (found.diagnostic) return "diagnostic";
    if (/before.?after|pre.?post/.test(said)) return "before_after";
    if (/cohort|prospective|retrospective|follow/.test(said)) return found.survival ? "survival" : "cohort";
    if (found.survival) return "survival";
    if (found.series && !found.group) return "before_after";
    return found.group ? "cohort" : "cross_sectional";
  }

  private roleQuestions(group: PlanColumn | undefined, outcome: PlanColumn | undefined): AnalysisPlan["questions"] {
    const ask = (id: string, question: string, found: PlanColumn | undefined, pool: PlanColumn[], none: string) => ({
      id,
      question,
      options: [...new Set([...(found ? [found.label] : []), ...pool.slice(0, 8).map((c) => c.label), none])],
      assumed: found?.label ?? none,
    });
    return [
      ask("main_group", "Which column holds the groups you want to compare?", group, this.usable.filter((c) => isCategorical(c) && c !== outcome), "There are no groups"),
      ask("main_outcome", "Which column is the main outcome?", outcome, this.usable.filter((c) => c !== group && !has(c, CONFOUNDER_WORDS)), "No single outcome"),
    ];
  }
}

/** A column headed just "Group" or "Arm" is the grouping, whatever the question calls it. */
function isPlainGroup(column: PlanColumn): boolean {
  const own = words(column.label);
  return own.length === 1 && GROUP_WORDS.includes(own[0]);
}

/** "Patient number", "Sl no": a different number on every row says nothing about the patient. */
function isRowNumber(column: PlanColumn): boolean {
  return isNumeric(column) && has(column, ["number", "no", "serial", "sl", "sr"]) && has(column, ["patient", "case", "subject", "serial", "sl", "sr", "record"]) && (column.distinct ?? 0) >= 0.95 * column.present;
}

// ── Words ──────────────────────────────────────────────────────────────────
function words(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/follow[\s_-]*up/g, "followup")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Same word allowing for endings: smoke/smoking/smoker, death/deaths. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return false;
  let same = 0;
  while (same < shorter && a[same] === b[same]) same += 1;
  return same >= 4 && same >= shorter - 1 && Math.max(a.length, b.length) - same <= 3;
}

function count(column: PlanColumn, list: string[]): number {
  const own = new Set([...words(column.label), ...words(column.id)]);
  return list.filter((word) => own.has(word)).length;
}
function has(column: PlanColumn, list: string[]): boolean {
  return count(column, list) > 0;
}
function shared(a: PlanColumn, b: PlanColumn): number {
  const other = new Set(words(b.id));
  return words(a.id).filter((word) => other.has(word)).length;
}

function timePoint(id: string): { stem: string; at: number } | null {
  const parts = words(id);
  for (const [i, part] of parts.entries()) {
    const rest = [...parts.slice(0, i), ...parts.slice(i + 1)];
    const named = TIME_POINTS.find(([pattern]) => pattern.test(part));
    if (named && rest.length > 0) return { stem: rest.join("_"), at: named[1] };
    const numbered = /^(day|d|week|wk|w|month|mo|m|year|yr|y|t|hour|hr|h|visit|v|min)(\d{1,3})$/.exec(part);
    if (numbered && rest.length > 0) return { stem: rest.join("_"), at: unitDays(numbered[1]) * Number(numbered[2]) };
    const numberFirst = /^(\d{1,3})(days?|d|weeks?|wks?|w|months?|mo|m|years?|yrs?|y|hours?|hrs?|h|min)$/.exec(part);
    if (numberFirst && rest.length > 0) return { stem: rest.join("_"), at: unitDays(numberFirst[2].replace(/(?<=..)s$/, "")) * Number(numberFirst[1]) };
    const next = parts[i + 1];
    if (/^(day|week|month|year|hour|visit)$/.test(part) && next !== undefined && /^\d{1,3}$/.test(next) && rest.length > 1) {
      return { stem: [...parts.slice(0, i), ...parts.slice(i + 2)].join("_"), at: unitDays(part) * Number(next) };
    }
  }
  return null;
}

function unitDays(unit: string): number {
  if (/^(hour|hr|h)$/.test(unit)) return 1 / 24;
  if (unit === "min") return 1 / 1440;
  if (/^(week|wk|w)$/.test(unit)) return 7;
  if (/^(month|mo|m)$/.test(unit)) return 30.4;
  if (/^(year|yr|y)$/.test(unit)) return 365;
  return 1;
}
