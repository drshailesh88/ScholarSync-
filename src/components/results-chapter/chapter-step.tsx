import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ArrowRight, GraduationCap, PenNib } from "@phosphor-icons/react";
import { parseInline } from "@/lib/results-chapter/docx";
import type { AnalysisOutput, ResultFigure, ResultTable, ResultsChapter, TableCell } from "@/lib/results-chapter/types";
import { layOutChapter, refusals, type Section } from "./chapter-layout";
import { SidePanel, type Panel } from "./side-panel";
import { traceCell, traceIndex, traceProse, type Entry, type LabelOfColumn, type Trace } from "./trace";
import { PROVISIONAL } from "./codes";
import { inShort, listed, NOT_FINAL, type ImpossibleValue } from "./impossible";
import { BLANKS_OPEN, listedBlanks, type OpenBlank } from "./open-blanks";
import { ROWS_LEFT_OUT, sayRowsLeftOut, type RowRef } from "./sheet-rows";
import { Button, Notice, plural, showPlace, StepHeading } from "./ui";

export interface ChapterStepProps {
  chapter: ResultsChapter;
  outputs: AnalysisOutput[];
  chapterNumber: number;
  labelOf: LabelOfColumn;
  /** The sheet or plan has changed since the chapter was written. */
  stale: boolean;
  /** Names of coded columns whose meaning nobody has confirmed. */
  unconfirmed: string[];
  onConfirmCodes: () => void;
  /** Values that cannot be right and that nobody has decided about. */
  impossible: ImpossibleValue[];
  /** Blanks counted as an answer without anyone having said so. */
  blanks: OpenBlank[];
  onDecide: () => void;
  /** Rows that look like patients and are not in this chapter. */
  rowsOut: RowRef[];
  onRows: () => void;
  busy: string | null;
  problem: string | null;
  onRewrite: () => void;
  onPolish: (() => void) | null;
  onNext: () => void;
}

