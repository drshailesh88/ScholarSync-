/**
 * What the results-chapter screen needs from wherever it is shown. The screen
 * itself reads the sheet, runs every test and builds the files in the browser;
 * these functions are its only way out.
 */
import type { SvgRasterizer } from "@/components/export/docx-images";
import type { PlannerInput } from "@/lib/results-chapter/plan/prompt";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import type { CleaningTrace, PolishedParagraph } from "@/lib/results-chapter/plan/polish";
import type { DatasetProfile, Overrides } from "@/lib/results-chapter/ingest";
import type { AnalysisOutput, AnalysisPlan, RawWorkbook, ResultsChapter } from "@/lib/results-chapter/types";

export interface SavedFile {
  filename: string;
  data: Blob | string;
  mimeType: string;
}

/** A finished chapter as it may leave the computer: no patient rows, no cell values from the sheet. */
export interface ChapterRecord {
  fileName: string;
  fileSize: number;
  profile: DatasetProfile;
  plan: AnalysisPlan;
  outputs: AnalysisOutput[];
  chapter: ResultsChapter;
}

export interface RecordSummary {
  id: number;
  title: string;
  fileName: string;
  patients: number;
  analyses: number;
  createdAt: string;
}

export interface StudioDocument {
  title: string;
  content: unknown;
  plainText: string;
}

/** A sheet that comes with the page, so a visitor can see a finished chapter at once. */
export interface SampleStudy {
  label: string;
  workbook: RawWorkbook;
  question: string;
  plan: AnalysisPlan;
  /** Corrections already made to the sheet, as a person would have made them. */
  overrides: Overrides;
}

export interface ResultsChapterAdapters {
  /** Asks for a plan. Gets the column summary only. Null when no planner can be reached. */
  callPlanner: ((input: PlannerInput, signal: AbortSignal) => Promise<PlanResult>) | null;
  /** Smooths the sentences. Gets sentences, results and which rule touched which row, never a patient's values. */
  polish?: ((paragraphs: string[], outputs: AnalysisOutput[], cleaning: CleaningTrace, signal: AbortSignal) => Promise<PolishedParagraph[]>) | null;
  /** Draws a figure as a picture, for the Word file. */
  rasterize: SvgRasterizer;
  /** Hands a file to the person. Null hides every download. */
  save: ((file: SavedFile) => Promise<void>) | null;
  /** Opens the chapter for editing. Null hides the button. */
  sendToStudio?: ((document: StudioDocument) => Promise<void>) | null;
  /** Keeps the plan and results (see ChapterRecord) in the person's account. */
  keep?: ((record: ChapterRecord) => Promise<void>) | null;
  listKept?: (() => Promise<RecordSummary[]>) | null;
  openKept?: ((id: number) => Promise<ChapterRecord>) | null;
  /** Starts the background worker. Without one the work is done on the page, a piece at a time. */
  createWorker?: () => Worker;
  sample?: SampleStudy;
  /** Some places refuse files ending in .R. */
  rScriptName?: string;
}
