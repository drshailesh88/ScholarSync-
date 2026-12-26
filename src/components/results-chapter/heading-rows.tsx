/** The rows the column names were read from, when there is more than one: a patient among them would be lost. */
import { useState } from "react";
import type { IngestResult, Overrides } from "@/lib/results-chapter/ingest";
import { capital, keyOf, named, sendRows, type OnCorrect } from "./sheet-rows";
import { Button } from "./ui";

type Row = IngestResult["headingRows"][number];

export function HeadingRows({ cleaned, overrides, onCorrect }: { cleaned: Pick<IngestResult, "headingRows">; overrides: Overrides; onCorrect: OnCorrect }) {
  const rows = cleaned.headingRows;
  const said = overrides.patientRows ?? [];
  if (rows.length < 2 && said.length === 0) return null;
  return (
    <div className="rc-block">
      {rows.length > 1 && <Choose key={rows.map(keyOf).join()} rows={rows} onCorrect={onCorrect} />}
      {said.length > 0 && (
        <>
          <h3>{capital(named(said))} {said.length === 1 ? "is counted as a patient" : "are counted as patients"}</h3>
          <p className="rc-small">You said so, and the sheet was read again.</p>
          <div className="rc-row">
            <Button small onClick={() => sendRows("not_patient_rows", said, `Took back that ${named(said)} ${said.length === 1 ? "is a patient" : "are patients"}`, onCorrect)}>
              {said.length === 1 ? "This row is not a patient" : "These rows are not patients"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Choose({ rows, onCorrect }: { rows: Row[]; onCorrect: OnCorrect }) {
  const [ticked, setTicked] = useState(() => rows.filter((r) => r.likePatient).map(keyOf));
  const chosen = rows.filter((r) => ticked.includes(keyOf(r)));
  const doubtful = rows.filter((r) => r.likePatient);
  const sheets = new Set(rows.map((r) => r.sheet)).size;
  return (
    <>
      <h3>{rows.length} rows were read as headings</h3>
      <p className="rc-small">
        Together they gave your columns their names. {doubtful.length > 0 ? `${capital(named(doubtful))} ${doubtful.length === 1 ? "looks like a patient" : "look like patients"}. ` : ""}
        If a row is a patient, tick it, and the sheet is read again without it as a heading.
      </p>
      <ul className="rc-heading-rows">
        {rows.map((r) => (
          <li key={keyOf(r)}>
            <label className="rc-option">
              <input type="checkbox" checked={ticked.includes(keyOf(r))} onChange={(e) => setTicked((all) => (e.target.checked ? [...all, keyOf(r)] : all.filter((k) => k !== keyOf(r))))} />
              <span>
                <strong>{sheets > 1 ? `${r.sheet}, row ${r.row}` : `Row ${r.row}`}</strong>
                <span>{r.cells.join(" · ")}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="rc-row">
        <Button disabled={chosen.length === 0} onClick={() => sendRows("patient_rows", chosen, `Counted ${named(chosen)} as ${chosen.length === 1 ? "a patient" : "patients"}`, onCorrect)}>
          {chosen.length === 1 ? "This row is a patient" : "These rows are patients"}
        </Button>
      </div>
    </>
  );
}
