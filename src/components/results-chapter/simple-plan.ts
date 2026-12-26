/**
 * What the person is told when the full plan did not come, what is kept of
 * their work when it comes later, and what the chapter says until then.
 */
import type { LeftOut } from "@/lib/results-chapter/plan/coverage";
import { columnsOf } from "@/lib/results-chapter/plan/questions";
import type { OpeningNotice } from "@/lib/results-chapter/opening";
import type { AnalysisPlan, AnalysisSpec, Derivation } from "@/lib/results-chapter/types";
import type { MissReason, PlanMiss, Study } from "./study";

/** After this many tries the work goes on without asking again. */
export const TRIES = 2;
/** The server stops waiting for a plan after 4½ minutes. */
const SLOW_AFTER = 240_000;

/** Why no full plan came, told from the message that came instead and from how long it took. */
export function missReason(messages: string, elapsed: number, stopped: boolean): MissReason {
  if (stopped) return "stopped";
  if (elapsed >= SLOW_AFTER || /time[d]?[ -]?out|\babort|took too long|deadline/i.test(messages)) return "slow";
  if (/readable plan|fit the data|stopped early/i.test(messages)) return "unreadable";
  return "busy";
}

const TIMES = ["", "", "twice", "three times", "four times", "five times"];
const times = (tries: number) => TIMES[tries] ?? `${tries} times`;

/** What happened, as a heading. */
export function missTitle({ reason, tries, of }: PlanMiss): string {
  if (reason === "stopped") return of === "answers" ? "This is the plan from before your answers" : "This is the simple plan";
  const often = tries >= TRIES ? ` ${times(tries)}` : "";
  if (of === "answers") {
    if (reason === "slow") return `Fitting the plan to your answers took too long${often}`;
    return often ? `The plan could not be fitted to your answers${often}` : "The plan could not be fitted to your answers just now";
  }
  if (reason === "slow") return `The full plan took too long${often}`;
  if (reason === "unreadable") return `The full plan could not be read${often}`;
  return often ? `The full plan could not be made${often}` : "The full plan could not be made just now";
}

const CAUSE: Record<MissReason, string> = {
  slow: "It was stopped after several minutes of waiting.",
  busy: "The planning service is busy or out of reach.",
  unreadable: "A reply came, but it could not be used.",
  stopped: "You chose not to wait.",
};

const hasMethods = (study: Pick<Study, "methods">) => study.methods.trim() !== "";

/** What stands in its place, in one or two sentences. */
export function missText(miss: PlanMiss, study: Pick<Study, "methods">): string {
  if (miss.of === "answers") return `${CAUSE[miss.reason]} This is still the plan from before your answers, so check each analysis against them.`;
  return `${CAUSE[miss.reason]} This is a simpler plan, made from the names of your columns. ${hasMethods(study) ? "It does not follow your Methods." : "It has not been checked against your protocol."}`;
}

export const SIMPLE = "Made from a simple plan";

/** Said in the chapter itself, so that the Word file, Studio, the R script and a saved copy carry it too. */
export function simpleNotice(methods: boolean): OpeningNotice {
  const text = methods
    ? "The analyses in this chapter were chosen from the names of the columns. The Methods were not followed. Compare every analysis with the Methods before this chapter is submitted."
    : "The analyses in this chapter were chosen from the names of the columns. The Methods were not followed, because none were given. Compare every analysis with the protocol before this chapter is submitted.";
  return { text: `<b>${SIMPLE}.</b> ${text}`, script: `${SIMPLE}. ${text}` };
}

// ── What the person did to the simple plan, carried into the full one ───────
const sameColumns = (a: AnalysisSpec, b: AnalysisSpec): boolean => {
  const [x, y] = [new Set(columnsOf(a)), new Set(columnsOf(b))];
  return a.type === b.type && x.size === y.size && [...x].every((id) => y.has(id));
};
const text = (value: unknown) => JSON.stringify(value);
/** Ids are whole strings in a plan, or whole words in a formula. */
const withId = <T,>(value: T, from: string, to: string): T => JSON.parse(text(value).replace(new RegExp(`(?<![\\w])${from}(?![\\w])`, "g"), to)) as T;

