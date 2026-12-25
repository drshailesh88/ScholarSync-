/**
 * Word tables in the "three-line" style used by journals and theses: a rule
 * above and below the heading rows and one at the foot, none in between.
 */
import {
  BorderStyle,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  VerticalAlign,
  WidthType,
  type IBorderOptions,
  type Paragraph,
} from "docx";

export interface TableCellSpec {
  /** At least one paragraph; Word calls a cell without one corrupt. */
  children: (Paragraph | Table)[];
  /** Plain text, used to size the columns. */
  text: string;
  colSpan?: number;
  rowSpan?: number;
}

export interface TableSpec {
  rows: TableCellSpec[][];
  headerRows: number;
  /** Width of the whole table, in twips. */
  width: number;
  columnWidths: readonly number[];
}

/**
 * Line spacing in 240ths of a line. The rule is stated because some readers
 * (LibreOffice) otherwise clip a picture to the height of one line of text.
 */
export function lineSpacing(line: number): { line: number; lineRule: "auto" } {
  return { line, lineRule: "auto" };
}

const NO_RULE: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: "auto" };
const THIN_RULE: IBorderOptions = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
const THICK_RULE: IBorderOptions = { style: BorderStyle.SINGLE, size: 8, color: "000000" };

/** Left and right padding of a cell, in twips. */
const CELL_PADDING = 80;

