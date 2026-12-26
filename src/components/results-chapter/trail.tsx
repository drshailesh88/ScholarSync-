/** The steps, with what each one has produced so far. */
import { Check } from "@phosphor-icons/react";

export const STEPS = ["upload", "clean", "confirm", "plan", "chapter", "export"] as const;
export type StepId = (typeof STEPS)[number];

const NAMES: Record<StepId, string> = { upload: "Upload", clean: "Clean", confirm: "Confirm", plan: "Plan", chapter: "Chapter", export: "Export" };

export interface TrailStep {
  id: StepId;
  /** "92 patients, 24 columns". */
  result: string;
  done: boolean;
  open: boolean;
}

export function Trail({ steps, current, onGo }: { steps: TrailStep[]; current: StepId; onGo: (id: StepId) => void }) {
  return (
    <nav aria-label="Steps" className="rc-trail">
      <ol>
        {steps.map(({ id, result, done, open }) => (
          <li key={id} data-done={done || undefined} data-current={id === current || undefined}>
            <button type="button" disabled={!open} aria-current={id === current ? "step" : undefined} onClick={() => onGo(id)}>
              <span className="rc-trail-name">
                {NAMES[id]}
                {done && <Check size={13} weight="bold" aria-label="done" />}
              </span>
              <span className="rc-trail-result">{result}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
