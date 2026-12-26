/** Small parts shared by the steps. */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { CaretDown, CircleNotch, X } from "@phosphor-icons/react";

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: "main" | "plain" | "quiet";
  small?: boolean;
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ tone = "plain", small, busy, icon, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={join("rc-button", `rc-button-${tone}`, small && "rc-button-small", className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <CircleNotch size={16} className="rc-spin" aria-hidden /> : icon}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ label, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className="rc-icon-button" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function StepHeading({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <header className="rc-step-heading">
      <h2 tabIndex={-1} data-step-heading>
        {children}
      </h2>
      {note && <p>{note}</p>}
    </header>
  );
}

export function Notice({ tone, title, children, actions }: { tone: "caution" | "bad" | "plain"; title?: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`rc-notice rc-notice-${tone}`} role={tone === "bad" ? "alert" : undefined}>
      {title && <strong>{title}</strong>}
      {children && <div className="rc-notice-body">{children}</div>}
      {actions && <div className="rc-row">{actions}</div>}
    </div>
  );
}

export function Fold({ title, count, children, open }: { title: ReactNode; count?: number; children: ReactNode; open?: boolean }) {
  return (
    <details className="rc-fold" open={open}>
      <summary>
        <CaretDown size={14} aria-hidden className="rc-fold-caret" />
        <span>{title}</span>
        {count !== undefined && <span className="rc-count">{count}</span>}
      </summary>
      <div className="rc-fold-body">{children}</div>
    </details>
  );
}

interface SelectOption {
  value: string;
  label: string;
}

export function Select({ label, value, options, onChange, hideLabel, placeholder }: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  hideLabel?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="rc-field">
      <label htmlFor={id} className={hideLabel ? "rc-hidden" : undefined}>
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** An assumption may be one or more of the options followed by a remark, or only a remark. */
function readAssumption(options: string[], assumed: string, multiple: boolean): { chosen: string[]; remark: string } {
  if (multiple) {
    const parts = splitAnswer(assumed);
    return { chosen: options.filter((o) => parts.includes(o)), remark: parts.filter((p) => !options.includes(p)).join("; ") };
  }
  const option = options.filter((o) => assumed.startsWith(o)).sort((a, b) => b.length - a.length)[0];
  const rest = assumed.slice(option?.length ?? 0).replace(/^[.,\s]+/, "");
  return { chosen: option === undefined ? [] : [option], remark: rest && rest.charAt(0).toUpperCase() + rest.slice(1) };
}

/** Several chosen options are kept as one text, joined by "; ". */
const splitAnswer = (answer: string) => answer.split(";").map((part) => part.trim()).filter(Boolean);

/** One question with its answers; the assumed answer is already chosen. */
/** More options than this are not all shown at once. */
const FEW = 8;

export function Question({ question, options, value, assumed, onChange, note, multiple = false }: {
  question: string;
  options: string[];
  value: string;
  assumed: string;
  onChange: (value: string) => void;
  note?: ReactNode;
  /** More than one option may be chosen. */
  multiple?: boolean;
}) {
  const name = useId();
  const { chosen, remark } = readAssumption(options, assumed, multiple);
  const ticked = value === assumed ? chosen : multiple ? splitAnswer(value) : [value];
  // A sheet can have a hundred columns: the likeliest stand in the open, and every other one in a list.
  const long = !multiple && options.length > FEW;
  const near = long ? options.filter((o, i) => i < FEW - 2 || i === options.length - 1) : options;
  const far = long ? options.filter((o) => !near.includes(o)) : [];
  const pick = (option: string, on: boolean) => onChange(multiple ? options.filter((o) => (o === option ? on : ticked.includes(o))).join("; ") : option);
  return (
    <fieldset className="rc-question">
      <legend>{question}</legend>
      {multiple && <p className="rc-small">Choose all that apply.</p>}
      <div className="rc-options">
        {near.map((option) => (
          <label key={option} className="rc-option">
            <input type={multiple ? "checkbox" : "radio"} name={name} checked={ticked.includes(option)} onChange={(e) => pick(option, e.target.checked)} />
            <span>
              {option}
              {chosen.includes(option) && <small>assumed</small>}
            </span>
          </label>
        ))}
      </div>
      {far.length > 0 && (
        <Select
          label="Another column"
          value={far.includes(value) ? value : ""}
          options={[{ value: "", label: `Choose from ${far.length} more` }, ...far.map((o) => ({ value: o, label: o }))]}
          onChange={(o) => o !== "" && onChange(o)}
        />
      )}
      {(remark || note) && <p className="rc-small">{remark} {note}</p>}
    </fieldset>
  );
}

export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open === open) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="rc-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="rc-dialog-body">
          <header>
            <h3 id={titleId}>{title}</h3>
            <IconButton label="Close" onClick={onClose}>
              <X size={18} />
            </IconButton>
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** Scrolls to a table, figure or section and puts the reading position there. */
export function showPlace(id: string) {
  const place = document.getElementById(id);
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  place?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
  place?.focus({ preventScroll: true });
}
