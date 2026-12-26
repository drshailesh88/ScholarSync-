/**
 * A plan without any AI: column names, kinds and the words of the question.
 * Used when no model is available or its plans keep failing the checks, so it
 * prefers a short, safe plan over a clever one, and asks about its guesses.
 */
import { meaningsOf, sameMeaning } from "../ingest/terms";
import type { AnalysisPlan, AnalysisSpec, Derivation } from "../types";
import { isCategorical, isNumeric, toContext, type PlanColumn, type PlanContext, type PlanData } from "./context";
import { headingFor, headingNames } from "./headings";
import { withQuestions } from "./questions";
import { settleReferences } from "./references";
import { reviewPlan } from "./schema";

type Design = AnalysisPlan["design"];
/** An analysis before its headings, which are written from its contents. */
type Untitled<T = AnalysisSpec> = T extends AnalysisSpec ? Omit<T, "title" | "objective"> : never;

/** Columns the person has named. null means "there is none"; a missing role is worked out, or asked about. */
export interface GivenRoles {
  group?: string | null;
  outcome?: string | null;
}
/** The "assumed" answer of a question that the plan does not guess at. */
export const NOT_ANSWERED = "Not answered yet";
export const NO_GROUPS = "There are no groups";
export const NO_OUTCOME = "No single outcome";

const GROUP_WORDS = ["group", "grp", "arm", "treatment", "intervention", "allocation", "allocated", "randomised", "randomized", "randomisation", "randomization", "exposure", "exposed", "cohort", "therapy", "regimen", "case", "control"];
/** Categories that only make sense as the other side of a comparison. */
const COMPARATORS = ["control", "controls", "placebo", "sham", "usual", "routine", "standard", "conventional"];
const OUTCOME_WORDS = ["outcome", "result", "death", "died", "dead", "mortality", "survived", "complication", "complications", "recurrence", "relapse", "reinfarction", "success", "successful", "successfully", "completed", "completion", "failure", "response", "cure", "cured", "healed", "readmission", "event", "stay", "los", "improvement", "remission"];
const EVENT_WORDS = ["death", "died", "dead", "mortality", "event", "status", "censor", "censored", "recurrence", "recurred", "relapse", "progression", "failure", "outcome", "vital", "alive", "expired"];
const TIME_WORDS = ["time", "followup", "follow", "fu", "survival", "duration", "os", "pfs", "dfs", "rfs", "tte", "months", "days", "weeks", "years"];
const REFERENCE_WORDS = ["gold", "reference", "histopathology", "histology", "histopath", "hpe", "biopsy", "culture", "confirmed", "diagnosis", "surgical", "final", "angiography"];
const TEST_WORDS = ["test", "result", "positive", "usg", "ultrasound", "mri", "ct", "scan", "rapid", "elisa", "pcr", "fnac", "smear", "sign"];
const SCORE_WORDS = ["score", "index", "scale", "ratio", "level", "marker", "titre", "titer"];
const CONFOUNDER_WORDS = ["age", "sex", "gender", "bmi", "smoking", "smoker", "diabetes", "diabetic", "dm", "hypertension", "htn", "severity", "stage", "grade", "asa", "comorbidity"];
/** Words that say little about which column is meant. */
const FAINT = new Set(["day", "days", "week", "weeks", "month", "months", "year", "years", "yrs", "hour", "hours", "hrs", "min", "mins", "time", "level", "levels", "score", "scores", "rate", "number", "no", "total", "status", "type", "value", "patient", "patients", "serum", "blood", "test", "final", "baseline", "initial", "first", "post", "pre", "use", "used", "group", "groups", "outcome", "outcomes", "result", "results", "given", "done", "normal", "mean", "acute", "chronic", "disease", "clinical", "severe", "history", "count", "change", "high", "low", "new", "old", "case", "cases", "function", "status", "length", "duration", "hospital", "body", "condition", "treatment", "therapy"]);
const isFaint = (word: string): boolean => FAINT.has(word) || /^\d+(?:h|hrs?|d|w|wks?|mo?|min|yr?|yrs)?$/.test(word);
/** Categories that carry no meaning of their own. */
const PLAIN_LEVELS = new Set(["yes", "no", "y", "n", "present", "absent", "positive", "negative", "pos", "neg", "normal", "abnormal", "none", "nil", "other", "others", "unknown", "high", "low", "true", "false"]);
/** Paired-column markers, earliest first. */
const TIME_POINTS: [RegExp, number][] = [
  [/^(pre|preop|before|baseline|base|bl|initial|admission|adm|t0|day0|d0|wk0|m0)$/, 0],
  [/^(during|intraop|intra)$/, 0.5],
  [/^(post|postop|after|final|end|discharge|followup|fu|last)$/, 1e6],
];
const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "among", "between", "patients", "patient", "study", "does", "did", "what", "which", "who", "how", "than", "into", "their", "there", "have", "has", "its", "being", "after", "before", "undergoing", "compare", "compared", "comparison", "effect", "association", "relationship", "predict", "determine", "assess", "evaluate", "of", "in", "on", "at", "by", "to", "is", "it", "or", "an", "a", "as", "be", "do", "can", "whether", "using", "versus", "vs", "more", "less", "better", "higher", "lower", "find", "out", "these", "those", "different", "difference", "people", "persons", "with", "without", "adults", "women", "men"]);

