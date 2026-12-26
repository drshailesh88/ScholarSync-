/** The screens for planned tables: giving them on the first step, and what became of them beside the plan. */
import { useId, useRef, useState } from "react";
import { FileDoc, Trash, X } from "@phosphor-icons/react";
import type { AnalysisPlan } from "@/lib/results-chapter/types";
import { emptyTables, isFromExample, nameOf, newTables, standing, titlesIn, type FollowedTables, type GivenTables, type RemovedLine, type Stripped } from "./planned-tables";
import { Button, Fold, IconButton, Notice, plural, Question } from "./ui";

const OWN = "My own empty tables, from the protocol";
const EXAMPLE = "The tables of a similar thesis or paper";

export interface GiveTablesProps {
  tables: GivenTables | null;
  stripped: Stripped | null;
  hasSheet: boolean;
  /** False where no planner can be reached, so that tables cannot be followed. */
  canFollow: boolean;
  onTables: (tables: GivenTables | null, label: string, typing?: string) => void;
}

export function GiveTables({ tables, stripped, hasSheet, canFollow, onTables }: GiveTablesProps) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [trouble, setTrouble] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const readWord = async (file: File) => {
    setTrouble(null);
    setReading(true);
    try {
      const { docxTables } = await import("@/lib/results-chapter/plan/docxTables");
      const raw = await docxTables(await file.arrayBuffer());
      onTables({ ...(tables ?? newTables("own")), raw, fileName: file.name, removed: [] }, `Read the tables of ${file.name}`);
    } catch (error) {
      setTrouble(error instanceof Error && error.message ? error.message : "This Word file could not be read. Paste the tables instead.");
    } finally {
      setReading(false);
    }
  };

  return (
    <Fold title="Add the tables you plan to show" open={tables !== null}>
      <p className="rc-small">You can skip this. It helps when your protocol already has empty tables, or when a similar study has tables you like.</p>
      {!canFollow && <Notice tone="caution">Tables cannot be followed from this page. You can still add them: their titles are listed beside the simple plan, so that you can add what they need.</Notice>}
      <Question
        question="Whose tables are they?"
        options={[OWN, EXAMPLE]}
        assumed=""
        value={tables ? (tables.source === "own" ? OWN : EXAMPLE) : ""}
        onChange={(option) => {
          const source = option === OWN ? "own" : "example";
          onTables(tables ? { ...tables, source } : newTables(source), "Chose whose tables these are");
        }}
      />
      {tables && (
        <>
          {canFollow && (
            <p className="rc-small">
              {tables.source === "own"
                ? "The plan will fill these tables, in the same order, and tell you which rows your sheet cannot fill."
                : "Your plan stays your own. It is compared with this study to show what your sheet lacks, and gains three analyses at most."}
            </p>
          )}
          <input
            ref={input}
            type="file"
            accept=".docx"
            className="rc-hidden"
            tabIndex={-1}
            aria-hidden
            data-testid="tables-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void readWord(file);
            }}
          />
          {tables.fileName === null ? (
            <div className="rc-field">
              <label htmlFor={id}>Paste the tables here</label>
              <textarea
                id={id}
                className="rc-paste"
                rows={5}
                value={tables.raw}
                placeholder="Copy whole tables from Word, with their titles"
                aria-describedby={`${id}-help`}
                onChange={(e) => {
                  setTrouble(null);
                  onTables({ ...tables, raw: e.target.value }, "Edited the planned tables", "tables");
                }}
              />
              <p className="rc-small" id={`${id}-help`}>Results may be in them. They are taken out on this computer.</p>
            </div>
          ) : (
            <p className="rc-given-file">
              <FileDoc size={20} aria-hidden />
              <strong>{tables.fileName}</strong>
            </p>
          )}
          <div className="rc-row">
            <Button icon={<FileDoc size={16} aria-hidden />} busy={reading} onClick={() => input.current?.click()}>
              {tables.fileName === null ? "Choose a Word file instead" : "Choose another Word file"}
            </Button>
            {tables.fileName !== null && <Button tone="quiet" onClick={() => onTables({ ...tables, raw: "", fileName: null, removed: [] }, "Chose to paste the tables")}>Paste instead</Button>}
            <Button
              tone="quiet"
              onClick={() => {
                setTrouble(null);
                onTables(null, "Took the planned tables away");
              }}
            >
              Leave this out
            </Button>
          </div>
          {trouble && <p className="rc-field-error" role="alert">{trouble}</p>}
          {tables.raw.trim() !== "" && (hasSheet ? stripped && <Headings tables={tables} stripped={stripped} canFollow={canFollow} onTables={onTables} /> : <p className="rc-small">Open your spreadsheet too, and you will see here what can be used from these tables.</p>)}
        </>
      )}
    </Fold>
  );
}

