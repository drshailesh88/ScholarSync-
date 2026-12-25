import { useId, useState } from "react";
import { DownloadSimple, NotePencil } from "@phosphor-icons/react";
import { Button, Fold, Notice, StepHeading } from "./ui";

export interface ExportItem {
  id: string;
  name: string;
  what: string;
  make: () => Promise<void>;
}

export interface ExportStepProps {
  items: ExportItem[];
  chapterNumber: number;
  onChapterNumber: (n: number) => void;
  includeMethods: boolean;
  onIncludeMethods: (on: boolean) => void;
  sendToStudio: (() => Promise<void>) | null;
  keep: (() => Promise<void>) | null;
  /** The plan and results are in the person's account already. */
  kept: boolean;
  stale: boolean;
  methods: string;
}

export function ExportStep(props: ExportStepProps) {
  const { items, sendToStudio, keep, kept } = props;
  const [working, setWorking] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const numberId = useId();

  const run = async (id: string, work: () => Promise<void>) => {
    setWorking(id);
    setProblem(null);
    try {
      await work();
      setDone((d) => [...new Set([...d, id])]);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setWorking(null);
    }
  };
  const [word, ...rest] = items;

  return (
    <section>
      <StepHeading note="Everything your guide or statistician needs to check the chapter.">Take your chapter with you</StepHeading>
      {props.stale && <Notice tone="caution" title="These files are from before your last change">Go back to the chapter and write it again to include it.</Notice>}
      {problem && <Notice tone="bad" title="That did not work">{problem}</Notice>}

      <div className="rc-export-settings">
        <div className="rc-field">
          <label htmlFor={numberId}>Chapter number</label>
          <input
            id={numberId}
            type="number"
            min={1}
            max={20}
            value={props.chapterNumber}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 1 && n <= 20) props.onChapterNumber(n);
            }}
          />
        </div>
        <label className="rc-option">
          <input type="checkbox" checked={props.includeMethods} onChange={(e) => props.onIncludeMethods(e.target.checked)} />
          <span>Open with the statistical methods paragraph</span>
        </label>
      </div>
      {props.methods && (
        <Fold title="Read the statistical methods paragraph">
          <blockquote className="rc-methods">{props.methods}</blockquote>
        </Fold>
      )}

      {word && (
        <div className="rc-export-main">
          <div>
            <h3>{word.name}</h3>
            <p>{word.what}</p>
          </div>
          <Button tone="main" icon={<DownloadSimple size={18} aria-hidden />} busy={working === word.id} disabled={working !== null} onClick={() => void run(word.id, word.make)}>
            {done.includes(word.id) ? "Download again" : "Download Word file"}
          </Button>
        </div>
      )}
      <ul className="rc-export">
        {rest.map((item) => (
          <li key={item.id}>
            <div>
              <h3>{item.name}</h3>
              <p>{item.what}</p>
            </div>
            <Button icon={<DownloadSimple size={16} aria-hidden />} busy={working === item.id} disabled={working !== null} onClick={() => void run(item.id, item.make)} aria-label={`Download ${item.name}`}>
              {done.includes(item.id) ? "Again" : "Download"}
            </Button>
          </li>
        ))}
        {sendToStudio && (
          <li>
            <div>
              <h3>Open in Studio</h3>
              <p>Edit the chapter here, with its tables and figures in place.</p>
            </div>
            <Button icon={<NotePencil size={16} aria-hidden />} busy={working === "studio"} disabled={working !== null} onClick={() => void run("studio", sendToStudio)}>
              Open in Studio
            </Button>
          </li>
        )}
        {keep && (
          <li>
            <div>
              <h3>Save to your account</h3>
              <p>Keeps the plan, the results and the text. The sheet and its patients are not saved.</p>
            </div>
            <Button busy={working === "keep"} disabled={working !== null || kept} onClick={() => void run("keep", keep)}>
              {kept ? "Saved" : "Save"}
            </Button>
          </li>
        )}
      </ul>
      {items.length === 0 && !sendToStudio && <Notice tone="plain" title="Files cannot be saved from this view">Open this page in claude.ai to download the Word file, the R script and the data.</Notice>}
    </section>
  );
}
