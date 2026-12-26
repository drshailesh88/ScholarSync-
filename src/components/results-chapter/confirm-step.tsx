/** The last things only the resident knows: what the codes mean, and the plan's own questions. */
import { useId, useState } from "react";
import { ArrowRight, ArrowsDownUp, CheckCircle } from "@phosphor-icons/react";
import type { Correction } from "@/lib/results-chapter/ingest";
import { NOT_ANSWERED } from "@/lib/results-chapter/plan/autoplan";
import type { AnalysisPlan, CleaningChange, Level } from "@/lib/results-chapter/types";
import { inOrder, inWords, isAboutCodes, isOpen, isUnnamed, type CodedColumn } from "./codes";
import type { ImpossibleValue } from "./impossible";
import { ImpossibleValues } from "./impossible-values";
import type { OpenBlank } from "./open-blanks";
import { writtenAnswer } from "./own-words";
import { isNewUpload } from "./planned-tables";
import { openRoles } from "./planning";
import { Button, Fold, Notice, plural, Question, StepHeading } from "./ui";

/** Column id → the names given to its codes. */
export type CodeNames = Record<string, Level[]>;

export interface ConfirmStepProps {
  coded: CodedColumn[];
  /** The plan's questions, less those the codes answer. */
  questions: AnalysisPlan["questions"];
  /** Ids of questions for which nothing may be assumed: the plan counts a blank as an answer. */
  must: string[];
  blanks: OpenBlank[];
  /** What an answer means for these patients. */
  noteOn: (question: AnalysisPlan["questions"][number], answer: string) => string | undefined;
  answers: Record<string, string>;
  busy: string | null;
  problem: string | null;
  onConfirm: (names: CodeNames, label: string) => void;
  onAnswer: (questionId: string, answer: string, typing?: string) => void;
  /** Goes on with everything as it stands; `names` are codes the person named without pressing "This is right". */
  onUse: (names: CodeNames) => void;
  impossible: ImpossibleValue[];
  onCorrect: (correction: Correction, label: string, change?: CleaningChange) => void;
}

const signature = (c: CodedColumn) => JSON.stringify([c.levels, c.doubt]);
const named = (levels: Level[]) => levels.every((l) => l.label.trim() !== "");

