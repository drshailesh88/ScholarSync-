/**
 * Extra facts the reader knows about a sheet that the shared RawSheet contract
 * has no room for. Everything is optional: `cleanWorkbook` also accepts a plain
 * RawWorkbook. Plain JSON only, so a workbook can be stored and re-read.
 */
import type { RawSheet, RawWorkbook } from "../types";

/** Inclusive, zero-based cell range. */
export interface MergedRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** What SPSS and Stata files record about a column. */
export interface ColumnInfo {
  label?: string;
  values?: { value: string | number; label: string }[];
  /** Codes the author declared as missing. */
  missing?: (string | number)[];
}

export interface SheetMeta {
  /** Sheet hidden in Excel. */
  hidden?: boolean;
  /** Zero-based indexes. */
  hiddenRows?: number[];
  hiddenColumns?: number[];
  merges?: MergedRange[];
  /** By zero-based column index. */
  columnInfo?: (ColumnInfo | null)[];
  /** Formula cells whose result was not saved in the file. */
  formulasWithoutValue?: number;
}

export interface ReadSheet extends RawSheet {
  meta?: SheetMeta;
}

export interface ReadWorkbook extends RawWorkbook {
  sheets: ReadSheet[];
}

/** An error whose message can be shown to the resident as it is. */
export class IngestError extends Error {
  readonly code:
    | "too_large"
    | "unsupported"
    | "password"
    | "damaged"
    | "empty"
    | "too_many_rows"
    | "too_many_columns";
  constructor(code: IngestError["code"], message: string) {
    super(message);
    this.name = "IngestError";
    this.code = code;
  }
}

export const LIMITS = {
  /** Size of the uploaded file. */
  fileBytes: 40 * 1024 * 1024,
  /** Total size of a zipped file once opened (zip-bomb guard). */
  unzippedBytes: 400 * 1024 * 1024,
  zipEntries: 5000,
  rows: 100_000,
  columns: 2_000,
  /** rows × columns, summed over sheets. */
  cells: 8_000_000,
} as const;
