/** Each value that nobody can have, with the three things a resident can do about it. Nothing is decided for them. */
import { useState } from "react";
import type { CleaningChange } from "@/lib/results-chapter/types";
import type { Correction } from "@/lib/results-chapter/ingest";
import { inShort, type ImpossibleValue, type Reading } from "./impossible";
import { Button, plural } from "./ui";

type OnCorrect = (correction: Correction, label: string, change?: CleaningChange) => void;

const LONG_LIST = 8;

export function ImpossibleValues({ values, onCorrect }: { values: ImpossibleValue[]; onCorrect: OnCorrect }) {
  const [all, setAll] = useState(false);
  if (values.length === 0) return null;
  const shown = all ? values : values.slice(0, LONG_LIST);
  return (
    <div className="rc-block">
      <h3>{values.length === 1 ? "One value cannot be right" : `${values.length} values cannot be right`}</h3>
      <p className="rc-small">Look at the case sheet, then choose. Until you do, results that use {values.length === 1 ? "it" : "them"} are marked provisional.</p>
      <ul className="rc-impossible">
        {shown.map((value) => (
          <Decision key={JSON.stringify([value.change.rule, value.change.columnId, value.row, value.readings.map((r) => r.value)])} value={value} onCorrect={onCorrect} />
        ))}
      </ul>
      {values.length > LONG_LIST && (
        <Button tone="quiet" small onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${plural(values.length, "value")}`}
        </Button>
      )}
    </div>
  );
}

function Decision({ value, onCorrect }: { value: ImpossibleValue; onCorrect: OnCorrect }) {
  const { change, readings, row, who } = value;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const text = (r: Reading) => typed[r.columnId] ?? String(r.value);
  const changed = readings.filter((r) => text(r).trim() !== "" && text(r).trim() !== String(r.value));
  const wrong = changed.some((r) => !Number.isFinite(Number(text(r).trim())));
  const name = `${inShort(value)}, ${who}`;
  return (
    <li>
      <p>
        <strong>{inShort(value)}</strong> <span className="rc-small">{who}</span>
      </p>
      <p>{change.reason}</p>
      <form
        className="rc-cell-fix"
        onSubmit={(e) => {
          e.preventDefault();
          if (wrong) return;
          for (const r of changed) onCorrect({ type: "value", columnId: r.columnId, row, value: Number(text(r).trim()) }, `Corrected ${r.label} in row ${row}`);
        }}
      >
        {readings.map((r) => (
          <input key={r.columnId} inputMode="decimal" aria-label={`Correct value of ${r.label} for ${who}`} aria-invalid={wrong || undefined} value={text(r)} onChange={(e) => setTyped((t) => ({ ...t, [r.columnId]: e.target.value }))} />
        ))}
        <Button small type="submit" disabled={changed.length === 0 || wrong}>
          Correct it
        </Button>
        <Button small aria-label={`Leave out ${name}`} onClick={() => readings.forEach((r) => onCorrect({ type: "value", columnId: r.columnId, row, value: null }, `Left out ${r.label} in row ${row}`))}>
          {readings.length > 1 ? "Leave both out" : "Leave it out"}
        </Button>
        <Button
          small
          tone="quiet"
          aria-label={`Keep ${name} on purpose`}
          onClick={() => onCorrect({ type: "undo", change: { row: change.row, columnId: change.columnId, rule: change.rule, before: change.before } }, `Kept ${inShort(value)} on purpose`, change)}
        >
          Keep it on purpose
        </Button>
      </form>
    </li>
  );
}
