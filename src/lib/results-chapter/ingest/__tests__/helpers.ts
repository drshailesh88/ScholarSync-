import type { Cell, CleaningChange, Column, RawWorkbook } from "../../types";
import { cleanWorkbook, type CleanOptions, type IngestResult } from "../index";

export type Sheets = Record<string, Cell[][]>;
export const book = (sheets: Sheets | Cell[][], fileName = "chart.xlsx"): RawWorkbook => ({
  fileName,
  sheets: Array.isArray(sheets) ? [{ name: "Sheet1", rows: sheets }] : Object.entries(sheets).map(([name, rows]) => ({ name, rows })),
});

export interface View extends IngestResult {
  col: (id: string) => Column;
  values: (id: string) => (string | number | null)[];
  labels: (id: string) => string[] | undefined;
  rule: (rule: string) => CleaningChange[];
}
export function clean(sheets: Sheets | Cell[][], options?: CleanOptions): View {
  const r = cleanWorkbook(book(sheets), options);
  const col = (id: string) => {
    const c = r.dataset.columns.find((x) => x.id === id);
    if (!c) throw new Error(`no column ${id}; have ${r.dataset.columns.map((x) => x.id).join(", ")}`);
    return c;
  };
  return {
    ...r,
    col,
    values: (id) => (col(id), r.dataset.rows.map((x) => x[id])),
    labels: (id) => col(id).levels?.map((l) => l.label),
    rule: (rule) => r.changes.filter((c) => c.rule === rule),
  };
}

/** One column of cells under a heading, beside a patient number. */
export function column(heading: string, cells: Cell[]): Cell[][] {
  return [["S.No", heading], ...cells.map((v, i): Cell[] => [i + 1, v])];
}
export const repeat = <T,>(values: T[], times: number): T[] => Array.from({ length: times }, () => values).flat();
