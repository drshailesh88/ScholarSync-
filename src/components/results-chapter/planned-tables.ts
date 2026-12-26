/**
 * The tables a resident plans to show. What they paste stays in this browser:
 * it is stripped to headings here, shown, and only the lines they leave standing
 * are ever sent. What was taken out is for their own screen alone.
 */
import { useEffect, useState } from "react";
import type { DatasetProfile } from "@/lib/results-chapter/ingest";
import type { PlannedTables, TableAnswer } from "@/lib/results-chapter/plan/plannedTables";
import type { AnalysisPlan } from "@/lib/results-chapter/types";

/** A line the person does not want to send. `nth` tells apart equal lines, such as "- Yes", of one table. */
export interface RemovedLine {
  table: string;
  /** Null for the whole table. */
  line: string | null;
  nth: number;
}

/** What was pasted or read from Word: results and names may still be in `raw`, so it is never sent, kept or logged. */
export interface GivenTables {
  source: PlannedTables["source"];
  raw: string;
  fileName: string | null;
  removed: RemovedLine[];
}

export const newTables = (source: GivenTables["source"]): GivenTables => ({ source, raw: "", fileName: null, removed: [] });

/** What the plan made of the tables that were sent with it. */
export interface FollowedTables extends PlannedTables {
  answers: TableAnswer[];
}

export interface Stripped {
  /** What it was made from (see madeFrom). */
  from: string;
  text: string;
  leftOut: string[];
  /** The pasted text was too long to read to its end. */
  cut: boolean;
}

interface Known {
  question: string;
  methods: string;
  tables: GivenTables | null;
}

/** The words of the question and methods decide what may stay, so other words mean another look. */
export const madeFrom = ({ question, methods, tables }: Known): string => JSON.stringify([tables?.raw ?? "", question, methods]);

/** Strips what was pasted, only while the result is on the screen: nothing is sent that was not shown. */
export function useStripped({ question, methods, tables }: Known, profile: DatasetProfile | null, showing: boolean): Stripped | null {
  const [stripped, setStripped] = useState<Stripped | null>(null);
  const raw = tables?.raw ?? "";
  useEffect(() => {
    if (!showing || raw.trim() === "" || !profile) return;
    let stop = false;
    // The list of known words is large, so it is loaded only when somebody has tables.
    void Promise.all([import("@/lib/results-chapter/plan/tableHeadings"), import("@/lib/results-chapter/plan/plannedTables")]).then(([{ tableHeadings, TABLE_LIMITS }, { studyWords }]) => {
      if (stop) return;
      const { text, leftOut } = tableHeadings(raw, studyWords({ question, methods, profile }));
      setStripped({ from: JSON.stringify([raw, question, methods]), text, leftOut, cut: raw.length > TABLE_LIMITS.input });
    });
    return () => {
      stop = true;
    };
  }, [methods, profile, question, raw, showing]);
  return raw.trim() === "" ? null : stripped;
}

// ── Lines ──────────────────────────────────────────────────────────────────

const NO_TITLE = "Table without a title";

export interface ShownLine {
  text: string;
  nth: number;
}
export interface ShownTable {
  /** Names the table, also when another has the same title. */
  key: string;
  title: ShownLine | null;
  lines: ShownLine[];
}

const counted = (texts: string[]): ShownLine[] => texts.map((text, i) => ({ text, nth: texts.slice(0, i).filter((t) => t === text).length }));

function tablesOf(text: string): ShownTable[] {
  if (text.trim() === "") return [];
  const blocks = text.split("\n\n").map((block) => block.split("\n"));
  return counted(blocks.map(([title]) => title)).map(({ text: title, nth }, i) => ({
    key: nth === 0 ? title : `${title} (${nth + 1})`,
    title: title === NO_TITLE ? null : { text: title, nth: 0 },
    lines: counted(blocks[i].slice(1)),
  }));
}

/** The same line, though a word in it may be hidden in one and not in the other. */
function alike(a: string, b: string): boolean {
  const within = (part: string, whole: string) => new RegExp(part.split("…").map((p) => p.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*"), "i").test(whole);
  return within(a, b) || within(b, a);
}

/** What is left to send. A removed line stays away even if it reads a little differently after the question has changed. */
export function standing(text: string, removed: readonly RemovedLine[]): { tables: ShownTable[]; text: string } {
  const all = tablesOf(text);
  const gone = (key: string, line: ShownLine | null, siblings: readonly ShownLine[]): boolean =>
    removed.some((r) => {
      const here = all.some((t) => t.key === r.table) ? r.table === key : alike(r.table, key);
      if (!here || r.line === null || line === null) return here && r.line === null && line === null;
      const { line: wanted, nth } = r;
      return siblings.some((s) => s.text === wanted && s.nth === nth) ? line.text === wanted && line.nth === nth : alike(wanted, line.text);
    });
  const tables = all.flatMap((t): ShownTable[] => {
    if (gone(t.key, null, [])) return [];
    const every = [...(t.title ? [t.title] : []), ...t.lines];
    const title = t.title && !gone(t.key, t.title, every) ? t.title : null;
    const lines = t.lines.filter((l) => !gone(t.key, l, every));
    return title || lines.length > 0 ? [{ key: t.key, title, lines }] : [];
  });
  return { tables, text: tables.map((t) => [t.title?.text ?? NO_TITLE, ...t.lines.map((l) => l.text)].join("\n")).join("\n\n") };
}

export const titlesIn = (text: string): string[] => tablesOf(text).map((t, i) => t.title?.text ?? `Table ${i + 1}, without a title`);

// ── What became of them ────────────────────────────────────────────────────

/** Analyses that an example has added carry this mark (see plannedTables.ts). */
export const isFromExample = (analysis: { id: string }): boolean => analysis.id.startsWith("ex_");

/** The planner says this in words; the screen shows it table by table instead. */
export const isAboutTables = (warning: string): boolean => /^Nothing in this plan fills .* of your planned tables\.$|^The example could not be followed for /.test(warning);

export const nameOf = (table: TableAnswer): string => table.title || `Table ${table.id.slice(1)}, without a title`;

/** Own tables that nothing in the plan, as it stands now, fills. A flow chart or a photograph is not for the plan to fill. */
export function emptyTables(followed: FollowedTables | null, plan: AnalysisPlan): TableAnswer[] {
  if (followed?.source !== "own") return [];
  const ids = new Set(plan.analyses.map((a) => a.id));
  return followed.answers.filter((t) => !t.analyses.some((id) => ids.has(id)) && !/^\s*fig/i.test(t.title));
}

/** For the top of the chapter. */
export function tablesWarning(given: GivenTables | null, followed: FollowedTables | null, plan: AnalysisPlan): string[] {
  if (given?.raw.trim() && given.source === "own" && !followed) return ["Your planned tables were not followed in this chapter. Compare it with them before you submit."];
  const empty = emptyTables(followed, plan).map(nameOf);
  return empty.length > 0 ? [`Nothing in this chapter fills ${empty.map((t) => `“${t}”`).join(", ")} of your planned tables.`] : [];
}

// ── Rows the sheet cannot fill ─────────────────────────────────────────────

export const PLANNED_ROWS = "planned_rows";
/** The answer that needs words of the person's own, and the one that needs another file. */
export const isElsewhere = (option: string): boolean => /^They are in the sheet under another name/.test(option);
export const needsWords = (option: string): boolean => /\(write which\)$/.test(option);
export const isNewUpload = (option: string): boolean => /upload it again$/.test(option);
