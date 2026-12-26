/** Said when the full plan did not come: once as a choice, and then as a note beside the simple plan. */
import type { PlanMiss, Study } from "./study";
import { missText, missTitle, TRIES } from "./simple-plan";
import { Button, Notice, StepHeading } from "./ui";

export function PlanChoice({ miss, study, busy, onRetry, onGoOn }: { miss: PlanMiss; study: Study; busy: boolean; onRetry: () => void; onGoOn: () => void }) {
  return (
    <section>
      <StepHeading>{missTitle(miss)}</StepHeading>
      <div className="rc-block rc-choice">
        <p>{missText(miss, study)}</p>
        <p>You can ask once more. Your question, your answers and everything you have changed are kept.</p>
        <div className="rc-row">
          <Button tone="main" busy={busy} onClick={onRetry}>
            Try again
          </Button>
          <Button disabled={busy} onClick={onGoOn}>
            {miss.of === "answers" ? "Go on with the plan from before" : "Go on with the simple plan"}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function MissNotice({ miss, study, busy, onRetry }: { miss: PlanMiss; study: Study; busy: boolean; onRetry?: () => void }) {
  const often = miss.tries >= TRIES;
  return (
    <Notice
      tone="caution"
      title={missTitle(miss)}
      actions={onRetry && <Button busy={busy} onClick={onRetry}>{miss.reason === "stopped" ? "Ask for the full plan" : often ? "Ask once more" : "Try again"}</Button>}
    >
      <p>
        {missText(miss, study)}
        {often && " You can go on with it, and ask again later."}
        {miss.of === "plan" && " The chapter and the Word file will say so."}
      </p>
    </Notice>
  );
}
