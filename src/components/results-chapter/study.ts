/** Everything the person has decided. One value, so undo covers all of it. */
import type { Overrides } from "@/lib/results-chapter/ingest";
import type { AnalysisPlan, CleaningChange, CleaningQuestion } from "@/lib/results-chapter/types";

export type PlanSource = "model" | "trimmed" | "auto" | "sample";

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
  /** Sentences smoothed by the wording step, for the chapter written from `key`. */
  wording: { key: string; paragraphs: string[] } | null;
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
  answers: {},
  planFrom: {},
  planNames: "[]",
  codes: {},
  chapterNumber: 5,
  includeMethods: false,
  wording: null,
};

export interface Problem {
  title: string;
  message: string;
}
