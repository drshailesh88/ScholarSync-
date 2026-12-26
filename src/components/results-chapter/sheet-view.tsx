/** The first rows of the file exactly as they were typed. */
import type { Cell } from "@/lib/results-chapter/types";
import type { SheetPreview } from "./engine";

function letter(index: number): string {
  let name = "";
  for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + ((i - 1) % 26)) + name;
  return name;
}

const show = (cell: Cell | undefined) => (cell === null || cell === undefined ? "" : String(cell));

export function SheetView({ sheet }: { sheet: SheetPreview }) {
  const width = Math.max(1, ...sheet.cells.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => i);
  const more = sheet.rowCount - sheet.cells.length;
  return (
    <figure className="rc-sheet">
      <div className="rc-scroll" tabIndex={0} role="region" aria-label={`First rows of ${sheet.name}`}>
        <table>
          <thead>
            <tr>
              <td aria-hidden />
              {columns.map((c) => (
                <th key={c} scope="col">
                  {letter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.cells.map((row, r) => (
              <tr key={r}>
                <th scope="row">{r + 1}</th>
                {/* A title typed in one cell runs across the empty ones, as it does in a spreadsheet. */}
                {row.filter((c) => c !== null && c !== "").length === 1 && row[0] ? (
                  <td colSpan={width}>{show(row[0])}</td>
                ) : columns.map((c) => (
                  <td key={c} data-number={typeof row[c] === "number" || undefined}>
                    {show(row[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more > 0 && <figcaption>and {more.toLocaleString("en-IN")} more rows</figcaption>}
    </figure>
  );
}
