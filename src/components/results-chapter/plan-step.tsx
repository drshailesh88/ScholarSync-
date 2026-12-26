import { useState } from "react";
import { ArrowDown, ArrowRight, ArrowUp, LockSimple, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import type { DatasetProfile } from "@/lib/results-chapter/ingest";
import type { PlanContext } from "@/lib/results-chapter/plan/context";
import { profileToText } from "@/lib/results-chapter/plan/profileText";
import type { PlanIssue } from "@/lib/results-chapter/plan/schema";
import type { AnalysisPlan, AnalysisSpec, AnalysisType } from "@/lib/results-chapter/types";
import { PROVISIONAL, type OpenCodes } from "./codes";
import { inShort, listed, NOT_FINAL, type ImpossibleValue } from "./impossible";
import { TablesBesidePlan } from "./planned-tables-parts";
import { openRoles } from "./planning";
import { ANALYSES, expressionInWords, filterInWords, isUnfilled, moveAnalysis, newAnalysis, plainMessage, replaceAnalysis, sentence, testInWords, type PlanColumns } from "./plan-words";
import { PlanEditor } from "./plan-editor";
import type { Study } from "./study";
import { Button, Dialog, IconButton, Notice, plural, StepHeading } from "./ui";

export interface PlanStepProps {
  study: Study;
  plan: AnalysisPlan;
  columns: PlanColumns;
  context: PlanContext;
  issues: PlanIssue[];
  profile: DatasetProfile;
  canAskPlanner: boolean;
  busy: string | null;
  problem: string | null;
  onPlan: (plan: AnalysisPlan, label: string) => void;
  /** Questions about the study, less those about codes. */
  questions: AnalysisPlan["questions"];
  /** Coded columns whose meaning nobody has confirmed. */
  openCodes: OpenCodes[];
  impossible: ImpossibleValue[];
  /** The table headings as the person left them; empty when there are none. */
  tablesText: string;
  /** The question or the tables changed after the plan was made. */
  madeForOther: boolean;
  onNewPlan: () => void;
  /** Names or answers changed after the plan was made. */
  outOfStep: boolean;
  /** Goes back to the codes and questions. */
  onConfirm: () => void;
  onReplan: () => void;
  onNext: () => void;
}

export function PlanStep(props: PlanStepProps) {
  const { study, plan, columns, issues, busy, problem, onPlan } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const errorsOf = (id: string) => issues.filter((i) => i.where?.analysis === id);
  const broken = plan.analyses.filter((a) => errorsOf(a.id).some((i) => i.severity === "error"));
  const unsettled = openRoles(plan, study.answers);
  const general = issues.filter((i) => !i.where?.analysis && !i.where?.derivation);

  const add = (type: AnalysisType) => {
    const spec = newAnalysis(type, plan, columns);
    onPlan({ ...plan, analyses: [...plan.analyses, spec] }, `Added "${spec.title}"`);
    setAdding(false);
    setEditing(spec.id);
  };

  return (
    <section>
      <StepHeading note={study.question}>{plural(plan.analyses.length, "analysis", "analyses")} to answer your question</StepHeading>

      <Sent {...props} />
      {problem && <Notice tone="bad" title="The chapter could not be written">{problem}</Notice>}
      {study.planWarnings.length > 0 && (
        <Notice tone="caution" title={study.planSource === "auto" ? "A basic plan, made from the column names" : "Worth knowing"}>
          <Lines items={study.planWarnings} />
        </Notice>
      )}
      {props.madeForOther ? (
        <Notice tone="caution" title={`Your question${study.tables ? ", tables" : ""} or design changed after this plan was made`} actions={<Button onClick={props.onNewPlan} busy={busy !== null}>Make a new plan</Button>}>
          A new plan replaces this one, with the changes you made to it. You can undo that.
        </Notice>
      ) : (
        <TablesBesidePlan given={study.tables} text={props.tablesText} followed={study.planTables} plan={plan} />
      )}
      {general.length > 0 && <Notice tone="caution"><Lines items={[...new Set(general.map((i) => plainMessage(i.message, columns)))].filter((m) => !study.planWarnings.includes(m))} /></Notice>}

      {props.openCodes.length > 0 && (
        <Notice tone="caution" title={PROVISIONAL} actions={<Button onClick={props.onConfirm}>Confirm the codes</Button>}>
          <p>{props.openCodes.map((c) => c.label).join(", ")}: nobody has said what the numbers mean. You can run the tests now, but the results will be marked until these are confirmed.</p>
        </Notice>
      )}
      {props.impossible.length > 0 && (
        <Notice tone="caution" title={NOT_FINAL} actions={<Button onClick={props.onConfirm}>Correct it, leave it out or keep it</Button>}>
          <p>{listed(props.impossible, (v) => `${inShort(v)} (${v.who})`)}. You can run the tests now, but the results will be marked until you decide.</p>
        </Notice>
      )}
      {unsettled && (
        <Notice tone="caution" title={unsettled.title} actions={<Button onClick={props.onConfirm}>Choose now</Button>}>
          <p>{unsettled.text}</p>
        </Notice>
      )}
      {props.outOfStep && (
        <Notice tone="caution" title="Your answers have changed since this plan was made" actions={<Button onClick={props.onReplan} busy={busy !== null}>Change the plan to match</Button>} />
      )}
      {props.questions.length > 0 && (
        <div className="rc-block">
          <h3>What the plan takes as true</h3>
          <dl className="rc-answers">
            {props.questions.map((q) => (
              <div key={q.id}>
                <dt>{q.question}</dt>
                <dd>{(study.answers[q.id] ?? q.assumed) || "None of these"}</dd>
              </div>
            ))}
          </dl>
          <Button onClick={props.onConfirm}>Change an answer</Button>
        </div>
      )}

      {plan.derivations.length > 0 && (
        <div className="rc-block">
          <h3>New columns worked out from yours</h3>
          <ul className="rc-derived">
            {plan.derivations.map((d) => {
              const wrong = issues.filter((i) => i.where?.derivation === d.id);
              return (
                <li key={d.id}>
                  <div>
                    <strong>{d.label}</strong>
                    <code>{expressionInWords(d.expression, columns)}</code>
                    {wrong.map((i) => <p key={i.message} className="rc-field-error">{plainMessage(i.message, columns)}</p>)}
                  </div>
                  <IconButton label={`Remove ${d.label}`} onClick={() => onPlan({ ...plan, derivations: plan.derivations.filter((x) => x.id !== d.id) }, `Removed ${d.label}`)}>
                    <Trash size={16} />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <ol className="rc-plan">
        {plan.analyses.map((spec, i) => (
          <PlanItem
            key={spec.id}
            spec={spec}
            {...props}
            problems={errorsOf(spec.id)}
            editing={editing === spec.id}
            first={i === 0}
            last={i === plan.analyses.length - 1}
            onEdit={(open) => setEditing(open ? spec.id : null)}
          />
        ))}
      </ol>

      {plan.analyses.length === 0 && <Notice tone="plain" title="No analyses yet">Add the first one below.</Notice>}

      <div className="rc-add">
        <Button icon={<Plus size={16} aria-hidden />} aria-expanded={adding} onClick={() => setAdding(!adding)}>
          Add an analysis
        </Button>
        {adding && (
          <ul>
            {(Object.keys(ANALYSES) as AnalysisType[]).map((type) => (
              <li key={type}>
                <button type="button" onClick={() => add(type)}>
                  <strong>{ANALYSES[type].name}</strong>
                  <span>{ANALYSES[type].hint}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rc-next">
        <Button tone="main" busy={busy !== null} disabled={plan.analyses.length === 0 || broken.length > 0} onClick={props.onNext}>
          {busy ?? "Run the tests and write the chapter"}
          {!busy && <ArrowRight size={16} aria-hidden />}
        </Button>
        {broken.length > 0 && <p className="rc-field-error">Fix or remove {plural(broken.length, "analysis", "analyses")} first: {broken.map((b) => b.title).join("; ")}.</p>}
      </div>
    </section>
  );
}

const Lines = ({ items }: { items: string[] }) => (items.length === 1 ? <p>{items[0]}</p> : <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>);

function PlanItem({ spec, plan, columns, context, problems, editing, first, last, onPlan, onEdit }: PlanStepProps & {
  spec: AnalysisSpec;
  problems: PlanIssue[];
  editing: boolean;
  first: boolean;
  last: boolean;
  onEdit: (open: boolean) => void;
}) {
  return (
    <li className="rc-plan-item" data-broken={problems.some((p) => p.severity === "error") || undefined}>
      <div className="rc-plan-head">
        <h3>{spec.title}</h3>
        <div className="rc-plan-tools">
          <IconButton label={`Move "${spec.title}" up`} disabled={first} onClick={() => onPlan(moveAnalysis(plan, spec.id, -1), `Moved "${spec.title}"`)}>
            <ArrowUp size={16} />
          </IconButton>
          <IconButton label={`Move "${spec.title}" down`} disabled={last} onClick={() => onPlan(moveAnalysis(plan, spec.id, 1), `Moved "${spec.title}"`)}>
            <ArrowDown size={16} />
          </IconButton>
          <IconButton label={`Change "${spec.title}"`} aria-expanded={editing} onClick={() => onEdit(!editing)}>
            <PencilSimple size={16} />
          </IconButton>
          <IconButton label={`Remove "${spec.title}"`} onClick={() => onPlan({ ...plan, analyses: plan.analyses.filter((a) => a.id !== spec.id) }, `Removed "${spec.title}"`)}>
            <Trash size={16} />
          </IconButton>
        </div>
      </div>
      <p>{isUnfilled(spec) ? `${ANALYSES[spec.type].hint.replace(/[.?]$/, "")}. Choose the columns below.` : sentence(spec, columns)}</p>
      {spec.filter && spec.filter.length > 0 && <p className="rc-small">Only patients where {spec.filter.map((f) => filterInWords(f, columns)).join(", and ")}.</p>}
      <dl className="rc-why">
        <dt>Test</dt>
        <dd>{testInWords(spec, columns)}</dd>
        {spec.rationale && (
          <>
            <dt>Why</dt>
            <dd>{spec.rationale}</dd>
          </>
        )}
      </dl>
      {problems.map((p) => (
        <p key={p.message} className={p.severity === "error" ? "rc-field-error" : "rc-field-caution"}>
          {plainMessage(p.message, columns)}
        </p>
      ))}
      {editing && <PlanEditor spec={spec} columns={columns} context={context} onChange={(next, label) => onPlan(replaceAnalysis(plan, next), label)} onDone={() => onEdit(false)} />}
    </li>
  );
}

function Sent({ profile, canAskPlanner, study }: PlanStepProps) {
  const [open, setOpen] = useState(false);
  const asked = canAskPlanner && (study.planSource === "model" || study.planSource === "trimmed");
  const sent = ["your question", ...(study.design ? ["the design"] : []), ...(study.methods.trim() ? ["your methods"] : []), "a summary of the columns", ...(study.tablesSent ? ["the table headings you saw"] : []), ...(asked && study.plan?.questions.length ? ["any answers you changed"] : [])];
  const parts = `${sent.slice(0, -1).join(", ")} and ${sent[sent.length - 1]}`;
  return (
    <div className="rc-privacy">
      <LockSimple size={16} aria-hidden />
      <span>
        {asked
          ? `Your patients’ rows never left this computer. Only ${parts} were sent to choose the tests.`
          : canAskPlanner && study.planSource === "auto"
            ? `Your patients’ rows never leave this computer. Only ${parts} are ever sent.`
            : "Your patients’ rows never leave this computer. This plan was made without sending anything."}{" "}
        <button type="button" className="rc-link" onClick={() => setOpen(true)}>
          {asked ? "See what was sent" : study.tablesSent ? "See the column summary and the headings" : "See the column summary"}
        </button>
      </span>
      <Dialog title="The column summary" open={open} onClose={() => setOpen(false)}>
        <p className="rc-small">One line per column: its name, what it holds, how many patients have it, and its range or categories. Categories with fewer than three patients are left out or shown without a count.</p>
        <pre className="rc-code" tabIndex={0}>{profileToText(profile)}</pre>
        {study.tablesSent && (
          <>
            <h4>The headings of your tables</h4>
            <pre className="rc-code" tabIndex={0}>{study.tablesSent}</pre>
          </>
        )}
      </Dialog>
    </div>
  );
}