export function threeLineTable(spec: TableSpec): Table {
  const { rows, headerRows, columnWidths } = spec;
  const starts = columnStarts(rows);

  return new Table({
    width: { size: spec.width, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [...columnWidths],
    margins: {
      top: 40,
      bottom: 40,
      left: CELL_PADDING,
      right: CELL_PADDING,
      marginUnitType: WidthType.DXA,
    },
    borders: {
      top: NO_RULE,
      bottom: NO_RULE,
      left: NO_RULE,
      right: NO_RULE,
      insideHorizontal: NO_RULE,
      insideVertical: NO_RULE,
    },
    rows: rows.map(
      (cells, rowIndex) =>
        new TableRow({
          cantSplit: true,
          tableHeader: rowIndex < headerRows,
          children: cells.map((cell, cellIndex) => {
            const colSpan = cell.colSpan ?? 1;
            const rowSpan = cell.rowSpan ?? 1;
            const start = starts[rowIndex][cellIndex];
            const last = rowIndex + rowSpan - 1;
            const isHeader = rowIndex < headerRows;
            const spansGroup = isHeader && colSpan > 1 && last < headerRows - 1;
            const bottom =
              last >= rows.length - 1
                ? THICK_RULE
                : last === headerRows - 1 || (spansGroup && cell.text.trim())
                  ? THIN_RULE
                  : NO_RULE;
            return new TableCell({
              children: cell.children,
              columnSpan: colSpan > 1 ? colSpan : undefined,
              rowSpan: rowSpan > 1 ? rowSpan : undefined,
              verticalAlign: isHeader ? VerticalAlign.BOTTOM : VerticalAlign.TOP,
              width: {
                size: columnWidths
                  .slice(start, start + colSpan)
                  .reduce((sum, width) => sum + width, 0),
                type: WidthType.DXA,
              },
              borders: {
                top: rowIndex === 0 ? THICK_RULE : NO_RULE,
                bottom,
                left: NO_RULE,
                right: NO_RULE,
              },
            });
          }),
        })
    ),
  });
}

interface SpanCell {
  colSpan?: number;
  rowSpan?: number;
}

/** First grid column of every cell, allowing for cells spanning from above. */
export function columnStarts(rows: readonly (readonly SpanCell[])[]): number[][] {
  const busyUntil: number[] = [];
  return rows.map((cells, rowIndex) => {
    let column = 0;
    return cells.map((cell) => {
      while ((busyUntil[column] ?? 0) > rowIndex) column += 1;
      const start = column;
      for (let i = 0; i < (cell.colSpan ?? 1); i++) {
        busyUntil[column] = rowIndex + (cell.rowSpan ?? 1);
        column += 1;
      }
      return start;
    });
  });
}

export function columnCount(rows: readonly (readonly SpanCell[])[]): number {
  const starts = columnStarts(rows);
  return Math.max(
    1,
    ...rows.flatMap((cells, r) => cells.map((cell, c) => starts[r][c] + (cell.colSpan ?? 1)))
  );
}

/**
 * Give every row the same number of columns and no span that runs past the
 * end, because Word refuses to open a table that breaks either rule.
 */
export function squareRows<T extends TableCellSpec>(
  rows: readonly T[][],
  emptyCell: (rowIndex: number) => T
): T[][] {
  const bounded = rows.map((cells, r) =>
    cells.map((cell) =>
      (cell.rowSpan ?? 1) > rows.length - r ? { ...cell, rowSpan: rows.length - r } : cell
    )
  );
  const columns = columnCount(bounded);
  for (let r = 0; r < bounded.length; r++) {
    for (;;) {
      const covered = coveredColumns(bounded, r);
      if (covered >= columns) break;
      bounded[r].push(emptyCell(r));
    }
  }
  return bounded;
}

function coveredColumns(rows: readonly (readonly SpanCell[])[], row: number): number {
  const starts = columnStarts(rows);
  let covered = 0;
  for (let r = 0; r <= row; r++) {
    rows[r].forEach((cell) => {
      if (r + (cell.rowSpan ?? 1) > row) covered += cell.colSpan ?? 1;
    });
  }
  return starts.length ? covered : 0;
}

// ---------------------------------------------------------------------------
// Column widths
// ---------------------------------------------------------------------------

/** Approximate width of Times New Roman text, in twips. */
export function textWidth(text: string, points: number, bold = false): number {
  let ems = 0;
  for (const char of text) {
    if (/[ilj.,;:'|!()[\]/ \u00a0ftrI-]/.test(char)) ems += 0.31;
    else if (/[mwMW%@—]/.test(char)) ems += 0.85;
    else if (/[A-Z&<>=≤≥±+−×]/.test(char)) ems += 0.66;
    else ems += 0.49;
  }
  return ems * points * 20 * (bold ? 1.06 : 1);
}

export interface ColumnFit {
  widths: number[];
  /** True when even the longest words and numbers fit without breaking. */
  fits: boolean;
}

/** Share `width` (twips) between columns by what they hold. */
export function fitColumns(
  rows: readonly (readonly (SpanCell & { text: string; bold?: boolean; indent?: number })[])[],
  width: number,
  points: number
): ColumnFit {
  const columns = columnCount(rows);
  const starts = columnStarts(rows);
  const words = new Array<number>(columns).fill(points * 20);
  const least = new Array<number>(columns).fill(points * 20);
  const natural = new Array<number>(columns).fill(points * 20);

  rows.forEach((cells, r) =>
    cells.forEach((cell, c) => {
      if ((cell.colSpan ?? 1) > 1) return;
      const column = starts[r][c];
      const padding = 2 * CELL_PADDING + 40 + (cell.indent ?? 0);
      const measure = (text: string) => textWidth(text, points, cell.bold) + padding;
      const whole = measure(cell.text);
      // A result such as "45.2 ± 12.3" or "1.2 (0.9–1.6)" must stay on one line.
      const isResult = column > 0 && /\d/.test(cell.text) && cell.text.length <= 22;
      const longestWord = Math.max(...cell.text.split(/\s+/).map(measure));
      // Row labels may wrap, but a label five lines deep is hard to follow.
      const wrapped = column === 0 ? (whole - padding) / 2.4 + padding : 0;
      const longest = isResult ? whole : Math.max(longestWord, wrapped);
      words[column] = Math.max(words[column], longestWord);
      least[column] = Math.max(least[column], longest);
      natural[column] = Math.max(natural[column], whole);
    })
  );

  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const leastTotal = sum(least);
  const naturalTotal = sum(natural);
  const wordTotal = sum(words);
  const between = (low: number[], high: number[]) => {
    const share = (width - sum(low)) / (sum(high) - sum(low));
    return high.map((w, i) => low[i] + (w - low[i]) * share);
  };
  let widths: number[];
  if (naturalTotal <= width) widths = natural.map((w) => (w * width) / naturalTotal);
  else if (leastTotal <= width) widths = between(least, natural);
  else if (wordTotal <= width) widths = between(words, least);
  else widths = words.map((w) => (w * width) / wordTotal);

  const rounded = widths.map(Math.floor);
  rounded[0] += Math.round(width) - sum(rounded);
  return { widths: rounded, fits: leastTotal <= width };
}

/**
 * Which rows to glue to the next one so a table is not left with its headings,
 * or its last line, alone on a page. Short tables are kept whole.
 */
export function keepRowWithNext(
  rowIndex: number,
  rowCount: number,
  headerRows: number,
  hasNotesBelow: boolean
): boolean {
  if (rowIndex === rowCount - 1) return hasNotesBelow;
  if (rowCount <= 20) return true;
  return rowIndex < headerRows + 1 || rowIndex >= rowCount - 3;
}
