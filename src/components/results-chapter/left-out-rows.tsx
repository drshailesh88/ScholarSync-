/** Rows that were left out: open when one looks like a patient, to be put back or confirmed; otherwise one quiet line that opens. */
import { useState } from "react";
import type { IngestResult } from "@/lib/results-chapter/ingest";
import { canPutBack, capital, keyOf, kindsOf, named, rowsLeftOut, sendRows, type LeftRow, type OnCorrect } from "./sheet-rows";
import { Button, Fold, plural } from "./ui";

const LONG_LIST = 8;

interface Props {
  cleaned: Pick<IngestResult, "rowsLeftOut" | "changes">;
  onCorrect: OnCorrect;
}

export function LeftOutRows({ cleaned, onCorrect }: Props) {
  const { patients, others } = rowsLeftOut(cleaned);
  if (patients.length + others.length === 0) return null;
  // Rows blank from end to end are told in one line; there is nothing in them to look at.
  const blank = cleaned.changes.filter((c) => c.rule === "empty_rows").map((c) => c.reason);
  return <Choose blank={blank} key={[patients, others].map((rows) => rows.map(keyOf).join()).join("; ")} patients={patients} others={others} onCorrect={onCorrect} />;
}

function Choose({ patients, others, blank, onCorrect }: { patients: LeftRow[]; others: LeftRow[]; blank: string[]; onCorrect: OnCorrect }) {
  const movable = [...patients, ...others].some(canPutBack);
  const [ticked, setTicked] = useState(() => (patients.some(canPutBack) ? patients.filter(canPutBack) : patients).map(keyOf));
  const one = patients.length === 1;
  const chosen = [...patients, ...others].filter((r) => ticked.includes(keyOf(r)));
  const fixed = chosen.filter((r) => !canPutBack(r));
  const list = (rows: LeftRow[]) => <Rows rows={rows} ticked={ticked} onTick={(key, on) => setTicked((all) => (on ? [...all, key] : all.filter((k) => k !== key)))} />;
  const rest = (
    <>
      {list(others)}
      {blank.map((line) => (
        <p key={line} className="rc-small">
          {line}
        </p>
      ))}
    </>
  );
  const buttons = (
    <div className="rc-row">
      {movable && (
        <Button disabled={chosen.length === 0 || fixed.length > 0} onClick={() => sendRows("patient_rows", chosen, `Put back ${named(chosen)}`, onCorrect)}>
          {chosen.length === 1 ? "Put this back" : "Put these back"}
        </Button>
      )}
      {patients.length > 0 && (
        <Button disabled={!chosen.some((r) => r.likePatient)} onClick={() => sendRows("not_patient_rows", chosen, `Confirmed that ${named(chosen)} ${chosen.length === 1 ? "is not a patient" : "are not patients"}`, onCorrect)}>
          {chosen.length === 1 ? "This is not a patient" : "These are not patients"}
        </Button>
      )}
      {(movable || patients.length > 0) && (
        <span className="rc-small" role="status">
          {chosen.length === 0 ? "No row is ticked." : `${capital(named(chosen))}.`}
          {movable && fixed.length > 0 && ` ${capital(named(fixed))} cannot be put back from here.`}
        </span>
      )}
    </div>
  );
  if (patients.length === 0) {
    return (
      <Fold title={`${plural(others.length, "row")} left out: ${kindsOf(others)}`}>
        {movable && <p className="rc-small">None of them is counted as a patient. If one is, tick it and put it back.</p>}
        {rest}
        {buttons}
      </Fold>
    );
  }
  return (
    <div className="rc-block">
      <h3>{patients.length === 1 ? "One row that looks like a patient was left out" : `${patients.length} rows that look like patients were left out`}</h3>
      <p className="rc-small">
        {capital(named(patients))}. Compare {one ? "it" : "them"} with the case sheets, then {one ? "say what it is" : "tick rows and say what they are"}. Until you do, the chapter names {one ? "it as a patient left out" : "them as patients left out"}.
      </p>
      {list(patients)}
      {others.length > 0 && (
        <Fold title="Other rows left out" count={others.length}>
          {rest}
        </Fold>
      )}
      {buttons}
    </div>
  );
}

function Rows({ rows, ticked, onTick }: { rows: LeftRow[]; ticked: string[]; onTick: (key: string, on: boolean) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, LONG_LIST);
  const sheets = new Set(rows.map((r) => r.sheet)).size;
  // Rows left out together share one reason, which is said once.
  // "Not a patient" is what the person is asked to judge, so it is not claimed beside these rows.
  const why = (r: LeftRow) => (r.likePatient ? r.reason.replace(", not a patient,", ",") : r.reason);
  const reasons = [...new Set(shown.map(why))];
  return (
    <>
      {reasons.map((reason) => (
        <div key={reason} className="rc-left-out">
          <p className="rc-small">{reason}</p>
          <ul className="rc-heading-rows">
            {shown.filter((r) => why(r) === reason).map((r) => {
              const content = (
                <span>
                  <strong>
                    {sheets > 1 ? `${r.sheet}, row ${r.row}` : `Row ${r.row}`}
                    {r.likePatient && <small>looks like a patient</small>}
                  </strong>
                  <span>{r.cells.join(" · ")}</span>
                </span>
              );
              return (
                <li key={keyOf(r)}>
                  {canPutBack(r) || r.likePatient ? (
                    <label className="rc-option">
                      <input type="checkbox" checked={ticked.includes(keyOf(r))} onChange={(e) => onTick(keyOf(r), e.target.checked)} />
                      {content}
                    </label>
                  ) : (
                    <div className="rc-option rc-option-still">{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {rows.length > LONG_LIST && (
        <Button tone="quiet" small onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${plural(rows.length, "row")}`}
        </Button>
      )}
    </>
  );
}