export function ChapterStep(props: ChapterStepProps) {
  const { chapter, outputs, chapterNumber, labelOf, stale, busy, problem } = props;
  const [panel, setPanel] = useState<Panel | null>(null);
  const layout = useMemo(() => layOutChapter(chapter, outputs, chapterNumber), [chapter, outputs, chapterNumber]);
  const index = useMemo(() => traceIndex(outputs, labelOf), [outputs, labelOf]);
  const refused = useMemo(() => refusals(outputs), [outputs]);
  // What was left out has its own notice, so it is not said twice.
  const warnings = useMemo(() => chapter.warnings.filter((w) => !refused.some((r) => w.includes(r.why))), [chapter, refused]);
  // The chapter's own copy wins: it carries the notes about what is still provisional.
  const tables = useMemo(() => new Map([...outputs.flatMap((o) => o.tables), ...chapter.tables].map((t) => [t.id, t])), [chapter, outputs]);
  const figures = useMemo(() => new Map([...chapter.figures, ...outputs.flatMap((o) => o.figures)].map((f) => [f.id, f])), [chapter, outputs]);
  const everything = useMemo(() => [...index.values()].flat(), [index]);
  const note = (section: Section) => section.outputs.flatMap((o) => chapter.teaching.filter((t) => t.analysisId === o.spec.id))[0];
  const showTrace = (trace: Trace) => setPanel({ type: "trace", trace });
  const selected = panel?.type === "trace" ? panel.trace : null;

  const teach = (output: AnalysisOutput) => {
    const lesson = chapter.teaching.find((t) => t.analysisId === output.spec.id);
    if (lesson) setPanel({ type: "teach", note: lesson, title: output.spec.title });
  };

  return (
    <section>
      <StepHeading note="Click any number to see the test, the exact value and the line of R behind it.">Your results chapter</StepHeading>
      {problem && <Notice tone="bad" title="That did not work">{problem}</Notice>}
      {stale && (
        <Notice tone="caution" title="The sheet or the plan has changed since this was written" actions={<Button tone="main" busy={busy !== null} onClick={props.onRewrite}>{busy ?? "Write it again"}</Button>} />
      )}
      {props.unconfirmed.length > 0 && (
        <Notice
          tone="caution"
          title={PROVISIONAL}
          actions={<Button onClick={props.onConfirmCodes}>Confirm the codes</Button>}
        >
          <p>Say what the numbers in {props.unconfirmed.length > 3 ? plural(props.unconfirmed.length, "column") : props.unconfirmed.join(", ")} mean. A code read the wrong way round reverses the result. The Word file says “Provisional” until then.</p>
        </Notice>
      )}
      {props.impossible.length > 0 && (
        <Notice tone="caution" title={NOT_FINAL} actions={<Button onClick={props.onDecide}>Correct it, leave it out or keep it</Button>}>
          <p>{listed(props.impossible, (v) => `${inShort(v)} (${v.who})`)}. The number was used as typed. The Word file says “Provisional” until you decide.</p>
        </Notice>
      )}
      {props.rowsOut.length > 0 && (
        <Notice tone="caution" title={ROWS_LEFT_OUT} actions={<Button onClick={props.onRows}>Look at {props.rowsOut.length === 1 ? "this row" : "these rows"}</Button>}>
          <p>{sayRowsLeftOut(props.rowsOut)} The Word file says so too.</p>
        </Notice>
      )}
      {props.blanks.length > 0 && (
        <Notice tone="caution" title={BLANKS_OPEN} actions={<Button onClick={props.onDecide}>Say what a blank means</Button>}>
          <p>{listedBlanks(props.blanks)}. The Word file says “Provisional” until you say whether that is right.</p>
        </Notice>
      )}
      {refused.length > 0 && (
        <Notice tone="caution" title="Left out on purpose">
          <ul>
            {refused.map((r, i) => (
              <li key={i}>
                <strong>{r.what === r.analysis ? r.what : `${r.what}, in “${r.analysis}”`}.</strong> {r.why}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {warnings.length > 0 && (
        <Notice tone="caution" title="Read these before you submit">
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </Notice>
      )}

      <div className="rc-chapter">
        <article className="rc-paper" aria-label="Results chapter">
          <header>
            <p>CHAPTER {chapterNumber}</p>
            <h2>{layout.title}</h2>
          </header>
          {layout.sections.map((section) => {
            const owner = section.outputs[0];
            const entries = section.outputs.length > 0 ? section.outputs.flatMap((o) => index.get(o) ?? []) : everything;
            return (
              <section key={section.id} id={section.id}>
                {section.heading && (
                  <div className="rc-paper-heading" data-level={section.heading.level}>
                    <Heading level={section.heading.level}>
                      <span>{section.heading.number}</span> {section.heading.text}
                    </Heading>
                    {owner && note(section) && (
                      <Button small tone="quiet" icon={<GraduationCap size={16} aria-hidden />} onClick={() => teach(owner)} aria-label={`Teach me: ${owner.spec.title}`}>
                        Teach me
                      </Button>
                    )}
                  </div>
                )}
                {section.blocks.map((block, i) => {
                  if (block.type === "paragraph") {
                    return <Paragraph key={i} text={block.text} entries={entries} about={section.outputs.length > 0} numbers={layout.numbers} selected={selected} onTrace={showTrace} />;
                  }
                  if (block.type === "table") {
                    const table = tables.get(block.tableId);
                    const output = outputs.find((o) => o.tables.some((t) => t.id === block.tableId));
                    return table && <TableView key={i} table={table} caption={layout.numbers.tables.get(table.id) ?? ""} entries={output ? (index.get(output) ?? []) : everything} selected={selected} onTrace={showTrace} />;
                  }
                  const figure = figures.get(block.figureId);
                  return figure && <FigureView key={i} figure={figure} caption={layout.numbers.figures.get(figure.id) ?? ""} />;
                })}
              </section>
            );
          })}
        </article>
        <SidePanel panel={panel} layout={layout} onClose={() => setPanel(null)} onTeach={teach} hasLesson={(o) => chapter.teaching.some((t) => t.analysisId === o.spec.id)} />
      </div>

      <div className="rc-next">
        <Button tone="main" onClick={props.onNext}>
          Get the files
          <ArrowRight size={16} aria-hidden />
        </Button>
        {props.onPolish && !stale && (
          <Button icon={<PenNib size={16} aria-hidden />} busy={busy !== null} onClick={props.onPolish}>
            {busy ?? "Smooth the wording"}
          </Button>
        )}
        {props.onPolish && !stale && <p className="rc-small">Smoothing sends the sentences and results, never patient rows. No number can change.</p>}
      </div>
    </section>
  );
}

function Heading({ level, children }: { level: 1 | 2 | 3; children: ReactNode }) {
  if (level === 1) return <h3>{children}</h3>;
  return level === 2 ? <h4>{children}</h4> : <h5>{children}</h5>;
}

// ── Moving between numbers with the arrow keys ─────────────────────────────
/** One Tab stop per table or paragraph; the arrow keys go from number to number. */
function moveBetweenNumbers(e: KeyboardEvent<HTMLElement>) {
  const steps: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
  const step = steps[e.key];
  if (!step || !(e.target instanceof HTMLElement) || !e.target.matches(".rc-number")) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".rc-number")];
  const at = all.indexOf(e.target);
  let next: HTMLElement | undefined;
  if (step[1] !== 0 || e.target.dataset.row === undefined) next = all[at + step[1] + step[0]];
  else {
    const row = Number(e.target.dataset.row);
    const column = Number(e.target.dataset.column);
    const beyond = all.filter((n) => (Number(n.dataset.row) - row) * step[0] > 0);
    const rows = beyond.map((n) => Number(n.dataset.row));
    const target = step[0] > 0 ? Math.min(...rows) : Math.max(...rows);
    next = beyond.filter((n) => Number(n.dataset.row) === target).sort((a, b) => Math.abs(Number(a.dataset.column) - column) - Math.abs(Number(b.dataset.column) - column))[0];
  }
  if (!next) return;
  e.preventDefault();
  all.forEach((n) => (n.tabIndex = -1));
  next.tabIndex = 0;
  next.focus();
}

function NumberButton({ trace, first, selected, onTrace, row, column, children }: {
  trace: Trace;
  first: boolean;
  selected: Trace | null;
  onTrace: (trace: Trace) => void;
  row?: number;
  column?: number;
  children: ReactNode;
}) {
  return (
    <button type="button" className="rc-number" tabIndex={first ? 0 : -1} aria-pressed={selected === trace} data-row={row} data-column={column} onClick={() => onTrace(trace)}>
      {children}
    </button>
  );
}

// ── Prose ──────────────────────────────────────────────────────────────────
const REFERENCE = /\{\{\s*(table|figure)\s*:\s*([^{}\s]+)\s*\}\}/g;

function Styled({ text, children }: { text: ReturnType<typeof parseInline>[number]; children: ReactNode }) {
  let out = children;
  if (text.script === "super") out = <sup>{out}</sup>;
  if (text.script === "sub") out = <sub>{out}</sub>;
  if (text.italic) out = <em>{out}</em>;
  if (text.bold) out = <strong>{out}</strong>;
  return <>{out}</>;
}

/** Bold, italic P, superscripts: the same reading as the Word file. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((piece, i) => (
        <Styled key={i} text={piece}>
          {piece.text}
        </Styled>
      ))}
    </>
  );
}

/** Keeps "P = 0.002" on one line, as a printed page does. */
const keepTogether = (text: string) => text.replace(/ ?([=<>≥≤±]) ?/g, (part) => part.replace(/ /g, "\u00a0"));

/** Punctuation touching the numbers on either side of a stretch of text. */
function splitEdges(segments: ReturnType<typeof traceProse>, k: number): { lead: string; middle: string; tail: string } {
  const segment = segments[k];
  if (!segment || segment.trace) return { lead: "", middle: "", tail: "" };
  const lead = segments[k - 1]?.trace ? (/^[^\s\w]+/.exec(segment.text)?.[0] ?? "") : "";
  const rest = segment.text.slice(lead.length);
  const tail = segments[k + 1]?.trace ? (/(\s?[=<>≥≤±]\s?)?[^\s\w]*$/.exec(rest)?.[0] ?? "") : "";
  return { lead, middle: rest.slice(0, rest.length - tail.length), tail };
}

interface ProseProps {
  text: string;
  entries: Entry[];
  /** The text belongs to one analysis. */
  about: boolean;
  numbers: ReturnType<typeof layOutChapter>["numbers"];
  selected: Trace | null;
  onTrace: (trace: Trace) => void;
}

function Paragraph({ text, entries, about, numbers, selected, onTrace }: ProseProps) {
  const parts = useMemo(() => {
    const out: ({ type: "link"; label: string; to: string } | { type: "text"; piece: ReturnType<typeof parseInline>[number]; segments: ReturnType<typeof traceProse> })[] = [];
    const printed = text.replace(REFERENCE, (_, kind: string, id: string) => (kind === "table" ? numbers.tables : numbers.figures).get(id) ?? "");
    let from = 0;
    let offset = 0;
    const addText = (piece: string) => {
      for (const styled of parseInline(piece)) {
        out.push({ type: "text", piece: styled, segments: traceProse(styled.text, printed, offset, entries, about) });
        offset += styled.text.length;
      }
    };
    for (const match of text.matchAll(REFERENCE)) {
      addText(text.slice(from, match.index));
      const label = (match[1] === "table" ? numbers.tables : numbers.figures).get(match[2]) ?? "";
      out.push({ type: "link", label, to: `rc-${match[1]}-${match[2]}` });
      offset += label.length;
      from = match.index + match[0].length;
    }
    addText(text.slice(from));
    return out;
  }, [text, entries, about, numbers]);
  const firstTrace = parts.flatMap((part) => (part.type === "text" ? part.segments : [])).find((segment) => segment.trace)?.trace;
  return (
    <p onKeyDown={moveBetweenNumbers}>
      {parts.map((part, i) =>
        part.type === "link" ? (
          <button key={i} type="button" className="rc-link" onClick={() => showPlace(part.to)}>
            {part.label}
          </button>
        ) : (
          <Styled key={i} text={part.piece}>
            {part.segments.map((segment, k) => {
              // A line may break beside a button, so a bracket or % next to one travels with it.
              if (!segment.trace) return <Fragment key={k}>{keepTogether(splitEdges(part.segments, k).middle)}</Fragment>;
              return (
                <span key={k} className="rc-together">
                  {keepTogether(splitEdges(part.segments, k - 1).tail)}
                  <NumberButton trace={segment.trace} first={segment.trace === firstTrace} selected={selected} onTrace={onTrace}>
                    {segment.text}
                  </NumberButton>
                  {splitEdges(part.segments, k + 1).lead}
                </span>
              );
            })}
          </Styled>
        ),
      )}
    </p>
  );
}

// ── Tables and figures ─────────────────────────────────────────────────────
function headingAbove(header: TableCell[][], column: number): string {
  return header
    .map((row) => {
      let at = 0;
      for (const cell of row) {
        at += cell.colSpan ?? 1;
        if (column < at) return cell.text;
      }
      return "";
    })
    .join(" ");
}

/** Which way a table goes on past its edge; "" when all of it is in view. */
function useBeyond(): [RefObject<HTMLDivElement | null>, "" | "more" | "end", () => void] {
  const box = useRef<HTMLDivElement>(null);
  const [beyond, setBeyond] = useState<"" | "more" | "end">("");
  const look = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const spare = el.scrollWidth - el.clientWidth;
    setBeyond(spare <= 2 ? "" : el.scrollLeft < spare - 2 ? "more" : "end");
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // The watcher also reports once at the start, so the first look needs no call of its own.
    el.addEventListener("scroll", look, { passive: true });
    const watcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    watcher?.observe(el);
    return () => {
      el.removeEventListener("scroll", look);
      watcher?.disconnect();
    };
  }, [look]);
  // One screenful at a time, less the first column, which stays in place.
  const turn = () => {
    const el = box.current;
    if (!el) return;
    const names = el.querySelector("th")?.offsetWidth ?? 0;
    el.scrollTo({ left: beyond === "end" ? 0 : el.scrollLeft + Math.max(80, el.clientWidth - names - 24) });
  };
  return [box, beyond, turn];
}

const WIDE_TABLE = 7;

function TableView({ table, caption, entries, selected, onTrace }: { table: ResultTable; caption: string; entries: Entry[]; selected: Trace | null; onTrace: (trace: Trace) => void }) {
  const traces = useMemo(() => {
    return table.rows.map((row, r) => {
      const label = row[0]?.text ?? "";
      // An indented row ("Male") belongs to the last row set flush left ("Sex").
      const parent = table.rows.slice(0, r + 1).findLast((above) => !above[0]?.indent)?.[0]?.text ?? label;
      let column = 0;
      return row.map((cell, i) => {
        const at = column;
        column += cell.colSpan ?? 1;
        return i === 0 && !cell.values?.length ? null : traceCell(cell, `${parent} ${label} ${headingAbove(table.header, at)}`, entries);
      });
    });
  }, [table, entries]);
  const firstTrace = traces.flat().find((t) => t !== null);
  const [box, beyond, turn] = useBeyond();
  const columns = table.header[0]?.reduce((n, cell) => n + (cell.colSpan ?? 1), 0) ?? 0;
  return (
    <figure className="rc-table" id={`rc-table-${table.id}`} tabIndex={-1}>
      <figcaption>
        <strong>{caption}</strong> <Inline text={table.title} />
      </figcaption>
      <div className="rc-scroll" ref={box} data-beyond={beyond || undefined} data-wide={columns >= WIDE_TABLE || undefined} role="region" aria-label={`${caption} ${table.title}`} tabIndex={0} onKeyDown={moveBetweenNumbers}>
        <table>
          <thead>
            {table.header.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <th key={c} scope="col" colSpan={cell.colSpan} data-align={cell.align ?? (c === 0 ? "left" : "center")}>
                    <Inline text={keepTogether(cell.text)} />
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => {
                  const trace = traces[r][c];
                  const isFirst = trace !== null && trace === firstTrace;
                  const body = trace ? (
                    <NumberButton trace={trace} first={isFirst} selected={selected} onTrace={onTrace} row={r} column={c}>
                      <Inline text={cell.text} />
                    </NumberButton>
                  ) : (
                    <Inline text={cell.text} />
                  );
                  const Tag = c === 0 ? "th" : "td";
                  return (
                    <Tag key={c} scope={c === 0 ? "row" : undefined} colSpan={cell.colSpan} data-align={cell.align ?? (c === 0 ? "left" : "center")} data-bold={cell.bold || undefined} style={cell.indent ? { paddingInlineStart: `${0.6 + cell.indent * 1.1}em` } : undefined}>
                      {body}
                    </Tag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {beyond && (
        <Button small tone="quiet" aria-label={beyond === "more" ? `More columns of ${caption}` : `Back to the first columns of ${caption}`} onClick={turn}>
          {beyond === "more" ? "More columns" : "Back to the first columns"}
          {beyond === "more" ? <ArrowRight size={15} aria-hidden /> : <ArrowLeft size={15} aria-hidden />}
        </Button>
      )}
      {table.footnotes.length > 0 && (
        <div className="rc-footnotes">
          {table.footnotes.map((f) => (
            <p key={f}>
              <Inline text={f} />
            </p>
          ))}
        </div>
      )}
    </figure>
  );
}

function FigureView({ figure, caption }: { figure: ResultFigure; caption: string }) {
  // Shown as a picture, so nothing inside the drawing can act on the page.
  const source = useMemo(() => (figure.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(figure.svg)}` : null), [figure.svg]);
  const [large, setLarge] = useState(false);
  return (
    <figure className="rc-figure" id={`rc-figure-${figure.id}`} tabIndex={-1}>
      {source ? (
        <div className="rc-scroll" data-large={large || undefined} role="region" aria-label={`${caption} ${figure.title}`} tabIndex={0}>
          {/* eslint-disable-next-line @next/next/no-img-element -- also used outside Next */}
          <img src={source} alt={figure.title} width={figure.width} height={figure.height} />
        </div>
      ) : (
        <p className="rc-no-drawing">Drawings are not kept with a saved chapter. Upload the same sheet to draw this again.</p>
      )}
      <figcaption>
        <strong>{caption}</strong> <Inline text={figure.title} />
        {figure.legend && figure.legend !== figure.title && (
          <span className="rc-legend">
            <Inline text={figure.legend} />
          </span>
        )}
      </figcaption>
      {source && (
        <Button small tone="quiet" aria-pressed={large} aria-label={`${large ? "Fit" : "Enlarge"} ${caption}`} onClick={() => setLarge(!large)}>
          {large ? "Fit to the page" : "Enlarge"}
        </Button>
      )}
    </figure>
  );
}