export function ConfirmStep({ coded, questions, must, blanks, noteOn, answers, busy, problem, onConfirm, onAnswer, onUse, impossible, onCorrect }: ConfirmStepProps) {
  const [drafts, setDrafts] = useState<CodeNames>({});
  const [apart, setApart] = useState<string[]>([]);
  const [changing, setChanging] = useState<string[]>([]);
  const [asked, setAsked] = useState(false);

  // Columns with the same codes and names are confirmed together, unless one decides a direction.
  const cards: CodedColumn[][] = [];
  for (const column of coded) {
    if (column.confirmed && !changing.includes(column.id)) continue;
    const alone = column.directs || apart.includes(column.id) || changing.includes(column.id);
    const mates = alone ? undefined : cards.find(([first]) => !first.directs && !apart.includes(first.id) && !changing.includes(first.id) && signature(first) === signature(column));
    if (mates) mates.push(column);
    else cards.push([column]);
  }
  const done = coded.filter((c) => c.confirmed && !changing.includes(c.id));
  const grades = cards.filter(([first]) => first.isGrade && !first.directs);
  const pressing = cards.filter((c) => !grades.includes(c));
  const card = (columns: CodedColumn[]) => (
    <CodeCard
      key={columns[0].id}
      columns={columns}
      draft={drafts[columns[0].id]}
      onDraft={(levels) => setDrafts((all) => ({ ...all, [columns[0].id]: levels }))}
      onApart={(id) => setApart((ids) => [...ids, id])}
      onConfirm={(levels) => confirm(columns, levels)}
    />
  );
  const aboutCodes = questions.filter((q) => isAboutCodes(q) && !must.includes(q.id));
  // What the plan could not tell from the sheet stands first, and stays there once it is answered.
  const roles = questions.filter((q) => q.assumed === NOT_ANSWERED);
  const aboutBlanks = questions.filter((q) => must.includes(q.id) && !roles.includes(q));
  const aboutStudy = questions.filter((q) => !isAboutCodes(q) && !roles.includes(q) && !aboutBlanks.includes(q));
  const unsettled = openRoles({ questions }, answers);

  const confirm = (columns: CodedColumn[], levels: Level[]) => {
    const names = Object.fromEntries(columns.map((c) => [c.id, levels.map((l) => ({ ...l, label: l.label.trim() }))]));
    setChanging((ids) => ids.filter((id) => !(id in names)));
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !(id in names))));
    onConfirm(names, columns.length === 1 ? `Confirmed the codes of ${columns[0].label}` : `Confirmed the codes of ${columns.length} columns`);
  };
  const isUnwritten = (q: AnalysisPlan["questions"][number]) => writtenAnswer(q, answers[q.id] ?? "")?.empty === true;
  const unwritten = questions.some((q) => !isAboutCodes(q) && isUnwritten(q));
  const use = () => {
    if (unwritten) return setAsked(true);
    const typed = cards.flatMap((columns) => {
      const levels = drafts[columns[0].id];
      return levels && named(levels) ? columns.map((c) => [c.id, levels] as const) : [];
    });
    onUse(Object.fromEntries(typed));
  };
  const waiting = cards.flatMap((columns) => {
    const levels = drafts[columns[0].id];
    return levels && named(levels) ? [] : columns.filter(isOpen);
  });

  return (
    <section>
      <StepHeading note="Only you and your guide know these. A wrong answer here can turn a result round.">Before the tests are run</StepHeading>
      {problem && <Notice tone="bad" title="That did not work">{problem}</Notice>}

      {roles.length > 0 && (
        <div className="rc-block">
          <h3>{roles.length === 1 ? "One thing only you can say" : "Two things only you can say"}</h3>
          <p className="rc-small">Your question and your column names do not settle this, so nothing has been chosen for you. The likeliest columns come first.</p>
          {roles.map((q) => (
            <Question key={q.id} question={q.question} options={q.options} assumed="" value={answers[q.id] ?? ""} onChange={(answer) => onAnswer(q.id, answer)} />
          ))}
        </div>
      )}

      <ImpossibleValues values={impossible} onCorrect={onCorrect} />

      {aboutBlanks.length > 0 && (
        <div className="rc-block">
          <h3>What does a blank mean?</h3>
          <p className="rc-small">The plan counts these blanks as an answer. Only your proforma can tell if that is right, so nothing is chosen for you.</p>
          {aboutBlanks.map((q) => (
            <StudyQuestion key={q.id} question={q} assumed="" answer={answers[q.id] ?? ""} short={asked} onAnswer={(answer, typing) => onAnswer(q.id, answer, typing)} />
          ))}
        </div>
      )}

      {coded.length + aboutCodes.length > 0 && (
        <div className="rc-block">
          <h3>What do these codes mean?</h3>
          {pressing.length > 0 && <p className="rc-small">Your sheet has numbers here and nothing in it says what they stand for. Check each one against your proforma.</p>}
          {pressing.map(card)}
          {aboutCodes.map((q) => (
            <CodeQuestion key={q.id} question={q} answer={answers[q.id]} onAnswer={(answer) => onAnswer(q.id, answer)} />
          ))}
          {grades.length > 0 && (
            <Fold title="Grades and scores, kept as numbers" count={grades.flat().length}>
              {grades.map(card)}
            </Fold>
          )}
          {done.length > 0 && (
            <ul className="rc-code-done">
              {done.map((c) => (
                <li key={c.id}>
                  <CheckCircle size={18} weight="fill" aria-label="Confirmed" />
                  <span>
                    <strong>{c.label}</strong> {inWords(c.levels)}
                  </span>
                  <Button tone="quiet" small onClick={() => setChanging((ids) => [...ids, c.id])} aria-label={`Change the codes of ${c.label}`}>
                    Change
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {aboutStudy.length > 0 && (
        <div className="rc-block">
          <h3>{aboutStudy.length === 1 ? "One question about the study" : `${aboutStudy.length} questions about the study`}</h3>
          <p className="rc-small">The usual answer is already chosen. Change what is wrong, or ask your guide and come back.</p>
          {aboutStudy.map((q) => (
            <StudyQuestion key={q.id} question={q} assumed={q.assumed} answer={answers[q.id] ?? q.assumed} note={noteOn(q, answers[q.id] ?? q.assumed)} short={asked} onAnswer={(answer, typing) => onAnswer(q.id, answer, typing)} />
          ))}
        </div>
      )}

      {coded.length + questions.length + impossible.length === 0 && <Notice tone="plain">There is nothing to confirm for this plan.</Notice>}

      <div className="rc-next">
        <Button tone="main" busy={busy !== null} onClick={use}>
          {busy ?? "Use these"}
          {!busy && <ArrowRight size={16} aria-hidden />}
        </Button>
        {unsettled && <p className="rc-small">{unsettled.text}</p>}
        {blanks.length > 0 && <p className="rc-small">You have not said yet what a blank means. You can go on, but the results will be marked “Provisional” until you do.</p>}
        {waiting.length > 0 && (
          <p className="rc-small">
            The codes of {plural(waiting.length, "column")} are not confirmed yet. You can go on, but the results will be marked “Provisional” until they are.
          </p>
        )}
      </div>
    </section>
  );
}

/** One of the plan's questions. Some answers need words of the person's own; these are kept as they are typed, so that nothing on the screen moves when the box is left. */
function StudyQuestion({ question: q, answer, assumed, note, short, onAnswer }: {
  question: AnalysisPlan["questions"][number];
  answer: string;
  assumed: string;
  note?: string;
  /** The person tried to go on. */
  short: boolean;
  onAnswer: (answer: string, typing?: string) => void;
}) {
  const id = useId();
  const written = writtenAnswer(q, answer);
  const byColumn = /I will say which/.test(answer) ? "Choose the test for each column in the next step: chi-square for separate kinds." : undefined;
  if (!written) return <Question question={q.question} options={q.options} multiple={q.multiple} assumed={assumed} value={answer} onChange={(option) => onAnswer(option)} note={note ?? byColumn} />;
  const missing = short && written.empty;
  return (
    <div className="rc-rows-question">
      <Question question={q.question} options={written.options} assumed={written.options.includes(assumed) ? assumed : ""} value={written.chosen ? written.option : answer} onChange={(option) => onAnswer(option)} note={written.chosen ? undefined : note} />
      {written.chosen && (
        <div className="rc-field">
          <label htmlFor={id}>{written.label}</label>
          <input id={id} value={written.text} maxLength={800} placeholder={written.example} aria-invalid={missing || undefined} onChange={(e) => onAnswer(written.answer(e.target.value), "words")} />
          {missing && <p className="rc-field-error">{written.short}</p>}
        </div>
      )}
      {isNewUpload(answer) && <p className="rc-small">Add the columns to your file in Excel, then choose it again on the Upload step. Your question and tables stay. If you go on now, these rows are left out.</p>}
    </div>
  );
}

/** A question about codes for which there is no card. Nothing is chosen beforehand: an answer here must be a person's own. */
function CodeQuestion({ question: q, answer, onAnswer }: { question: AnalysisPlan["questions"][number]; answer: string | undefined; onAnswer: (answer: string) => void }) {
  const id = useId();
  const listed = q.options.filter((o) => !/something else|will name/i.test(o));
  return (
    <div className="rc-code-card">
      <Question question={q.question} options={listed} assumed="" value={answer ?? ""} onChange={onAnswer} />
      <div className="rc-field">
        <label htmlFor={id}>Or type what each code means</label>
        <input id={id} key={answer} defaultValue={answer && !q.options.includes(answer) ? answer : ""} placeholder="1 = …, 2 = …" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== answer && onAnswer(e.target.value.trim())} />
      </div>
    </div>
  );
}

const PAIRS = [["No", "Yes"], ["Yes", "No"]];
const SEXES = [["Male", "Female"], ["Female", "Male"]];

function CodeCard({ columns, draft, onDraft, onApart, onConfirm }: {
  columns: CodedColumn[];
  draft: Level[] | undefined;
  onDraft: (levels: Level[]) => void;
  onApart: (id: string) => void;
  onConfirm: (levels: Level[]) => void;
}) {
  const titleId = useId();
  const [short, setShort] = useState(false);
  const [first] = columns;
  const many = columns.length > 1;
  const name = many ? `${columns.length} columns` : first.label;
  const levels = draft ?? first.levels.map((l) => (isUnnamed(l) ? { ...l, label: "" } : l));
  const byCode = [...levels].sort((a, b) => Number(a.value) - Number(b.value));
  const countOf = (column: CodedColumn, value: Level["value"]) => column.counts[column.levels.findIndex((l) => l.value === value)] ?? 0;
  const unnamed = first.levels.every(isUnnamed);
  const two = levels.length === 2;
  const isSex = /\b(sex|gender)\b/i.test(first.label);
  const fills = unnamed && two && !draft ? (isSex ? SEXES : PAIRS) : [];
  const give = (names: string[]) => {
    setShort(false);
    onDraft(inOrder(byCode.map((l, i) => ({ ...l, label: names[i] }))));
  };

  return (
    <div className="rc-code-card" role="group" aria-labelledby={titleId}>
      <h4 id={titleId}>{many ? `${columns.length} columns use the same codes` : first.label}</h4>
      {first.directs && <p className="rc-small">The plan compares by this column. Read the wrong way round, it reverses the results.</p>}
      {first.doubt && !first.confirmed && <p>{first.doubt}</p>}
      {!unnamed && !first.confirmed && !draft && <p className="rc-small">“{byCode.map((l) => l.label).join("” and “")}” are the usual meaning, not something your sheet says.</p>}
      <ul className="rc-code-names">
        {byCode.map((level) => (
          <li key={String(level.value)}>
            <span className="rc-code-value">{String(level.value)}</span>
            <span aria-hidden>=</span>
            <input
              aria-label={`What ${level.value} means in ${name}`}
              aria-invalid={(short && level.label.trim() === "") || undefined}
              value={level.label}
              placeholder="Type what it means"
              onChange={(e) => onDraft(levels.map((l) => (l.value === level.value ? { ...l, label: e.target.value } : l)))}
              onBlur={() => draft && onDraft(inOrder(draft))}
            />
            {!many && <span className="rc-code-count">{plural(countOf(first, level.value), "patient")}</span>}
          </li>
        ))}
      </ul>
      {many && (
        <ul className="rc-code-columns">
          {columns.map((c) => (
            <li key={c.id}>
              <span>
                <strong>{c.label}</strong> {byCode.map((l) => `${l.value}: ${countOf(c, l.value)}`).join(", ")}
              </span>
              <Button tone="quiet" small onClick={() => onApart(c.id)} aria-label={`${c.label} uses other codes`}>
                Different
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!many && first.missing > 0 && <p className="rc-small">{plural(first.missing, "patient")} without a value.</p>}
      {fills.length > 0 && (
        <div className="rc-row">
          {fills.map((names) => (
            <Button key={names[0]} small onClick={() => give(names)}>
              {byCode.map((l, i) => `${l.value} = ${names[i]}`).join(", ")}
            </Button>
          ))}
        </div>
      )}
      {first.isEvent && named(levels) && (
        <p className="rc-small">
          The plan counts patients with “{levels[1].label}”.{" "}
          <button type="button" className="rc-link" onClick={() => onDraft([levels[1], levels[0]])}>
            Count “{levels[0].label}” instead
          </button>
        </p>
      )}
      {short && !named(levels) && <p className="rc-field-error">Say what every code means first{unnamed ? ", or keep the numbers" : ""}.</p>}
      <div className="rc-row">
        <Button icon={<CheckCircle size={18} aria-hidden />} onClick={() => (named(levels) ? onConfirm(levels) : setShort(true))} aria-label={`This is right for ${name}`}>
          {many ? columns.length === 2 ? "This is right for both" : `This is right for all ${columns.length}` : "This is right"}
        </Button>
        {two && named(levels) && (
          <Button tone="quiet" icon={<ArrowsDownUp size={16} aria-hidden />} onClick={() => give([byCode[1].label, byCode[0].label])} aria-label={`Swap the names of ${name}`}>
            Swap them
          </Button>
        )}
        {unnamed && !named(levels) && !isSex && (
          <Button tone="quiet" onClick={() => onConfirm(first.levels.map((l) => ({ ...l, label: String(l.value) })))} aria-label={`Keep the numbers of ${name}`}>
            Keep the numbers (a grade or score)
          </Button>
        )}
      </div>
    </div>
  );
}