export function autoPlan(data: PlanData, question: string, design?: string, given: GivenRoles = {}): AnalysisPlan {
  const profile = toContext(data);
  const guide = new Guesser(profile, question, design, given);
  const plan = settleReferences(guide.plan(), data, question);
  const broken = new Set(
    reviewPlan(plan, profile).flatMap((issue) => (issue.severity === "error" && issue.where?.analysis ? [issue.where.analysis] : [])),
  );
  const made = withQuestions({ ...plan, analyses: plan.analyses.filter((spec) => !broken.has(spec.id)) }, data, { text: question, covariates: true });
  // Everything else depends on a role nobody has settled, so that question stands first and is never squeezed out.
  const open = plan.questions.filter((q) => q.assumed === NOT_ANSWERED);
  if (open.length === 0) return made;
  return { ...made, questions: [...open, ...made.questions.filter((q) => !open.some((o) => o.id === q.id))].slice(0, Math.max(made.questions.length, open.length)) };
}

/** What was found for a role: a column, the answer that there is none, or nothing sure enough to go on. */
type Found = PlanColumn | null | "ask";

class Guesser {
  private readonly sides: Sides;
  private readonly asked: string[];
  private readonly usable: PlanColumn[];
  private readonly derivations: Derivation[] = [];
  /** In how many headings a word stands: "score" on ten columns points at none of them. */
  private readonly spread = new Map<string, number>();

  constructor(
    private readonly profile: PlanContext,
    private readonly question: string,
    private readonly design: string | undefined,
    private readonly given: GivenRoles,
  ) {
    this.sides = sidesOf(question);
    this.asked = content(question);
    this.usable = profile.columns.filter(
      (column) =>
        [given.group, given.outcome].includes(column.id) ||
        (!["id", "text", "date"].includes(column.kind) &&
          column.present > 0 &&
          column.distinct !== 1 &&
          !isRowNumber(column) &&
          !(column.kind === "nominal" && (column.distinct ?? column.levels?.length ?? 0) > 10)),
    );
    const headings = new Map(this.usable.map((c) => [timePoint(words(c.label).join("_"))?.stem ?? c.label.toLowerCase().replace(/[\s_-]*\d+$/, ""), c.label]));
    for (const label of headings.values()) for (const word of new Set(words(label))) this.spread.set(word, (this.spread.get(word) ?? 0) + 1);
  }

  plan(): AnalysisPlan {
    const analyses: Untitled[] = [];
    const series = this.repeated();
    const inSeries = new Set(series.flatMap((s) => s.map((c) => c.id)));
    const { group: foundGroup, outcome: foundOutcome, survival, diagnostic } = this.roles(series);
    const group = foundGroup === "ask" ? undefined : (foundGroup ?? undefined);
    const outcome = foundOutcome === "ask" ? undefined : (foundOutcome ?? undefined);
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
    // A model with the wrong main factor answers another question, so it waits for the groups to be settled.
    if (outcome && !diagnostic && foundGroup !== "ask") analyses.push(...this.models(outcome, group === outcome ? undefined : group, time, inSeries));

    return {
      question: this.question,
      design: this.guessDesign({ survival: !!survival, diagnostic: !!diagnostic, series: series.length > 0, group: !!group }),
      ...(outcome ? { primaryOutcome: outcome.id } : series[0] && foundOutcome !== "ask" ? { primaryOutcome: series[0][series[0].length - 1].id } : {}),
      derivations: this.derivations,
      analyses: analyses.map((spec) => this.titled(spec)),
      questions: this.roleQuestions(foundGroup, foundOutcome),
    };
  }

  private titled(spec: Untitled): AnalysisSpec {
    const heading = headingFor({ ...spec, title: "" }, headingNames(this.profile, this.derivations));
    return { ...spec, title: heading, objective: heading };
  }