/** Exactly what may leave the computer, line by line. */
function Headings({ tables, stripped, canFollow, onTables }: { tables: GivenTables; stripped: Stripped; canFollow: boolean; onTables: GiveTablesProps["onTables"] }) {
  const titleId = useId();
  const { tables: shown } = standing(stripped.text, tables.removed);
  const remove = (line: RemovedLine, label: string) => onTables({ ...tables, removed: [...tables.removed, line] }, label);
  if (stripped.text === "") return <Notice tone="caution" title="No headings were found">Paste the whole table, with its title, its column headings and its first column.</Notice>;
  return (
    <div className="rc-headings" role="group" aria-labelledby={titleId}>
      <h4 id={titleId}>{canFollow ? "From your tables, only this leaves your computer" : "The headings found"}</h4>
      <p className="rc-small">
        {canFollow ? "It is sent when you choose the tests. Results, numbers and names are taken out, but please read it once and remove any line you do not want to send." : "Nothing here is sent anywhere."}
      </p>
      {shown.length > 0 ? (
        <ul className="rc-headings-list" tabIndex={0} aria-label="Headings of your tables">
          {shown.map((table) => (
            <li key={table.key}>
              <div className="rc-headings-title">
                <strong>{table.title?.text ?? "Table without a title"}</strong>
                <IconButton label={`Remove the whole table "${table.key}"`} onClick={() => remove({ table: table.key, line: null, nth: 0 }, "Removed a planned table")}>
                  <Trash size={16} />
                </IconButton>
                {table.title && (
                  <IconButton label={`Remove the title "${table.title.text}"`} onClick={() => remove({ table: table.key, line: table.title?.text ?? "", nth: 0 }, "Removed the title of a planned table")}>
                    <X size={14} />
                  </IconButton>
                )}
              </div>
              <ul>
                {table.lines.map((line) => (
                  <li key={`${line.text}#${line.nth}`}>
                    <span>{line.text.replace(/^- /, "")}</span>
                    <IconButton label={`Remove the line "${line.text.replace(/^- /, "")}"`} onClick={() => remove({ table: table.key, line: line.text, nth: line.nth }, "Removed a line of the planned tables")}>
                      <X size={14} />
                    </IconButton>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p>You have removed every line, so nothing from these tables is used.</p>
      )}
      {tables.removed.length > 0 && (
        <p className="rc-small">
          {plural(tables.removed.length, "removal")}.{" "}
          <button type="button" className="rc-link" onClick={() => onTables({ ...tables, removed: [] }, "Put back what was removed from the planned tables")}>
            Put everything back
          </button>
        </p>
      )}
      {stripped.cut && <p className="rc-small">This is very long, so only its first part was read. Leave out tables you do not need.</p>}
      {stripped.leftOut.length > 0 && (
        <Fold title="Words taken out" count={stripped.leftOut.length}>
          <p className="rc-small">
            These stay on this screen. They are not sent or saved. If one belongs in a heading, use it in your study question and it will stay.
          </p>
          <p className="rc-left-out">{stripped.leftOut.join(", ")}</p>
        </Fold>
      )}
    </div>
  );
}

const listed = (names: string[]) => names.join(", ");

export function TablesBesidePlan({ given, text, followed, plan }: { given: GivenTables | null; text: string; followed: FollowedTables | null; plan: AnalysisPlan }) {
  if (!followed) {
    if (!given || given.raw.trim() === "") return null;
    const titles = titlesIn(text);
    return given.source === "own" ? (
      <Notice tone="caution" title="Your planned tables were not followed">
        <p>{titles.length > 0 ? "Compare the analyses below with your tables, and use “Add an analysis” for what is missing. Your tables:" : "Nothing could be used from them, so compare the analyses below with your tables."}</p>
        {titles.length > 0 && <ul>{titles.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      </Notice>
    ) : (
      <Notice tone="caution" title="The similar study was not used">The analyses below were chosen without its tables.</Notice>
    );
  }
  const place = new Map(plan.analyses.map((a, i) => [a.id, i] as const));
  const filling = (ids: string[]) => ids.flatMap((id) => { const at = place.get(id); return at === undefined ? [] : [`${at + 1}. ${plan.analyses[at].title}`]; });
  const rows = followed.answers.map((t) => ({ ...t, name: nameOf(t), by: filling(t.analyses) }));
  if (rows.length === 0) return null;

  if (followed.source === "own") {
    const empty = new Set(emptyTables(followed, plan).map((t) => t.id));
    return (
      <div className="rc-block">
        <h3>Your planned tables</h3>
        <ul className="rc-planned">
          {rows.map((t) => (
            <li key={t.id} data-empty={empty.has(t.id) || undefined}>
              <strong>{t.name}</strong>
              {t.by.length > 0 ? <span>Filled by {listed(t.by)}</span> : <span className={empty.has(t.id) ? "rc-field-caution" : undefined}>{empty.has(t.id) ? `Nothing in this plan fills it.${t.missing.length > 0 ? "" : " Add an analysis below, or leave the table out."}` : "A figure that this plan does not draw."}</span>}
              {t.missing.length > 0 && <span className="rc-field-caution">Not in your sheet: {listed(t.missing)}</span>}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const lacking = [...new Set(rows.flatMap((t) => t.missing))];
  const added = plan.analyses.filter(isFromExample);
  return (
    <div className="rc-block">
      <h3>What the similar study shows</h3>
      <p className="rc-small">Use this to check your sheet. Your plan still answers your own question.</p>
      {lacking.length > 0 ? (
        <Notice tone="caution" title="Your sheet has no column for">
          <ul>{lacking.map((row) => <li key={row}>{row}</li>)}</ul>
          <p>If your question needs any of these, ask your guide before you go on.</p>
        </Notice>
      ) : (
        <p>Nothing was found that your question needs and your sheet lacks.</p>
      )}
      <p>{added.length === 0 ? "No analysis was added from it." : `Added from it: ${listed(added.map((a) => a.title))}. Remove any that your question does not need.`}</p>
      <Fold title="Its tables, and what is like them in your plan" count={rows.length}>
        <ul className="rc-planned">
          {rows.map((t) => (
            <li key={t.id}>
              <strong>{t.name}</strong>
              <span>{t.by.length > 0 ? listed(t.by) : "Nothing like it in your plan"}</span>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}
