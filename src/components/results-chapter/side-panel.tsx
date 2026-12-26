/** Beside the chapter: the contents, the working behind a number, or a lesson. */
import { useEffect, useRef, useState } from "react";
import { Check, Copy, GraduationCap, X } from "@phosphor-icons/react";
import type { AnalysisOutput, StatResult, TeachingNote } from "@/lib/results-chapter/types";
import type { ChapterLayout } from "./chapter-layout";
import { exact, type Trace } from "./trace";
import { Button, IconButton, showPlace } from "./ui";

export type Panel = { type: "trace"; trace: Trace } | { type: "teach"; note: TeachingNote; title: string };

export function SidePanel({ panel, layout, onClose, onTeach, hasLesson }: {
  panel: Panel | null;
  layout: ChapterLayout;
  onClose: () => void;
  onTeach: (output: AnalysisOutput) => void;
  hasLesson: (output: AnalysisOutput) => boolean;
}) {
  const box = useRef<HTMLElement>(null);
  const from = useRef<Element | null>(null);
  const isOpen = panel !== null;
  useEffect(() => {
    if (!isOpen) return;
    from.current = document.activeElement;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onClose();
      if (from.current instanceof HTMLElement) from.current.focus();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [isOpen, onClose]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [panel]);

  if (!panel) {
    return (
      <nav className="rc-panel rc-contents" aria-label="In this chapter">
        <h3>In this chapter</h3>
        <ol>
          {layout.sections.map(
            (s) =>
              s.heading && (
                <li key={s.id} data-level={s.heading.level}>
                  <button type="button" onClick={() => showPlace(s.id)}>
                    <span>{s.heading.number}</span> {s.heading.text}
                  </button>
                </li>
              ),
          )}
        </ol>
      </nav>
    );
  }
  return (
    <aside ref={box} className="rc-panel rc-panel-open" aria-label={panel.type === "trace" ? "Behind this number" : "Lesson"} aria-live="polite">
      <header>
        <h3>{panel.type === "trace" ? "Behind this number" : panel.title}</h3>
        <IconButton label="Close" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      {panel.type === "trace" ? <TraceView trace={panel.trace} onTeach={hasLesson(panel.trace.output) ? onTeach : null} /> : <Lesson key={panel.note.analysisId} note={panel.note} />}
    </aside>
  );
}

function degrees(result: StatResult): string {
  const df = result.statistic?.df;
  if (df === undefined) return "";
  return ` (df ${Array.isArray(df) ? df.map(exact).join(", ") : exact(df)})`;
}

function TraceView({ trace, onTeach }: { trace: Trace; onTeach: ((output: AnalysisOutput) => void) | null }) {
  const { printed, result, test, entries, code, output } = trace;
  const main = test ?? result;
  const checks = main.assumptions;
  return (
    <div className="rc-trace">
      <p className="rc-printed">{printed}</p>
      <dl className="rc-values">
        {entries.map((e) => (
          <div key={e.id}>
            <dt>{e.name}</dt>
            <dd>{exact(e.value)}</dd>
          </div>
        ))}
      </dl>
      <h4>{test ? `Groups compared with ${test.label}` : result.label}</h4>
      <dl className="rc-values">
        {main.status === "ok" && main.statistic && !entries.some((e) => e.value === main.statistic?.value) && (
          <div>
            <dt>{main.statistic.name}</dt>
            <dd>
              {exact(main.statistic.value)}
              {degrees(main)}
            </dd>
          </div>
        )}
        {main.status === "ok" && main.p !== undefined && !entries.some((e) => e.value === main.p) && (
          <div>
            <dt>P value</dt>
            <dd>{exact(main.p)}</dd>
          </div>
        )}
        <div>
          <dt>Patients</dt>
          <dd>{exact(main.n)}</dd>
        </div>
      </dl>
      {main.status === "refused" && <p>{main.refusal}</p>}
      {main.choices.length > 0 && (
        <>
          <h4>How it was done</h4>
          <ul>{main.choices.map((c) => <li key={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</li>)}</ul>
        </>
      )}
      {checks.length > 0 && (
        <>
          <h4>Checks</h4>
          <ul className="rc-checks">
            {checks.map((c) => (
              <li key={c.name + c.detail} data-passed={c.passed ?? "unknown"}>
                <strong>
                  {c.name}: {c.passed === null ? "not tested" : c.passed ? "yes" : "no"}
                </strong>{" "}
                {c.detail}
              </li>
            ))}
          </ul>
        </>
      )}
      {main.warnings.length > 0 && (
        <>
          <h4>Take care</h4>
          <ul>{main.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </>
      )}
      {code && (
        <>
          <h4>The same in R</h4>
          <Code code={code} />
        </>
      )}
      {onTeach && (
        <Button small icon={<GraduationCap size={16} aria-hidden />} onClick={() => onTeach(output)}>
          Teach me this test
        </Button>
      )}
    </div>
  );
}

function Code({ code }: { code: NonNullable<Trace["code"]> }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code.lines.join("\n")).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div className="rc-code-box">
      <pre className="rc-code" tabIndex={0}>
        {code.lines.map((line, i) => (
          <span key={i} data-marked={i === code.marked || undefined}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
      <IconButton label={copied ? "Copied" : "Copy the R code"} onClick={copy}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </IconButton>
    </div>
  );
}

/** A lesson on several tests arrives as one text; each test ("Chi-square test: …") gets its own paragraph. */
function Paragraphs({ text }: { text: string }) {
  return text.split(/(?<=[.?!]) (?=[A-Z][^.:?!]{2,60}: |What it assumes: )/).map((part, i) => {
    const heading = /^([A-Z][^.:?!]{2,60}): /.exec(part);
    if (!heading) return <p key={i}>{part}</p>;
    const rest = part.slice(heading[0].length);
    return (
      <p key={i}>
        <strong>{heading[1]}.</strong> {rest.charAt(0).toUpperCase() + rest.slice(1)}
      </p>
    );
  });
}

function Lesson({ note }: { note: TeachingNote }) {
  return (
    <div className="rc-lesson">
      <h4>What it is</h4>
      <Paragraphs text={note.what} />
      <h4>Why it was chosen</h4>
      <Paragraphs text={note.why} />
      <h4>How to read your result</h4>
      <Paragraphs text={note.howToRead} />
      {note.viva.length > 0 && (
        <>
          <h4>Viva questions</h4>
          <p className="rc-small">Answer each aloud, then open it.</p>
          {note.viva.map((v) => (
            <details key={v.question} className="rc-viva">
              <summary>{v.question}</summary>
              <p>{v.answer}</p>
            </details>
          ))}
        </>
      )}
    </div>
  );
}
