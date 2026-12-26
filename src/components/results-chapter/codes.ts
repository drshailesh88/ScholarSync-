/**
 * What the numbers in coded columns mean. A code read the wrong way round
 * reverses every result, so each one the plan uses is confirmed by a person,
 * and until then the chapter says that it is provisional.
 */
import type { IngestResult } from "@/lib/results-chapter/ingest";
import { headingFor, headingNames } from "@/lib/results-chapter/plan/headings";
import { toContext } from "@/lib/results-chapter/plan/context";
import { QUESTION } from "@/lib/results-chapter/ingest/columns";
import { columnsOf } from "@/lib/results-chapter/plan/questions";
import type { AnalysisOutput, AnalysisPlan, Column, Dataset, Level, ResultsChapter } from "@/lib/results-chapter/types";
import { impossibleIn, listed, NOT_FINAL, type ImpossibleValue } from "./impossible";
import { BLANKS_OPEN, listedBlanks, type OpenBlank } from "./open-blanks";
import { ANALYSES, roleValue } from "./plan-words";

export interface CodedColumn {
  id: string;
  label: string;
  levels: Level[];
  /** Patients per code, in the order of `levels`. */
  counts: number[];
  missing: number;
  /** It sets the direction of a comparison or a ratio. */
  directs: boolean;
  /** The second level is counted as having the event. */
  isEvent: boolean;
  confirmed: boolean;
  /** What in the sheet says the codes may be the other way round. */
  doubt: string | null;
  /** Grades 1 to 3 are their own names: shown as recorded they mislead nobody. */
  isGrade: boolean;
}

/** Codes that no one has explained, and what rests on them. */
export interface OpenCodes {
  /** The column, or the question asked about it. */
  label: string;
  columns: string[];
  analyses: string[];
}

/** Still in need of an answer, and until then the results that use it are provisional. */
export const isOpen = (column: CodedColumn): boolean => !column.confirmed && !column.isGrade;

/** Adds the columns that worked-out columns were made from. */
function withSources(ids: Iterable<string>, plan: Pick<AnalysisPlan, "derivations">): Set<string> {
  const all = new Set(ids);
  const wait = [...all];
  for (let id = wait.pop(); id !== undefined; id = wait.pop()) {
    const expression = plan.derivations.find((d) => d.id === id)?.expression;
    for (const word of expression?.match(/[a-z][a-z0-9_]*/gi) ?? []) {
      if (all.has(word)) continue;
      all.add(word);
      wait.push(word);
    }
  }
  return all;
}

/** Every column that a result of this plan rests on. */
export const columnsIn = (plan: AnalysisPlan): Set<string> => withSources(plan.analyses.flatMap(columnsOf), plan);
const DIRECTING = ["group", "by", "outcome", "event", "reference"];

/** The bare code, or a stand-in such as "code 1": nobody has said what it means. */
export const isUnnamed = (level: Level): boolean => level.label.trim() === String(level.value) || /^code\s*-?\d+$/i.test(level.label.trim());

/** One question may speak for several columns. Its list of names can be cut short, but each of them still reads "code 0" and "code 1". */
function doubtAbout(column: Column, questions: IngestResult["questions"]): string | null {
  const unread = (column.levels ?? []).every((l) => l.label === `code ${l.value}` && (l.value === 0 || l.value === 1));
  const asked = questions.find((q) => q.id === `${QUESTION.opposite}:${column.id}` || (q.id === QUESTION.opposite && unread));
  return asked?.question.replace(/ What does it mean\?$/, "") ?? null;
}

/** The coded columns of the plan, those that set a direction first. */
export function codedColumns(cleaned: Pick<IngestResult, "dataset" | "unexplainedCodes" | "questions">, plan: AnalysisPlan, known: Record<string, boolean>): CodedColumn[] {
  const used = columnsIn(plan);
  const open = new Set(cleaned.unexplainedCodes);
  const directing = withSources(plan.analyses.flatMap((spec) => ANALYSES[spec.type].roles.flatMap((role) => (DIRECTING.includes(role.key) ? roleValue(spec, role.key) : []))), plan);
  const events = new Set(plan.analyses.flatMap((spec) => ["outcome", "event", "reference"].flatMap((key) => (spec.type === "regression" && spec.family === "linear" ? [] : roleValue(spec, key)))));
  return cleaned.dataset.columns
    .flatMap((column): CodedColumn[] => {
      const levels = column.levels ?? [];
      if (!used.has(column.id) || levels.length === 0 || !(open.has(column.id) || column.id in known)) return [];
      const counts = new Map<string, number>();
      for (const row of cleaned.dataset.rows) counts.set(String(row[column.id]), (counts.get(String(row[column.id])) ?? 0) + 1);
      return [
        {
          id: column.id,
          label: column.label,
          levels,
          counts: levels.map((l) => counts.get(String(l.value)) ?? 0),
          missing: column.missing,
          directs: directing.has(column.id),
          isEvent: column.kind === "binary" && levels.length === 2 && events.has(column.id),
          isGrade: column.kind === "ordinal" && levels.every(isUnnamed),
          doubt: doubtAbout(column, cleaned.questions),
          confirmed: known[column.id] === true,
        },
      ];
    })
    .sort((a, b) => Number(b.directs) - Number(a.directs));
}

const NEGATIVE = /^(n|no|none|nil|negative|neg|absent|not .+|without .+|no .+|normal|alive|survived|survivor|control|controls|placebo|false|low|never|well|healthy|censored)$/i;
const POSITIVE = /^(y|yes|positive|pos|present|abnormal|dead|died|death|expired|case|cases|true|high|diseased|event)$/i;