  // ── Roles ────────────────────────────────────────────────────────────────
  /** How strongly some words point at a side of the question, and which of its words they answer. */
  private match(own: string[], side: string[], weigh: (word: string) => number = (w) => this.weight(w)): Match {
    let sum = 0;
    let all = 0;
    const hits = new Set<string>();
    for (const word of own) {
      const weight = weigh(word);
      all += weight;
      const direct = side.filter((s) => sameMeaning(word, s));
      let share = direct.length > 0 ? 1 : 0;
      let found = direct;
      if (share === 0) {
        for (const meaning of meaningsOf(word)) {
          const met = meaning.map((m) => side.filter((s) => sameMeaning(m, s))).filter((s) => s.length > 0);
          const mass = (list: string[]): number => list.reduce((all, w) => all + (isFaint(w) ? 0.25 : 1), 0);
          const said = mass(meaning.filter((m) => side.some((s) => sameMeaning(m, s)))) / mass(meaning);
          if (said >= 0.5 && said > share) [share, found] = [said, met.flat()];
        }
      }
      if (share === 0) {
        const spelled = side.filter((s) => meaningsOf(s).some((meaning) => meaning.some((m) => !FAINT.has(m) && sameMeaning(m, word))));
        if (spelled.length > 0) [share, found] = [0.8, spelled];
      }
      sum += weight * share;
      found.forEach((s) => hits.add(s));
    }
    return { score: all === 0 ? 0 : sum / Math.sqrt(all), hits };
  }

  private weight(word: string): number {
    return (isFaint(word) ? 0.25 : 1) / Math.sqrt(this.spread.get(word) ?? 1);
  }

  /** The heading against a side of the question. */
  private heading(column: PlanColumn, side: string[]): Match {
    return this.match(content(column.label), side);
  }

  /** The categories against it: "early" is a value of the treatment column, not its heading. */
  private categories(column: PlanColumn, side: string[]): Match {
    if (!isCategorical(column)) return NO_MATCH;
    const named = (column.levels ?? []).map((level) => this.match(levelWords(level.label), side, (w) => (isFaint(w) ? 0.25 : 1))).filter((m) => m.score >= 0.45);
    if (named.length === 0) return NO_MATCH;
    const hits = new Set(named.flatMap((m) => [...m.hits]));
    const best = Math.max(...named.map((m) => Math.min(1, m.score)));
    // Two categories named by different words are the two sides of a comparison.
    const apart = named.some((m) => named.some((other) => other !== m && [...m.hits].some((h) => !other.hits.has(h)) && [...other.hits].some((h) => !m.hits.has(h))));
    return { score: apart ? best + 0.8 : best, hits, apart };
  }

  private mentioned(column: PlanColumn): number {
    return this.heading(column, this.asked).score;
  }

  /** The best column for a side; "ask" when it is weak or another column answers the same words nearly as well. */
  private pick(ranked: Scored[], sure: number): PlanColumn | "ask" {
    const [top, ...others] = ranked;
    if (!top || top.score < sure) return "ask";
    const rival = others.find((o) => o.score >= top.score - 0.3 && o.score >= sure * 0.7 && [...o.hits].some((h) => top.hits.has(h)) && [...top.hits].every((h) => o.hits.has(h) || FAINT.has(h)));
    return rival ? "ask" : top.column;
  }

