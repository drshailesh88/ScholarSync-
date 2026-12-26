import { useState } from "react";
import { ArrowCounterClockwise, ArrowRight, ShieldCheck } from "@phosphor-icons/react";
import { isImpossible, type Correction, type IngestResult } from "@/lib/results-chapter/ingest";
import { QUESTION } from "@/lib/results-chapter/ingest/columns";
import type { CleaningChange, CleaningQuestion, Column, ColumnKind, Level } from "@/lib/results-chapter/types";
import { canUndo, groupChanges, KIND_NAMES, repeatsIn } from "./cleaning-words";
import { HeadingRows } from "./heading-rows";
import { impossibleValues } from "./impossible";
import { LeftOutRows } from "./left-out-rows";
import { ImpossibleValues } from "./impossible-values";
import { rowsLeftOut } from "./sheet-rows";
import type { Study } from "./study";
import { Button, Fold, IconButton, Notice, plural, Question, Select, StepHeading } from "./ui";

export interface CleanStepProps {
  study: Study;
  cleaned: IngestResult;
  busy: string | null;
  problem: string | null;
  onCorrect: (correction: Correction, label: string, change?: CleaningChange) => void;
  onAnswer: (question: CleaningQuestion, answer: string) => void;
  onNext: () => void;
}

const LONG_LIST = 8;

