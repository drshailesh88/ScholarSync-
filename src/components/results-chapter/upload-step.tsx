import { useId, useRef, useState, type DragEvent } from "react";
import { ArrowRight, FileXls, UploadSimple } from "@phosphor-icons/react";
import type { RecordSummary } from "./adapters";
import type { OpenedBook } from "./engine";
import { GiveTables, type GiveTablesProps } from "./planned-tables-parts";
import { SheetView } from "./sheet-view";
import { Button, Fold, Notice, plural, Select, StepHeading } from "./ui";
import { DESIGNS } from "./plan-words";
import type { Problem, Study } from "./study";

const ACCEPT = ".xlsx,.xls,.xlsb,.ods,.csv,.tsv,.sav,.dta";

export interface UploadStepProps {
  study: Study;
  book: OpenedBook | null;
  isSample: boolean;
  sheetName: string | null;
  busy: string | null;
  problem: Problem | null;
  sampleLabel?: string;
  kept: RecordSummary[] | null;
  onFile: (file: File) => void;
  onSample: () => void;
  onStudy: (change: Partial<Pick<Study, "question" | "design" | "methods">>) => void;
  tables: GiveTablesProps;
  onSheet: (sheet: string) => void;
  onNext: () => void;
  onAll: () => void;
  onOpenKept: (id: number) => void;
}

export function UploadStep(props: UploadStepProps) {
  const { study, book, isSample, busy, problem, onFile, onStudy } = props;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [asked, setAsked] = useState(false);
  const questionId = useId();
  const methodsId = useId();
  const short = study.question.trim().length < 10;

  const pick = () => input.current?.click();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file) onFile(file);
  };
  const go = (then: () => void) => {
    setAsked(true);
    if (short) document.getElementById(questionId)?.focus();
    else then();
  };
  const sheet = book?.sheets.find((s) => s.name === props.sheetName) ?? book?.sheets[0];

  return (
    <section>
      <StepHeading note="Upload the spreadsheet and state the question. You get the tables, the figures and the written chapter, with the test behind every number.">
        From Master Chart to results chapter
      </StepHeading>

      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="rc-hidden"
        tabIndex={-1}
        aria-hidden
        data-testid="results-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />

      {problem && (
        <Notice tone={problem.calm ? "caution" : "bad"} title={problem.title} actions={problem.calm ? undefined : <Button onClick={pick}>Choose another file</Button>}>
          {problem.message}
        </Notice>
      )}

      <div className="rc-upload" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        {sheet && book ? (
          <div className="rc-sheet-card">
            <div className="rc-sheet-name">
              <FileXls size={22} aria-hidden />
              <div>
                <strong>{isSample ? props.sampleLabel : book.fileName}</strong>
                <span>
                  {plural(sheet.rowCount, "row")}, {plural(sheet.columnCount, "column")}
                  {isSample && ". Made-up patients, messy the way real sheets are."}
                </span>
              </div>
              <Button onClick={pick} icon={<UploadSimple size={16} aria-hidden />} small={!isSample}>
                {isSample ? "Use my own spreadsheet" : "Change file"}
              </Button>
            </div>
            {book.sheets.length > 1 && (
              <Select label="Sheet with the patients" value={sheet.name} options={book.sheets.map((s) => ({ value: s.name, label: `${s.name} (${plural(s.rowCount, "row")})` }))} onChange={props.onSheet} />
            )}
            <SheetView sheet={sheet} />
          </div>
        ) : (
          <div className="rc-drop">
            <FileXls size={34} aria-hidden />
            <Button tone="main" onClick={pick} busy={busy !== null} icon={<UploadSimple size={18} aria-hidden />}>
              {busy ?? "Choose your spreadsheet"}
            </Button>
            <p>or drop it here. Excel, CSV, SPSS or Stata, up to 40 MB. Leave it as messy as it is.</p>
            {props.sampleLabel && (
              <Button tone="quiet" onClick={props.onSample} disabled={busy !== null}>
                Try it with a sample sheet
              </Button>
            )}
          </div>
        )}

        <div className="rc-ask">
          <div className="rc-field">
            <label htmlFor={questionId}>What is your study question?</label>
            <textarea
              id={questionId}
              rows={4}
              value={study.question}
              placeholder="Example: In children with thalassaemia major, is a high serum ferritin linked to short stature?"
              aria-invalid={asked && short}
              aria-describedby={asked && short ? `${questionId}-help` : undefined}
              onChange={(e) => onStudy({ question: e.target.value })}
            />
            {asked && short && (
              <p className="rc-field-error" id={`${questionId}-help`}>
                Write the question in one sentence first. The tests are chosen to answer it.
              </p>
            )}
          </div>
          <Fold title="Add the design or your protocol’s methods" open={study.design !== "" || study.methods !== ""}>
            <Select label="Study design" value={study.design} placeholder="Work it out from the question" options={DESIGNS.map((d) => ({ value: d.label, label: d.label }))} onChange={(design) => onStudy({ design })} />
            <div className="rc-field">
              <label htmlFor={methodsId}>Statistical methods, as written in your protocol</label>
              <textarea id={methodsId} rows={4} value={study.methods} maxLength={30000} onChange={(e) => onStudy({ methods: e.target.value })} />
            </div>
          </Fold>
          <GiveTables {...props.tables} />
          <div className="rc-row">
            {isSample ? (
              <>
                <Button tone="main" disabled={!book} busy={busy !== null} onClick={() => go(props.onAll)}>
                  {busy ?? "Write the results chapter"}
                </Button>
                <Button disabled={!book || busy !== null} onClick={() => go(props.onNext)}>
                  Go step by step
                </Button>
              </>
            ) : (
              <Button tone="main" disabled={!book} busy={book !== null && busy !== null} onClick={() => go(props.onNext)}>
                {book && busy ? busy : "Clean the sheet"}
                {!busy && <ArrowRight size={16} aria-hidden />}
              </Button>
            )}
          </div>
        </div>
      </div>

      {props.kept && props.kept.length > 0 && (
        <div className="rc-kept">
          <h3>Saved chapters</h3>
          <ul>
            {props.kept.map((k) => (
              <li key={k.id}>
                <button type="button" onClick={() => props.onOpenKept(k.id)}>
                  <strong>{k.title}</strong>
                  <span>
                    {k.fileName}, {plural(k.patients, "patient")}, {plural(k.analyses, "analysis", "analyses")},{" "}
                    {new Date(k.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