  private rank(columns: PlanColumn[], score: (column: PlanColumn) => Match): Scored[] {
    return columns
      .map((column) => ({ column, ...score(column) }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  private column(id: string | null | undefined): PlanColumn | undefined {
    return id ? this.profile.columns.find((c) => c.id === id) : undefined;
  }

  private canGroup(column: PlanColumn): boolean {
    if (!isCategorical(column)) return false;
    const filled = column.levels?.filter((level) => level.count === undefined || level.count >= 3).length ?? column.distinct ?? 0;
    return filled >= 2 && filled <= 6;
  }

  private roles(series: PlanColumn[][]): { group: Found; outcome: Found; survival?: Survival; diagnostic?: Accuracy } {
    const { given, sides } = this;
    const said = { group: given.group === null ? null : this.column(given.group), outcome: given.outcome === null ? null : this.column(given.outcome) };
    const diagnostic = said.group ? undefined : this.diagnosticPair(said.outcome);
    if (diagnostic) return { group: null, outcome: diagnostic.reference, diagnostic };

    const survival = said.outcome === null ? undefined : this.survivalPair(said.outcome, said.group ?? undefined);
    const ranked = this.rankGroups(survival);
    const plainGroup = this.usable.find((c) => isPlainGroup(c) && this.canGroup(c));
    // "Survival" and "death at 90 days" each fit several columns; the pair settles it only when the events do not compete.
    let outcome: Found = said.outcome !== undefined ? said.outcome : (survival?.event ?? this.outcome(series, said.group ?? undefined, ranked));
    let group: Found;
    if (said.group !== undefined) group = said.group;
    else if (sides.shape === "explain") {
      // "What predicts infection?" compares patients with and without infection.
      const explained = outcome !== "ask" && outcome && !survival && outcome.kind === "binary" ? outcome : null;
      group = plainGroup && !this.usable.some((c) => c !== plainGroup && !isConfounder(c) && (has(c, OUTCOME_WORDS) || this.heading(c, sides.outcome).score >= 0.6)) ? plainGroup : explained;
    } else group = this.group(ranked.filter((s) => s.column !== outcome && s.column !== survival?.time), series, outcome);

    // One column cannot be both sides of the comparison.
    if (group && group !== "ask" && group === outcome && sides.shape !== "explain" && said.group === undefined) group = "ask";
    if (outcome === undefined) outcome = null;
    return { group, outcome, ...(survival && outcome === survival.event ? { survival } : {}) };
  }

  /** Columns by how well heading and categories fit the exposure side. */
  private rankGroups(survival?: Survival): Scored[] {
    const { sides } = this;
    const parsed = sides.exposure.length > 0;
    // Two kinds of patient named in "in patients with bone and soft tissue sarcoma" are not two groups.
    const side = parsed ? sides.exposure : content(this.question.replace(/\s(?:in|among) (?:[\w-]+ ){0,3}(?:patients|people|children|women|men|adults|infants)\b.*$/i, ""));
    return this.rank(
      this.usable.filter((c) => this.canGroup(c) && c !== survival?.event),
      (c) => {
        const heading = this.heading(c, side);
        const levels = this.categories(c, side);
        const against = parsed && sides.outcome.length > 0 ? elsewhere(this.heading(c, sides.outcome).score, Math.max(heading.score, levels.score)) : 0;
        const comparator = (c.levels ?? []).some((l) => content(l.label).some((w) => COMPARATORS.includes(w)));
        const bonus = (isPlainGroup(c) ? 1.1 : has(c, GROUP_WORDS) ? 0.35 : 0) + (comparator ? 0.4 : 0);
        return { score: Math.max(heading.score, levels.score) + 0.4 * Math.min(heading.score, levels.score) + bonus - against, hits: new Set([...heading.hits, ...levels.hits]), apart: levels.apart };
      },
    );
  }

  private group(ranked: Scored[], series: PlanColumn[][], outcome: Found): Found {
    const { sides } = this;
    const parsed = sides.exposure.length > 0;
    const [top] = ranked;
    const amount = parsed ? this.rank(this.usable.filter((c) => !isCategorical(c) && c !== outcome), (c) => this.heading(c, sides.exposure))[0] : undefined;
    // An exposure that is an amount has no groups.
    if (amount && amount.score >= 0.9 && amount.score > (top?.score ?? 0)) return top && [...top.hits].some((h) => amount.hits.has(h)) ? "ask" : null;
    if (sides.shape === "describe" && !(top && top.score >= 1.1)) return null;
    if (!parsed && sides.shape === "change" && series.length > 0 && !(top && top.score >= 1)) return null;
    // In a sentence that could not be taken apart only a named group or two named categories are proof enough.
    return this.pick(parsed ? ranked : ranked.filter((s) => s.apart || isPlainGroup(s.column)), 0.85);
  }

  private outcome(series: PlanColumn[][], group: PlanColumn | undefined, groups: Scored[]): Found {
    const { sides } = this;
    if (sides.shape === "describe" && sides.outcome.length === 0) return null;
    const parsed = sides.outcome.length > 0;
    const side = parsed ? sides.outcome : this.asked;
    const last = new Map(series.flatMap((s) => s.map((c) => [c, s[s.length - 1]] as const)));
    const ranked = this.rank(
      this.usable.filter((c) => c !== group && (last.get(c) ?? c) === c && !isPlainGroup(c) && !this.isFirstOfTwo(c)),
      (c) => {
        const heading = this.heading(c, side);
        const levels = this.categories(c, side);
        const against = sides.exposure.length > 0 ? elsewhere(Math.max(this.heading(c, sides.exposure).score, this.categories(c, sides.exposure).score), Math.max(heading.score, levels.score)) : 0;
        const spread = Math.max(heading.score, levels.score);
        const long = c.kind === "continuous" && side.some((w) => /^(duration|stay|time|days|hours|delay)$/.test(w)) && (/day|hour|week|month|min/.test(c.unit ?? "") || words(c.label).some((w) => /^(days?|hours?|hrs?|weeks?|months?|mins?|minutes|duration|time|los|stay)$/.test(w)));
        const bonus = spread > 0 ? (has(c, OUTCOME_WORDS) ? 0.25 : 0) + (long ? 0.35 : 0) + 0.4 * Math.min(heading.score, levels.score) : 0;
        // Age and sex are only ever outcomes when nothing else is meant.
        return { score: spread + bonus - against - (has(c, CONFOUNDER_WORDS) && !sides.outcome.some((w) => sameMeaning(w, "severity")) ? 0.4 : 0), hits: new Set([...heading.hits, ...levels.hits]) };
      },
    );
    // Not taken apart: the column that best fits the groups is not the outcome too.
    const free = parsed ? ranked : ranked.filter((s) => has(s.column, OUTCOME_WORDS) && !(groups[0] && groups[0].apart && groups[0].column === s.column));
    const found = this.pick(free, parsed ? 0.6 : 1.1);
    // One word out of "spontaneous preterm birth within 21 days" does not make "age at delivery" the answer.
    const strong = side.filter((w) => !isFaint(w));
    const covered = strong.filter((w) => free[0]?.hits.has(w)).length;
    return found !== "ask" && covered < strong.length * 0.4 && !has(found, OUTCOME_WORDS) ? "ask" : found;
  }

  /** "HbA1c 0" beside "HbA1c 12": the starting value is never the outcome. */
  private isFirstOfTwo(column: PlanColumn): boolean {
    const stem = /^(.*?[a-z)])[\s_-]*0$/i.exec(column.label)?.[1].toLowerCase();
    return stem !== undefined && this.usable.some((c) => c !== column && c.label.toLowerCase().startsWith(stem) && /^[\s_-]*[1-9]\d*$/.test(c.label.slice(stem.length)));
  }

  private survivalPair(outcome?: PlanColumn, group?: PlanColumn): Survival | undefined {
    const text = `${this.question} ${this.design ?? ""}`;
    const wanted = /surviv(al|orship)\b|time to (?!hospital|surgery|presentation)|hazard|kaplan|prognos/i.test(text);
    const loosely = wanted || /follow|recurrence|relapse/i.test(text);
    const times = this.usable.filter((c) => c.kind === "continuous" && c !== outcome && c !== group && (c.min ?? 0) >= 0 && has(c, TIME_WORDS) && !has(c, ["age", "stay", "los", "surgery", "operative", "operation", "symptoms", "illness", "recovery"]));
    const side = this.sides.outcome.length > 0 ? this.sides.outcome : this.asked;
    const events = outcome
      ? [outcome].filter((c) => c.kind === "binary" && (wanted || has(c, EVENT_WORDS)))
      : this.usable.filter((c) => c.kind === "binary" && c !== group && (has(c, EVENT_WORDS) || (wanted && this.sides.outcome.length > 0 && this.heading(c, side).score >= 0.6)));
    const time = this.best(times, (c) => count(c, TIME_WORDS) + this.mentioned(c), 1);
    if (!time || events.length === 0) return undefined;
    if (!loosely && count(time, ["followup", "follow", "survival", "os", "pfs", "dfs", "rfs"]) === 0) return undefined;
    const ranked = this.rank(events, (c) => {
      const heading = this.heading(c, side);
      return { score: Math.min(1, count(c, EVENT_WORDS)) + 2 * Math.max(heading.score, this.categories(c, side).score) + 0.5 * shared(c, time), hits: heading.hits };
    });
    const [event, second] = ranked;
    if (!event || (second && !outcome && second.score >= event.score - 0.2)) return undefined;
    return outcome || wanted || event.hits.size > 0 ? { time, event: event.column } : undefined;
  }

  private diagnosticPair(given: PlanColumn | null | undefined): Accuracy | undefined {
    if (!this.sides.accuracy && !/diagnostic/i.test(this.design ?? "")) return undefined;
    if (given === null) return undefined;
    const { reference: named, exposure, outcome } = this.sides;
    const binary = given ? [given].filter((c) => c.kind === "binary") : this.usable.filter((c) => c.kind === "binary");
    const reference = this.best(
      binary,
      (c) => (has(c, REFERENCE_WORDS) ? 1.5 : 0) + 2 * this.heading(c, named).score + Math.max(this.heading(c, outcome).score, this.categories(c, outcome).score) - 1.5 * this.heading(c, exposure).score,
      given ? -Infinity : 1.5,
    );
    if (!reference) return undefined;
    const tests = this.usable.filter(
      (c) =>
        c !== reference &&
        !has(c, CONFOUNDER_WORDS) &&
        (this.heading(c, exposure).score > 0.4 || (exposure.length === 0 && this.mentioned(c) > 0.4) || (c.kind === "binary" ? has(c, TEST_WORDS) && !has(c, REFERENCE_WORDS) : isNumeric(c) && has(c, SCORE_WORDS))),
    );
    return tests.length > 0 ? { reference, tests } : undefined;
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

  /** Every column is offered, likeliest first: the one that is missing is the one the person needs. */
  private roleQuestions(group: Found, outcome: Found): AnalysisPlan["questions"] {
    const ask = (id: string, question: string, found: Found, pool: PlanColumn[], none: string) => ({
      id,
      question,
      options: [...new Set([...(found && found !== "ask" ? [found.label] : []), ...pool.map((c) => c.label), none])],
      assumed: found === "ask" ? NOT_ANSWERED : (found?.label ?? none),
    });
    const order = (ranked: Scored[], columns: PlanColumn[]): PlanColumn[] => [...new Set([...ranked.map((s) => s.column).filter((c) => columns.includes(c)), ...columns])];
    const side = this.sides.outcome.length > 0 ? this.sides.outcome : this.asked;
    const outcomes = this.rank(this.usable, (c) => {
      const heading = this.heading(c, side);
      return { ...heading, score: Math.max(heading.score, this.categories(c, side).score) + (has(c, OUTCOME_WORDS) ? 0.5 : 0) };
    });
    const both = [
      ask("main_group", "Which column holds the groups you want to compare?", group, order(this.rankGroups(), this.usable.filter((c) => isCategorical(c))), NO_GROUPS),
      ask("main_outcome", "Which column is the main outcome?", outcome, order(outcomes, this.usable), NO_OUTCOME),
    ];
    return both.sort((a, b) => Number(b.assumed === NOT_ANSWERED) - Number(a.assumed === NOT_ANSWERED));
  }
}

/** What fits the other side of the question better than its own counts against a column. */
const elsewhere = (other: number, own: number): number => Math.max(0, other - own / 2) * 0.8;

interface Match {
  score: number;
  /** The words of the question that were answered. */
  hits: Set<string>;
  /** Two categories were named by different words. */
  apart?: boolean;
}
interface Scored extends Match {
  column: PlanColumn;
}
interface Survival {
  time: PlanColumn;
  event: PlanColumn;
}
interface Accuracy {
  reference: PlanColumn;
  tests: PlanColumn[];
}
const NO_MATCH: Match = { score: 0, hits: new Set() };

/** A column headed just "Group" or "Arm" is the grouping, whatever the question calls it. */
function isPlainGroup(column: PlanColumn): boolean {
  const own = words(column.label);
  return own.length === 1 && GROUP_WORDS.includes(own[0]);
}

const isConfounder = (column: PlanColumn): boolean => has(column, CONFOUNDER_WORDS);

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
    .replace(/\bc\s*[/&]\s*s\b/g, "culture")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The words that carry meaning. */
function content(text: string): string[] {
  return [...new Set(words(text))].filter((word) => (word.length > 1 || /\d/.test(word)) && !STOP_WORDS.has(word));
}

/** "<12h" is the early side of a time limit and ">12h" the late one. */
function levelWords(label: string): string[] {
  const own = content(label).filter((w) => !PLAIN_LEVELS.has(w) && !/^\d+$/.test(w));
  if (/^\s*(<|≤|within|up ?to|less than|before)/i.test(label)) return [...own, "early"];
  if (/^\s*(>|≥|after|more than|beyond)/i.test(label)) return [...own, "late"];
  return own;
}

// ── The question taken apart ───────────────────────────────────────────────
interface Sides {
  /** What is compared or thought to act. */
  exposure: string[];
  /** What it is thought to act on. */
  outcome: string[];
  /** The standard a test is held against. */
  reference: string[];
  shape: "effect" | "explain" | "change" | "describe" | null;
  accuracy: boolean;
}

/** Where the outcome ends and the setting begins. */
const SETTING = /\s(?:in|among|amongst)\s(?:the |a |an |all |our |adult |elderly |older |young |hospitali[sz]ed |severe |acute |chronic |healthy |newly |post\w* |pre\w* |rural |urban )*(?:\S+ ){0,3}?(?:patients?|people|persons?|children|infants?|neonates?|babies|women|men|mothers?|girls|boys|adults?|adolescents?|students?|subjects?|participants?|individuals|cases|population|hospitals?|icu|clinic|centre|center|eyes|pregnan\w+|diabetics?|trial|study)\b.*$|\s(?:among|undergoing|admitted|awaiting|attending|following|using|treated)\s.*$|\s(?:after|before|during|at|within|over|following)\s.*$|\s(?:a|an) (?:randomi[sz]ed|prospective|retrospective|cross|case|cohort|comparative|observational)\b.*$/;
const ACTS = "(?:significantly |also |really |further )?(?:reduc|lower|decreas|increas|improv|shorten|prolong|affect|prevent|delay|influenc|impact|protect|predict|caus|lead|led|result|alter|chang|worsen|raise|hasten|accelerat|minimi[sz]|achiev|provid|have|has|show|associated|related|linked|correlat|better|superior|inferior|worse|effective|safe|more likely|less likely|more common|less common)\\w*";
const JOINS = /^(?:s|es|ing|ed|ion|d)?\s*(?:against|with|to|in|than|for|on|a|an|the|of|at)?\s+/;

/** A question with several aims is read by its first, which is the main one. */
function sidesOf(question: string): Sides {
  const [first] = question.split(/[,;]? and (?:then |also )?to (?=[a-z]+ )|; /i);
  const main = partsOf(first);
  return main.shape || main.accuracy || first === question ? main : partsOf(question);
}

function partsOf(question: string): Sides {
  const text = question.toLowerCase().replace(/follow[\s-]*up/g, "followup").replace(/\(([a-z0-9-]{2,10})\)/g, "$1").replace(/\([^)]*\)/g, " ").replace(/[()"“”]/g, " ").replace(/[?.]+\s*$/, "").replace(/\s+/g, " ").trim();
  const accuracy = /\bdiagnostic (?:accuracy|value|utility|performance|role|yield|ability|test)|\bsensitivity (?:and|,) ?specificity|\baccuracy\b|\b(?:gold|reference) standard|\b(?:for|in|of) (?:detecting|diagnosing|screening|the diagnosis of|the detection of)\b|\b(?:can|does|do|could) [^?]*\b(?:detect|diagnose)\b|\bis the (?:reference|gold)/.test(text);
  const sides: Sides = { exposure: [], outcome: [], reference: [], shape: null, accuracy };
  const set = (exposure: string, outcome: string, shape: Sides["shape"] = "effect"): Sides => ({ ...sides, exposure: content(trim(exposure)), outcome: content(trim(outcome)), shape });

  if (accuracy) {
    const named = /(?:with|using|against|compared (?:with|to)|and) ([^,;]+?) (?:as|being) (?:the )?(?:gold|reference|criterion)/.exec(text) ?? /([^,;.?]+?) (?:is|was|as) (?:the )?(?:gold|reference)/.exec(text) ?? /(?:compared (?:with|to)|against) ([^,;]+)/.exec(text);
    const test = /(?:accuracy|value|utility|performance|role|yield|specificity|sensitivity|ability) of (.+?) (?:for|in|to|with|compared|against|as)\b/.exec(text) ?? /\b(?:can|does|do|could) (.+?) (?:detect|diagnose|predict)/.exec(text);
    const target = /(?:detecting|diagnosing|screening|diagnosis of|detection of|detect|diagnose|\bfor|\bin) (.+?)(?:,| with | compared | against | using | in |\?|$)/.exec(test ? text.slice(test.index + test[0].length - 4) : text);
    return { ...sides, reference: content(named?.[1] ?? ""), exposure: content(test?.[1] ?? ""), outcome: content(target?.[1] ?? "") };
  }

  // What explains an outcome: the outcome is all that is named.
  const explains =
    /(?:risk factors?|predictors?|determinants?|prognostic factors?|causes) (?:for|of|associated with|affecting|influencing) (.+)$/.exec(text) ??
    /(?:factors?|variables|characteristics|markers?|biomarkers?)(?: [\w-]+){0,4}? (?:associated with|affecting|influencing|influences?|affects?|predicting|predicts?|related to|determining|contributing to|responsible for|linked to) (.+)$/.exec(text) ??
    /^(?:what|which)(?: [\w-]+)? (?:predicts?|determines?|influences?|affects?|causes?|leads? to|explains?) (.+)$/.exec(text);
  if (explains) return set("", explains[1], "explain");

  const change = /^(?:the |to (?:study|assess|evaluate|measure|see|find) )*(?:change|improvement|reduction|difference)s? in (.+?) (?:after|before|following|over|with|from) (.+)$/.exec(text);
  if (change && !/\b(?:versus|vs|between|compared)\b/.test(text)) return { ...set("", change[1], "change") };

  // "Is infection more common in urticaria than in healthy people?", "whether growth differs between A and B".
  const differs =
    /(?:\b(?:is|are|was|were|does|do|did|whether|if) )(?:the )?(.+?) (?:is |are )?(?:more|less|higher|lower|greater|worse|better|different|raised|reduced|increased|elevated)(?: \w+)? (?:in|among|with) (.+ (?:than|versus|compared (?:with|to)) .+)$/.exec(text) ??
    /(?:\b(?:does|do|did|whether|if|how) )(?:the )?(.+?) (?:differs?|varies|vary|changes?) (?:between|among|with|across|by) (.+)$/.exec(text);
  if (differs) return set(untilSetting(differs[2]), differs[1]);

  const related = /(?:association|relation(?:ship)?|correlation|link)s? (?:of|between) (.+?) (?:with|and|to) (.+)$/.exec(text);
  if (related) return set(related[1], related[2]);

  const effect = /(?:effects?|impact|influence|efficacy|effectiveness|role|benefits?|comparison|compare|value|use) (?:of )?(.+?) (?:on|upon|in (?=\w+ing )|for (?=\w+ing )|for|in terms of|with respect to|with regard to|regarding) (.+)$/.exec(text);
  const between = /(?:compare |comparison of |difference in |differences in |compared? the )(.+?) (?:between|in|among) (.+? (?:and|versus|vs) .+)$/.exec(text);
  if (between && !/ (?:and|versus|vs) /.test(between[1])) return set(untilSetting(between[2]), between[1]);
  if (effect) return set(effect[1], effect[2]);

  // "Early versus late tracheostomy and duration of ventilation", "Mortality with restrictive versus liberal oxygen".
  const against = /^(.*?) (?:versus|vs\.?|compared (?:with|to)|as compared (?:with|to)|or) (.+)$/.exec(text);
  const acting = new RegExp(`^(?:.*?\\b(?:whether|if|does|do|did|is|are|can|could|will|would) (?:the )?)(.+?)\\s(?:not )?(${ACTS})\\b(.*)$`).exec(text);
  if (acting && acting[1].split(" ").length <= 14 && !/^(?:its?|their|they|this|these|those)\b/.test(acting[1])) {
    // What stands before "compared with" and what stands after it are both the exposure.
    return set(acting[1], ending(acting[3]) || acting[2]);
  }
  if (against) {
    const [, left, right] = against;
    const after = /^(.+?)(?: and |,|:| in terms of | for | on | in | with respect to )(.+)$/.exec(right);
    const before = /^(.+?) (?:in|with|after|between|on|among|of) (.+)$/.exec(left);
    if (before && !after) return set(`${before[2]} ${right}`, before[1]);
    if (after && /[:,]| and /.test(right)) return set(`${left} ${after[1]}`, after[2]);
    if (before) return set(`${before[2]} ${after?.[1] ?? right}`, before[1]);
    if (after) return set(`${left} ${after[1]}`, after[2]);
    return set(`${left} ${right}`, "");
  }
  const withOut = /^(.+?) (?:in|of|among) .*?(with (?:and|or) without .+)$/.exec(text) ?? /^(.+?) (with (?:and|or) without .+)$/.exec(text);
  if (withOut) return set(withOut[2], withOut[1]);
  const aimed = /^(.+?) (?:for|in) (?:reducing|preventing|improving|lowering|the prevention of|the reduction of) (.+)$/.exec(text);
  if (aimed) return set(aimed[1], aimed[2]);
  const split = /^(.+?) (?:by|according to|stratified by) ((?:[\w-]+ ){0,3}[\w-]+)$/.exec(text);
  if (split) return set(split[2], split[1]);

  const alone = /(?:effects?|impact|influence|efficacy|effectiveness|role|outcomes?) of (.+)$/.exec(text);
  if (alone) return set(alone[1], "", null);
  if (/\b(?:profile|prevalence|incidence|spectrum|describe|frequency|burden)\b|(?:clinical|demographic) (?:characteristics|pattern)/.test(text)) {
    const prevalence = /(?:prevalence|incidence|frequency|burden) of (.+?)(?: and |,|$)/.exec(text);
    return set("", prevalence?.[1] ?? "", "describe");
  }
  return sides;
}

/** A side without the setting it was studied in. */
function trim(side: string): string {
  const cut = side.replace(SETTING, "").trim();
  return cut === "" ? side : cut;
}
function untilSetting(side: string): string {
  return side.replace(/ (?:for|in terms of|with respect to|regarding) .*$/, "");
}
/** "reduces the risk of infection" → "infection". */
function ending(rest: string): string {
  return rest.replace(JOINS, " ").replace(/\b(?:risk|rate|incidence|occurrence|need|number|chance|likelihood)s? of\b/g, " ").trim();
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
    if (/^\d{1,3}$/.test(part) && next !== undefined && /^(days?|weeks?|wks?|months?|mo|years?|yrs?|hours?|hrs?|h|min)$/.test(next) && rest.length > 1) {
      return { stem: [...parts.slice(0, i), ...parts.slice(i + 2)].join("_"), at: unitDays(next.replace(/(?<=..)s$/, "")) * Number(part) };
    }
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