export function CleanStep({ study, cleaned, busy, problem, onCorrect, onAnswer, onNext }: CleanStepProps) {
  const { dataset, changes, removedIdentifiers, questions } = cleaned;
  const identifiers = changes.filter((c) => c.rule === "identifier_removed");
  const others = changes.filter((c) => c.rule !== "identifier_removed" && !isImpossible(c));
  const impossible = impossibleValues(cleaned);
  // A left-out row that looks like a patient has its own place above.
  const shownAbove = new Set(rowsLeftOut(cleaned).patients.map((r) => r.reason));
  const likePatients = shownAbove.size > 0;
  const leftOut = <LeftOutRows cleaned={cleaned} onCorrect={onCorrect} />;
  const check = others.filter((c) => c.needsReview && !(c.columnId === null && shownAbove.has(c.reason)));
  const fixed = groupChanges(others.filter((c) => !c.needsReview));
  const answers = study.overrides.answers ?? {};
  // An answered question is no longer asked; keep it in sight so the answer can be changed.
  // What 0 and 1 mean is asked later, for the columns the plan uses.
  const later = (q: CleaningQuestion) => q.id === QUESTION.zeroOne || q.id === QUESTION.oneTwo || q.id.startsWith(QUESTION.sex) || q.id.startsWith(QUESTION.opposite);
  const asked = [...study.asked.filter((q) => answers[q.id] !== undefined), ...questions.filter((q) => answers[q.id] === undefined && !later(q))];
  const undo = (change: CleaningChange) =>
    change.rule === "user_row_removed" && change.row !== null
      ? onCorrect({ type: "keep_row", row: change.row }, `Put row ${change.row} back`)
      : change.rule === "user_row_not_patient"
      ? // Their own word taken back, not a fix that is left undone.
        onCorrect({ type: "undo", change }, `Took back that row ${change.row} is not a patient`)
      : onCorrect({ type: "undo", change: { row: change.row, columnId: change.columnId, rule: change.rule, before: change.before } }, "Reversed a fix", change);

  return (
    <section>
      <StepHeading
        note={
          others.length === 0
            ? impossible.length > 0 ? "Your file itself is never changed." : "Nothing needed fixing. Your file itself is never changed."
            : `${plural(others.length, "thing")} tidied. Every one is listed here and can be undone. Your file itself is never changed.`
        }
      >
        {plural(dataset.rows.length, repeatsIn(cleaned, study.overrides).samePatient ? "row" : "patient")}, {plural(dataset.columns.length, "column")}
      </StepHeading>

      {problem && <Notice tone="bad" title="The sheet could not be cleaned">{problem}</Notice>}

      {/* First: it can give the columns other names, and then earlier corrections to them are lost. */}
      <HeadingRows cleaned={cleaned} overrides={study.overrides} onCorrect={onCorrect} />

      {(identifiers.length > 0 || removedIdentifiers.length > 0) && (
        <div className="rc-removed">
          <ShieldCheck size={22} aria-hidden />
          <div>
            <h3>Removed to protect your patients</h3>
            <ul>
              {identifiers.map((change) => (
                <li key={change.columnId}>
                  <span>{change.reason}</span>
                  <Button tone="quiet" small onClick={() => undo(change)} aria-label={`Put back: ${change.reason}`}>
                    Put back
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {likePatients && leftOut}

      {asked.length > 0 && (
        <div className="rc-block">
          <h3>Is this right?</h3>
          <p className="rc-small">Where an answer is already chosen, change it only if it is wrong.</p>
          {asked.map((q) => (
            <Question key={q.id} question={q.question} options={q.options} assumed={q.assumed} value={answers[q.id] ?? q.assumed} onChange={(answer) => onAnswer(q, answer)} />
          ))}
        </div>
      )}

      <ImpossibleValues values={impossible} onCorrect={onCorrect} />

      <Repeats cleaned={cleaned} overrides={study.overrides} onCorrect={onCorrect} />

      {check.length > 0 && (
        <div className="rc-block">
          <h3>Please check against the case sheets</h3>
          <ChangeList changes={check} columns={dataset.columns} onUndo={undo} onCorrect={onCorrect} editable />
        </div>
      )}

      {!likePatients && leftOut}

      {fixed.length > 0 && (
        <div className="rc-block">
          <h3>Fixed for you</h3>
          {fixed.map((group) => (
            <Fold key={group.title} title={group.title} count={group.changes.length}>
              <ChangeList changes={group.changes} columns={dataset.columns} onUndo={undo} onCorrect={onCorrect} />
            </Fold>
          ))}
        </div>
      )}

      {study.undone.length > 0 && (
        <div className="rc-block">
          <h3>Left as you typed it</h3>
          <ul className="rc-changes">
            {study.undone.map((change) => (
              <li key={changeKey(change)}>
                <p className="rc-undone">{change.reason}</p>
                <Button
                  tone="quiet"
                  small
                  onClick={() => onCorrect({ type: "redo", change: { row: change.row, columnId: change.columnId, rule: change.rule, before: change.before } }, isImpossible(change) ? "Took back a decision" : "Made a fix again", change)}
                >
                  {isImpossible(change) ? "Decide again" : "Fix it again"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rc-block">
        <h3>How each column was read</h3>
        <p className="rc-small">The names are printed in the chapter, so make them read well.</p>
        <ColumnTable columns={dataset.columns} total={dataset.rows.length} onCorrect={onCorrect} />
      </div>

      <div className="rc-next">
        <Button tone="main" busy={busy !== null} onClick={onNext}>
          {busy ?? (study.plan ? "Go to the plan" : "Choose the tests")}
          {!busy && <ArrowRight size={16} aria-hidden />}
        </Button>
      </div>
    </section>
  );
}

/** Rows of the same patient, or copies of a row. They stay in until the resident says otherwise. */
function Repeats({ cleaned, overrides, onCorrect }: { cleaned: IngestResult; overrides: Study["overrides"]; onCorrect: CleanStepProps["onCorrect"] }) {
  const { keepOne } = overrides;
  if (keepOne) {
    const n = cleaned.changes.filter((c) => c.rule === "copy_removed").length;
    return (
      <div className="rc-block">
        <h3>{keepOne.by === "identical" ? "Copied rows are left out" : `Only the ${keepOne.keep} row of each patient is used`}</h3>
        <p className="rc-small">{plural(n, "row")} left out. Each is listed below under “Your own corrections”, and can be put back there.</p>
        <div className="rc-row">
          <Button small onClick={() => onCorrect({ type: "keep_all" }, "Put the repeated rows back")}>
            Use every row again
          </Button>
        </div>
      </div>
    );
  }
  const { samePatient, copies } = repeatsIn(cleaned, overrides);
  if (!samePatient && !copies) return null;
  return (
    <div className="rc-block">
      <h3>{samePatient ? "Some patients have more than one row" : "Some rows are copies of another row"}</h3>
      <p className="rc-small">Every row is counted as a separate patient, which makes the sample look larger than it is. Leave the extra rows out unless they are different patients.</p>
      <div className="rc-row">
        {samePatient && (
          <>
            <Button small onClick={() => onCorrect({ type: "keep_one", by: "id", keep: "first" }, "Kept the first row of each patient")}>
              Keep each patient’s first row
            </Button>
            <Button small onClick={() => onCorrect({ type: "keep_one", by: "id", keep: "last" }, "Kept the last row of each patient")}>
              Keep each patient’s last row
            </Button>
          </>
        )}
        {copies && (
          <Button small onClick={() => onCorrect({ type: "keep_one", by: "identical", keep: "first" }, "Left out the copied rows")}>
            Leave out the copies
          </Button>
        )}
      </div>
    </div>
  );
}

const changeKey = (c: CleaningChange) => JSON.stringify([c.rule, c.columnId, c.row, c.before]);
const cell = (v: CleaningChange["before"]) => (v === null || v === "" ? "blank" : String(v));

function ChangeList({ changes, columns, onUndo, onCorrect, editable }: {
  changes: CleaningChange[];
  columns: Column[];
  onUndo: (change: CleaningChange) => void;
  onCorrect: CleanStepProps["onCorrect"];
  editable?: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? changes : changes.slice(0, LONG_LIST);
  return (
    <>
      <ul className="rc-changes" data-editable={editable || undefined}>
        {shown.map((change, i) => {
          const column = columns.find((c) => c.id === change.columnId);
          const single = change.row !== null && change.columnId !== null;
          const swapped = change.before !== null && change.before !== change.after;
          return (
            <li key={`${changeKey(change)}${i}`}>
              <div>
                <p>{change.reason}</p>
                {(single || swapped) && (
                  <p className="rc-where">
                    {column && <span>{column.label}</span>}
                    {change.row !== null && <span>row {change.row}</span>}
                    {swapped && (
                      <span>
                        <del>{cell(change.before)}</del> <span aria-hidden>→</span> <ins>{cell(change.after)}</ins>
                      </span>
                    )}
                  </p>
                )}
              </div>
              {editable && ["duplicate_row", "duplicate_id", "similar_row"].includes(change.rule) && change.row !== null && (
                  <div className="rc-row">
                    <Button small onClick={() => change.row !== null && onCorrect({ type: "drop_row", row: change.row }, `Left out row ${change.row}`)}>
                      Leave out row {change.row}
                    </Button>
                  </div>
                )}
                {editable && single && !change.rule.startsWith("duplicate") && change.rule !== "user_value" && change.row !== null && change.columnId !== null && (
                  <CellFix key={String(change.after)} row={change.row} columnId={change.columnId} label={column?.label ?? "value"} value={change.after} onCorrect={onCorrect} />
                )}
              {canUndo(change) && !(editable && change.before === change.after) && (
                <IconButton label={`Undo: ${change.reason}`} onClick={() => onUndo(change)}>
                  <ArrowCounterClockwise size={16} />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
      {changes.length > LONG_LIST && (
        <Button tone="quiet" small onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${changes.length}`}
        </Button>
      )}
    </>
  );
}

function CellFix({ row, columnId, label, value, onCorrect }: { row: number; columnId: string; label: string; value: CleaningChange["after"]; onCorrect: CleanStepProps["onCorrect"] }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const typed = text.trim();
  const isNew = typed !== (value === null ? "" : String(value));
  const send = (next: string | number | null) => onCorrect({ type: "value", columnId, row, value: next }, `Corrected ${label} in row ${row}`);
  return (
    <form
      className="rc-cell-fix"
      onSubmit={(e) => {
        e.preventDefault();
        if (isNew) send(typed === "" ? null : Number.isFinite(Number(typed)) ? Number(typed) : typed);
      }}
    >
      <input aria-label={`Correct value of ${label} in row ${row}`} value={text} onChange={(e) => setText(e.target.value)} />
      <Button small type="submit" disabled={!isNew}>
        Correct it
      </Button>
      {value !== null && (
        <Button small tone="quiet" onClick={() => send(null)}>
          Leave blank
        </Button>
      )}
    </form>
  );
}

const KINDS: ColumnKind[] = ["continuous", "binary", "nominal", "ordinal", "date", "text", "id"];

function ColumnTable({ columns, total, onCorrect }: { columns: Column[]; total: number; onCorrect: CleanStepProps["onCorrect"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? columns : columns.slice(0, 12);
  return (
    <>
      <ul className="rc-columns">
        {shown.map((column) => (
          <li key={column.id}>
            <Rename column={column} onCorrect={onCorrect} />
            <Select
              hideLabel
              label={`What ${column.label} holds`}
              value={column.kind}
              options={KINDS.map((kind) => ({ value: kind, label: KIND_NAMES[kind] }))}
              onChange={(kind) => onCorrect({ type: "kind", columnId: column.id, kind: kind as ColumnKind }, `Changed how ${column.label} is read`)}
            />
            <Levels column={column} onCorrect={onCorrect} />
            <span className="rc-missing" data-some={column.missing > 0 || undefined}>
              {column.missing === 0 ? "complete" : `${column.missing} of ${total} missing`}
            </span>
          </li>
        ))}
      </ul>
      {columns.length > 12 && (
        <Button tone="quiet" small onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${columns.length} columns`}
        </Button>
      )}
    </>
  );
}

function Rename({ column, onCorrect }: { column: Column; onCorrect: CleanStepProps["onCorrect"] }) {
  // The box is reset by its key when the name changes elsewhere, e.g. by Undo.
  return (
    <input
      key={column.label}
      className="rc-rename"
      aria-label={`Name of the column ${column.label}`}
      defaultValue={column.label}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const label = e.target.value.trim();
        if (label && label !== column.label) onCorrect({ type: "rename", columnId: column.id, label }, `Renamed ${column.label}`);
        else e.target.value = column.label;
      }}
    />
  );
}

/** The categories of a column. For two of them the second is the event, which decides the direction of every odds ratio. */
function Levels({ column, onCorrect }: { column: Column; onCorrect: CleanStepProps["onCorrect"] }) {
  const levels = column.levels ?? [];
  const [open, setOpen] = useState(() => levels.length <= 6 && levels.some((l) => String(l.value) === l.label && typeof l.value === "number"));
  if (levels.length === 0) return <span className="rc-levels">{column.unit ?? ""}</span>;
  const change = (next: Level[], label: string) => onCorrect({ type: "levels", columnId: column.id, levels: next }, label);
  const two = column.kind === "binary" && levels.length === 2;
  if (!open) {
    const names = levels.map((l) => l.label);
    return (
      <button type="button" className="rc-levels rc-link" onClick={() => setOpen(true)} aria-label={`Name the categories of ${column.label}: ${names.join(", ")}`}>
        {names.length > 5 ? `${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : names.join(", ")}
      </button>
    );
  }
  return (
    <div className="rc-level-names" role="group" aria-label={`Categories of ${column.label}`}>
      {levels.map((level) => (
        <label key={String(level.value)}>
          {String(level.value) !== level.label || typeof level.value === "number" ? <span>{String(level.value)} is</span> : null}
          <input
            key={level.label}
            aria-label={`Name for ${level.value} in ${column.label}`}
            defaultValue={level.label}
            onBlur={(e) => {
              const label = e.target.value.trim();
              if (label && label !== level.label) change(levels.map((l) => (l === level ? { ...l, label } : l)), `Named a category of ${column.label}`);
              else e.target.value = level.label;
            }}
          />
        </label>
      ))}
      {two && (
        <p className="rc-small">
          {levels[1].label} counts as the event.{" "}
          <button type="button" className="rc-link" onClick={() => change([levels[1], levels[0]], `Swapped the event for ${column.label}`)}>
            Use {levels[0].label} instead
          </button>
        </p>
      )}
    </div>
  );
}