/** For two categories the second is the one counted, so "Yes" goes after "No" whichever code it has. */
export function inOrder(levels: Level[]): Level[] {
  const [a, b] = levels;
  if (levels.length !== 2) return levels;
  const back = (NEGATIVE.test(b.label.trim()) && !NEGATIVE.test(a.label.trim())) || (POSITIVE.test(a.label.trim()) && !POSITIVE.test(b.label.trim()));
  return back ? [b, a] : levels;
}

/** "0 = Placebo, 1 = Iron", in the order of the codes. */
export const inWords = (levels: Level[]): string =>
  [...levels].sort((a, b) => Number(a.value) - Number(b.value)).map((l) => (isUnnamed(l) ? `${l.value} = not named` : `${l.value} = ${l.label}`)).join(", ");

/** The names and order of the plan's categories, to tell whether they changed since the plan was made. */
export function namesUsed(columns: Column[], plan: AnalysisPlan): string {
  const used = columnsIn(plan);
  return JSON.stringify(columns.filter((c) => used.has(c.id) && c.levels).map((c) => [c.id, c.levels?.map((l) => l.label)]));
}

type PlanQuestion = AnalysisPlan["questions"][number];

/** A question about the meaning of codes, asked by its id or its words. */
export const isAboutCodes = (question: PlanQuestion): boolean =>
  !/^(order|blanks|ready|cutoffs|adjust)_/.test(question.id) && (question.id.startsWith("codes_") || /\bcode[sd]?\b|\bstands? for\b/i.test(question.question));

/** The coded columns such a question is about; their cards ask it already. */
export const askedOn = (question: PlanQuestion, coded: CodedColumn[]): CodedColumn[] =>
  isAboutCodes(question) ? coded.filter((c) => question.id === `codes_${c.id}` || question.question.includes(`"${c.label}"`) || question.question.includes(c.id)) : [];

/** Headings the program wrote are written again with the new names; one a person or planner worded stays. */
export function renameHeadings(plan: AnalysisPlan, before: Dataset, after: Dataset): AnalysisPlan {
  const [was, is] = [before, after].map((data) => headingNames(toContext(data), plan.derivations));
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      const old = headingFor(spec, was);
      const next = headingFor(spec, is);
      return { ...spec, title: spec.title === old ? next : spec.title, ...(spec.objective === old ? { objective: next } : {}) };
    }),
  };
}

const quoted = (labels: string[]) => {
  const names = labels.map((l) => (l.endsWith("?") ? `the question “${l}”` : `“${l}”`));
  return names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more columns` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

export const PROVISIONAL = "Provisional: please confirm the codes";

/** Writes the mark into the chapter itself, so that the Word file, Studio and a saved copy carry it too. */
export function markProvisional(chapter: ResultsChapter, outputs: readonly AnalysisOutput[], plan: AnalysisPlan, open: OpenCodes[], impossible: ImpossibleValue[] = [], blanks: OpenBlank[] = []): ResultsChapter {
  if (open.length + impossible.length + blanks.length === 0) return chapter;
  const marks: { text: string; script: string }[] = [];
  if (open.length > 0) {
    marks.push({
      text: `<b>${PROVISIONAL}.</b> Nobody has confirmed what the codes in ${quoted(open.map((c) => c.label))} mean. If one is the wrong way round, the results that use it are reversed.`,
      script: `${PROVISIONAL} in ${quoted(open.map((c) => c.label))}.`,
    });
  }
  if (blanks.length > 0) {
    marks.push({
      text: `<b>${BLANKS_OPEN}.</b> ${listedBlanks(blanks)}. Nobody has confirmed that a blank means this. If those patients were not asked, or nothing was written down, the results that count them are wrong.`,
      script: `${BLANKS_OPEN}. ${listedBlanks(blanks)}.`,
    });
  }
  // The file is passed on, so it names the value but not the patient.
  if (impossible.length > 0) {
    marks.push({
      text: `<b>${NOT_FINAL}.</b> ${listed(impossible)}. Nobody has yet corrected ${impossible.length === 1 ? "it, left it out, or kept it" : "these, left them out, or kept them"} on purpose, and the results that use ${impossible.length === 1 ? "it" : "them"} may change.`,
      script: `${NOT_FINAL}: ${listed(impossible)}.`,
    });
  }
  const at = chapter.blocks[0]?.type === "heading" && chapter.blocks[0].text.trim().toLowerCase() === chapter.title.trim().toLowerCase() ? 1 : 0;
  const affected = new Map(
    outputs.flatMap((o) => {
      const used = withSources(columnsOf(o.spec), plan);
      const labels = open.filter((c) => c.analyses.includes(o.spec.id) || c.columns.some((id) => used.has(id))).map((c) => c.label);
      const values = impossibleIn({ ...plan, analyses: [o.spec] }, impossible);
      const counted = blanks.filter((b) => used.has(b.derivation));
      const notes = [...(labels.length > 0 ? [`${PROVISIONAL} in ${quoted(labels)}.`] : []), ...(values.length > 0 ? [`${NOT_FINAL}: ${listed(values)}.`] : []), ...(counted.length > 0 ? [`${BLANKS_OPEN}. ${listedBlanks(counted)}.`] : [])];
      return notes.length > 0 ? o.tables.map((t) => [t.id, notes] as const) : [];
    }),
  );
  return {
    ...chapter,
    blocks: [...chapter.blocks.slice(0, at), ...marks.map(({ text }) => ({ type: "paragraph", text }) as const), ...chapter.blocks.slice(at)],
    tables: chapter.tables.map((t) => {
      const notes = affected.get(t.id);
      return notes ? { ...t, footnotes: [...t.footnotes, ...notes] } : t;
    }),
    rScript: `${marks.map((m) => `# ${m.script}\n`).join("")}${chapter.rScript}`,
  };
}