function free(id: string, taken: readonly string[]): string {
  let next = id;
  for (let n = 2; taken.includes(next); n++) next = `${id}_${n}`;
  return next;
}

/** The columns worked out by hand or by the simple plan that an analysis stands on. */
function needs(spec: AnalysisSpec, derivations: Derivation[]): Derivation[] {
  const found = new Set<string>(columnsOf(spec));
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of derivations.filter((x) => found.has(x.id))) {
      for (const other of derivations) {
        if (!found.has(other.id) && new RegExp(`\\b${other.id}\\b`).test(d.expression)) grew = Boolean(found.add(other.id));
      }
    }
  }
  return derivations.filter((d) => found.has(d.id));
}

/**
 * Puts the person's own changes to the simple plan into the full one. `made` is
 * the simple plan as it was before they touched it.
 */
export function keepEdits(made: AnalysisPlan, mine: AnalysisPlan, full: AnalysisPlan): { plan: AnalysisPlan; kept: string[]; leftOut: LeftOut[] } {
  const before = new Map(made.analyses.map((a) => [a.id, a]));
  const edited = mine.analyses.filter((a) => text(before.get(a.id)) !== text(a));
  const removed = made.analyses.filter((a) => !mine.analyses.some((m) => m.id === a.id));
  const taken = full.analyses.filter((a) => removed.some((r) => sameColumns(a, r)) && !edited.some((e) => sameColumns(a, e)));
  let analyses = full.analyses.filter((a) => !taken.includes(a));
  let derivations = full.derivations;

  for (const original of edited) {
    let spec = original;
    const renamed = new Map<string, string>();
    for (const d of needs(spec, mine.derivations)) {
      const expression = [...renamed].reduce((e, [from, to]) => withId(e, from, to), d.expression);
      const there = derivations.find((x) => x.id === d.id);
      if (there && there.expression === expression && text(there.cut) === text(d.cut)) continue;
      const id = there ? free(d.id, [...derivations.map((x) => x.id), ...mine.derivations.map((x) => x.id)]) : d.id;
      if (id !== d.id) {
        renamed.set(d.id, id);
        spec = { ...withId(spec, d.id, id), title: spec.title, rationale: spec.rationale };
      }
      derivations = [...derivations, { ...d, id, expression }];
    }
    const twin = analyses.find((a) => sameColumns(a, spec));
    const host = twin ? undefined : analyses.find((a) => a.type === "compare_groups" && spec.type === "compare_groups" && a.group === spec.group && text(a.filter ?? []) === text(spec.filter ?? []) && spec.variables.every((v) => a.variables.includes(v)));
    if (twin) analyses = analyses.map((a) => (a === twin ? { ...spec, id: twin.id } : a));
    else if (host?.type === "compare_groups" && spec.type === "compare_groups") {
      const tests = { ...host.tests, ...spec.tests };
      analyses = analyses.map((a) => (a === host ? { ...host, ...(Object.keys(tests).length > 0 ? { tests } : {}) } : a));
    } else analyses = [...analyses, { ...spec, id: free(spec.id, analyses.map((a) => a.id)) }];
  }
  return {
    plan: { ...full, analyses, derivations },
    kept: edited.map((a) => a.title),
    leftOut: taken.map((a) => ({ what: a.title, why: "You took it out of the simple plan." })),
  };
}

/** Answers that the full plan's questions still ask for: the same question, or one that stands on a column of the sheet. */
export function answersToKeep(answers: Study["answers"], before: AnalysisPlan["questions"], after: AnalysisPlan["questions"]): Study["answers"] {
  return Object.fromEntries(
    Object.entries(answers).flatMap(([id, answer]): [string, string][] => {
      const asked = before.find((q) => q.id === id)?.question.trim();
      const same = after.find((q) => q.question.trim() === asked);
      if (same) return [[same.id, answer]];
      return /^(blanks|ready)_/.test(id) && !after.some((q) => q.id === id) ? [[id, answer]] : [];
    }),
  );
}
