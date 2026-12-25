/** The files a person takes away. All are made on this computer. */
import { chapterToDocx, type SvgRasterizer } from "@/lib/results-chapter/docx";
import type { AnalysisPlan, CleaningChange, Dataset, ResultsChapter } from "@/lib/results-chapter/types";
import { datasetToCsv } from "@/lib/results-chapter/r/generate";
import { isImpossible } from "@/lib/results-chapter/ingest";
import type { SavedFile } from "./adapters";

/** The R script reads the data under this name. */
export const CSV_NAME = "clean_data.csv";
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function wordFile(chapter: ResultsChapter, { provisional, ...options }: { chapterNumber: number; includeMethods: boolean; provisional: boolean }, rasterizeSvg: SvgRasterizer): Promise<SavedFile> {
  const bytes = await chapterToDocx(chapter, { ...options, rasterizeSvg });
  return { filename: provisional ? "results-chapter-provisional.docx" : "results-chapter.docx", data: new Blob([bytes as BlobPart], { type: WORD }), mimeType: WORD };
}

export function rFile(chapter: ResultsChapter, name = "results-chapter.R"): SavedFile {
  return { filename: name, data: chapter.rScript, mimeType: "text/plain" };
}

export function csvFile(dataset: Dataset): SavedFile {
  return { filename: CSV_NAME, data: datasetToCsv(dataset), mimeType: "text/csv" };
}

/** Quotes a value, and stops a spreadsheet from reading it as a formula. */
function field(value: string | number | boolean | null): string {
  if (value === null) return "";
  if (typeof value !== "string") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function changeLogFile(changes: CleaningChange[], undone: CleaningChange[], dataset: Dataset, plan: AnalysisPlan | null): SavedFile {
  const label = (id: string | null) => (id === null ? "" : (dataset.columns.find((c) => c.id === id)?.label ?? id));
  const rows: (string | number | boolean | null)[][] = [
    ["Sheet row", "Column", "Before", "After", "What was done", "Status"],
    ...changes.map((c) => [c.row ?? "all", label(c.columnId), c.before, c.after, c.reason, isImpossible(c) ? "Not decided yet" : c.needsReview ? "Please check" : "Done"]),
    ...undone.map((c) => [c.row ?? "all", label(c.columnId), c.before, c.before, c.reason, isImpossible(c) ? "Kept on purpose by you" : "Undone by you"]),
    ...(plan?.derivations ?? []).map((d) => ["all", d.label, "", "", `New column worked out as ${d.expression}`, "Done"]),
  ];
  if (rows.length === 1) rows.push(["", "", "", "", "Nothing in the sheet needed correcting", ""]);
  // The mark at the start makes Excel read accents and symbols correctly.
  return { filename: "change-log.csv", data: `\ufeff${rows.map((r) => r.map(field).join(",")).join("\r\n")}\r\n`, mimeType: "text/csv" };
}
