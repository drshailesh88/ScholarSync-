/** Everything the person has decided. One value, so undo covers all of it. */
import type { Overrides } from "@/lib/results-chapter/ingest";
import type { LeftOut } from "@/lib/results-chapter/plan/coverage";
import type { Rewording } from "@/lib/results-chapter/opening";
import type { AnalysisPlan, CleaningChange, CleaningQuestion } from "@/lib/results-chapter/types";

import type { FollowedTables, GivenTables } from "./planned-tables";

export type PlanSource = "model" | "trimmed" | "auto" | "sample";

/** Why there is no full plan: too slow, out of reach, a reply of no use, or stopped by the person. */
export type MissReason = "slow" | "busy" | "unreadable" | "stopped";

/** A full plan that was asked for and did not come. */
export interface PlanMiss {
  reason: MissReason;
  /** How often it was asked for in a row. */
  tries: number;
  /** The whole plan, or the change that fits it to the answers. */
  of: "plan" | "answers";
  /** Whether the person has chosen to go on without it. */
  settled: boolean;
}

export interface Study {
  question: string;
  design: string;
  methods: string;
  overrides: Overrides;
  /** Fixes the person reversed, kept so they can be made again. */
  undone: CleaningChange[];
  /** Questions about the sheet that were answered, so an answer can be changed. */
  asked: CleaningQuestion[];
  plan: AnalysisPlan | null;
  planSource: PlanSource | null;
  planWarnings: string[];
  /** Null when the full plan is here, or when there is nobody to ask. */
  planMiss: PlanMiss | null;
  /** Asked for and not in the plan, a missing main outcome first. */
  leftOut: LeftOut[];
  /** Tables the person plans to show, or those of a similar study. The pasted text stays in this browser. */
  tables: GivenTables | null;
  /** The headings that were sent for this plan, and what became of each table. Null when none were followed. */
  planTables: FollowedTables | null;
  /** The headings that left the computer while this plan was made, followed or not. */
  tablesSent: string;
  /** The question, methods and tables that the plan was made for (see purposeOf). */
  planFor: string;
  /** Answers to the plan's questions, by question id. */
  answers: Record<string, string>;
  /** The sheet the plan was made from, and the names its categories had then (see namesUsed). */
  planFrom: Overrides;
  planNames: string;
  /** Coded columns the person has worked on: true once the meaning of every code is confirmed. */
  codes: Record<string, boolean>;
  /** Printed as "CHAPTER 5", "Table 5.1". */
  chapterNumber: number;
  includeMethods: boolean;
  /** Paragraphs smoothed by the wording step, for the chapter written from `key`, each with the text it was made from. */
  wording: { key: string; paragraphs: Rewording[] } | null;
}

export const NEW_STUDY: Study = {
  question: "",
  design: "",
  methods: "",
  overrides: {},
  undone: [],
  asked: [],
  plan: null,
  planSource: null,
  planWarnings: [],
  planMiss: null,
  leftOut: [],
  tables: null,
  planTables: null,
  tablesSent: "",
  planFor: "",
  answers: {},
  planFrom: {},
  planNames: "[]",
  codes: {},
  chapterNumber: 5,
  includeMethods: false,
  wording: null,
};

/** No plan yet, or none that still fits the sheet. */
export const NO_PLAN: Pick<Study, "plan" | "planSource" | "planWarnings" | "planMiss" | "leftOut" | "answers"> = { plan: null, planSource: null, planWarnings: [], planMiss: null, leftOut: [], answers: {} };

/** A plan made for another question, or other tables, no longer answers this one. */
export const purposeOf = ({ question, design, methods, tables }: Study, canFollow: boolean): string =>
  JSON.stringify([question.trim(), design, methods.trim(), ...(canFollow && tables?.raw.trim() ? [tables.source, tables.raw, tables.removed] : [])]);

export interface Problem {
  title: string;
  message: string;
  /** Nothing went wrong: the person is only asked to look at something. */
  calm?: true;
}
