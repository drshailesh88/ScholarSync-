/** Changes one analysis: its name, the columns in each part, the test, and which patients. */
import { useId, useState } from "react";
import { ArrowUp, X } from "@phosphor-icons/react";
import type { PlanContext } from "@/lib/results-chapter/plan/context";
import type { AnalysisSpec, Column, Filter, Level } from "@/lib/results-chapter/types";
import { orderProblem } from "@/lib/results-chapter/run/trend";
import { ANALYSES, choiceValue, FILTER_WORDS, filterInWords, labelOf, roleValue, withField, type PlanColumns, type Role } from "./plan-words";
import { Button, IconButton, Select } from "./ui";

export interface PlanEditorProps {
  spec: AnalysisSpec;
  columns: PlanColumns;
  context: PlanContext;
  onChange: (spec: AnalysisSpec, label: string) => void;
  /** The groups are cut by their own values, so their order is fixed. */
  cutBySample: boolean;
  onOrder: (columnId: string, levels: Level[], spec: AnalysisSpec, label: string) => void;
  onDone: () => void;
}

export function PlanEditor({ spec, columns, cutBySample, onChange, onOrder, onDone }: PlanEditorProps) {
  const titleId = useId();
  const kind = ANALYSES[spec.type];
  const changed = `Changed "${spec.title}"`;
  return (
    <div className="rc-editor">
      <div className="rc-field">
        <label htmlFor={titleId}>Title in the chapter</label>
        <input
          id={titleId}
          key={spec.title}
          defaultValue={spec.title}
          onBlur={(e) => {
            const title = e.target.value.trim();
            if (title && title !== spec.title) onChange({ ...spec, title }, changed);
          }}
        />
      </div>
      {kind.roles.map((role) =>
        role.many ? (
          <Many key={role.key} role={role} chosen={roleValue(spec, role.key)} columns={columns} onChange={(ids) => onChange(withField(spec, role.key, ids), changed)} />
        ) : (
          <Select
            key={role.key}
            label={role.label}
            value={roleValue(spec, role.key)[0] ?? ""}
            placeholder={role.optional ? "None" : "Choose a column"}
            options={offered(columns, role, roleValue(spec, role.key)).map((c) => ({ value: c.id, label: c.label }))}
            onChange={(id) => onChange(withField(spec, role.key, id || undefined), changed)}
          />
        ),
      )}
      {kind.choices.map((choice) => (
        <Select
          key={choice.key}
          label={choice.label}
          value={choiceValue(spec, choice.key) || choice.options[0].value}
          options={choice.options}
          onChange={(value) => onChange(withField(spec, choice.key, value), changed)}
        />
      ))}
      {spec.type === "compare_groups" && <GroupOrder spec={spec} columns={columns} fixed={cutBySample} onChange={(next, label) => onChange(next, label)} onOrder={onOrder} />}
      {spec.type === "roc" && <Cutoff spec={spec} onChange={(next) => onChange(next, changed)} />}
      <Filters spec={spec} columns={columns} onChange={(next) => onChange(next, changed)} />
      <div className="rc-row">
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

/** Groups such as stages or age bands also get a test for trend, along the order shown here. */
function GroupOrder({ spec, columns, fixed, onChange, onOrder }: {
  spec: Extract<AnalysisSpec, { type: "compare_groups" }>;
  columns: PlanColumns;
  fixed: boolean;
  onChange: (spec: AnalysisSpec, label: string) => void;
  onOrder: PlanEditorProps["onOrder"];
}) {
  const id = useId();
  const group = columns.find((c) => c.id === spec.group);
  const levels = group?.levels ?? [];
  // Groups cut at the tertiles or quartiles get their names, lowest first, when the tests are run.
  if (!group || (levels.length < 3 && !(fixed && group.kind === "ordinal"))) return null;
  const on = spec.ordered === true;
  const column: Column = { id: group.id, label: group.label, kind: group.kind, levels: group.levels, missing: 0, sourceIndex: 0 };
  const known = orderProblem({ name: "", columns: [column], rows: [] }, column) === null;
  const toggle = (ordered: boolean) => {
    const { ordered: _was, ...rest } = spec;
    const next: AnalysisSpec = ordered ? { ...rest, ordered: true } : rest;
    const label = ordered ? `Said that the groups of ${group.label} have an order` : `Said that the groups of ${group.label} have no order`;
    if (ordered && !known) onOrder(group.id, levels, next, label);
    else onChange(next, label);
  };
  const earlier = (at: number) => onOrder(group.id, levels.map((l, i) => (i === at - 1 ? levels[at] : i === at ? levels[at - 1] : l)), spec, `Moved ${levels[at].label} earlier`);
  return (
    <div className="rc-field">
      <label className="rc-option" htmlFor={id}>
        <input id={id} type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
        <span>The groups have a natural order</span>
      </label>
      {levels.length === 0 ? (
        <span className="rc-small">From the lowest group to the highest.</span>
      ) : on ? (
        <ol className="rc-chips rc-order" aria-label={`Order of the groups of ${group.label}`}>
          {levels.map((level, at) => (
            <li key={String(level.value)}>
              {at > 0 && !fixed && (
                <button type="button" aria-label={`Move ${level.label} earlier`} onClick={() => earlier(at)}>
                  <ArrowUp size={12} />
                </button>
              )}
              <span>
                {at + 1}. {level.label}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <span className="rc-small">{levels.map((l) => l.label).join(" → ")}</span>
      )}
      {on && <span className="rc-small">Each row also gets a test for trend: do the values rise or fall from the first group to the last?{fixed ? "" : " Move a group if the order is wrong."}</span>}
    </div>
  );
}

/** Suitable columns, and whatever is chosen already even if it does not suit. */
const offered = (columns: PlanColumns, role: Role, chosen: string[]) => columns.filter((c) => role.accepts(c) || chosen.includes(c.id));

function Many({ role, chosen, columns, onChange }: { role: Role; chosen: string[]; columns: PlanColumns; onChange: (ids: string[]) => void }) {
  const rest = offered(columns, role, chosen).filter((c) => !chosen.includes(c.id));
  return (
    <div className="rc-field" role="group" aria-label={role.label}>
      <span className="rc-label">{role.label}</span>
      <ul className="rc-chips">
        {chosen.map((id, i) => (
          <li key={id}>
            {role.ordered && i > 0 && (
              <button type="button" aria-label={`Move ${labelOf(columns, id)} earlier`} onClick={() => onChange(chosen.map((x, at) => (at === i - 1 ? id : at === i ? chosen[i - 1] : x)))}>
                <ArrowUp size={12} />
              </button>
            )}
            <span>{labelOf(columns, id)}</span>
            <button type="button" aria-label={`Remove ${labelOf(columns, id)}`} onClick={() => onChange(chosen.filter((x) => x !== id))}>
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
      {rest.length > 0 && <Select hideLabel label={`Add to ${role.label}`} value="" placeholder="Add a column" options={rest.map((c) => ({ value: c.id, label: c.label }))} onChange={(id) => id && onChange([...chosen, id])} />}
    </div>
  );
}

function Cutoff({ spec, onChange }: { spec: Extract<AnalysisSpec, { type: "roc" }>; onChange: (spec: AnalysisSpec) => void }) {
  const id = useId();
  const fixed = typeof spec.cutoff === "number";
  return (
    <div className="rc-field">
      <label htmlFor={id}>Fixed cut-off (leave empty to find the best one)</label>
      <input
        id={id}
        key={String(spec.cutoff)}
        inputMode="decimal"
        defaultValue={fixed ? String(spec.cutoff) : ""}
        onBlur={(e) => {
          const text = e.target.value.trim();
          const value = Number(text);
          const next = text === "" || !Number.isFinite(value) ? "youden" : value;
          if (next !== (spec.cutoff ?? "youden")) onChange({ ...spec, cutoff: next });
        }}
      />
    </div>
  );
}

function Filters({ spec, columns, onChange }: { spec: AnalysisSpec; columns: PlanColumns; onChange: (spec: AnalysisSpec) => void }) {
  const [columnId, setColumn] = useState("");
  const [op, setOp] = useState<Filter["op"]>("==");
  const [value, setValue] = useState("");
  const column = columns.find((c) => c.id === columnId);
  const levels = column?.levels ?? [];
  const isNumber = column?.kind === "continuous";
  const set = (filter: Filter[]) => {
    const { filter: _old, ...rest } = spec;
    onChange(filter.length > 0 ? { ...rest, filter } : rest);
  };
  const ready = columnId !== "" && value.trim() !== "" && (!isNumber || Number.isFinite(Number(value)));
  return (
    <div className="rc-field" role="group" aria-label="Which patients">
      <span className="rc-label">Which patients</span>
      {!spec.filter?.length && <span className="rc-small">Everyone</span>}
      {spec.filter && spec.filter.length > 0 && (
        <ul className="rc-chips">
          {spec.filter.map((f, i) => (
            <li key={`${f.columnId}${i}`}>
              <span>{filterInWords(f, columns)}</span>
              <button type="button" aria-label={`Remove: ${filterInWords(f, columns)}`} onClick={() => set((spec.filter ?? []).filter((_, at) => at !== i))}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="rc-filter">
        <Select
          hideLabel
          label="Only patients where"
          value={columnId}
          placeholder="Only patients where…"
          options={columns.filter((c) => c.kind !== "text" && c.kind !== "id" && c.kind !== "date").map((c) => ({ value: c.id, label: c.label }))}
          onChange={(id) => {
            const next = columns.find((c) => c.id === id);
            setColumn(id);
            setOp(next?.kind === "continuous" ? ">=" : "==");
            setValue(next?.levels?.[0] ? String(next.levels[0].value) : "");
          }}
        />
        {column && (
          <>
            <Select hideLabel label="Condition" value={op} options={(isNumber ? ([">=", ">", "<=", "<", "=="] as const) : (["==", "!="] as const)).map((o) => ({ value: o, label: FILTER_WORDS[o] }))} onChange={(o) => setOp(o as Filter["op"])} />
            {levels.length > 0 ? (
              <Select hideLabel label="Value" value={value} options={levels.map((l) => ({ value: String(l.value), label: l.label }))} onChange={setValue} />
            ) : (
              <input aria-label="Value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            )}
            <IconButton label="Cancel this condition" onClick={() => setColumn("")}>
              <X size={16} />
            </IconButton>
            <Button
              small
              disabled={!ready}
              onClick={() => {
                const level = levels.find((l) => String(l.value) === value);
                set([...(spec.filter ?? []), { columnId, op, value: level ? level.value : Number(value) }]);
                setColumn("");
              }}
            >
              Add
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
