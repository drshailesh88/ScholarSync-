/** A value with undo and redo. Every step has a name, so the person knows what will be undone. */
export interface Step<T> {
  value: T;
  /** What was done to reach the value after this one: "Removed the age analysis". */
  label: string;
}

export interface History<T> {
  past: Step<T>[];
  present: T;
  future: Step<T>[];
  /** Typing in one field is one step, not one per letter. */
  typing?: string;
}

const LIMIT = 100;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

export function record<T>(history: History<T>, value: T, label: string, typing?: string): History<T> {
  if (Object.is(value, history.present)) return history;
  if (typing !== undefined && history.typing === typing && history.past.length > 0) {
    return { ...history, present: value, future: [] };
  }
  return {
    past: [...history.past, { value: history.present, label }].slice(-LIMIT),
    present: value,
    future: [],
    ...(typing === undefined ? {} : { typing }),
  };
}

export function undo<T>(history: History<T>): History<T> {
  const last = history.past.at(-1);
  if (!last) return history;
  return {
    past: history.past.slice(0, -1),
    present: last.value,
    future: [{ value: history.present, label: last.label }, ...history.future],
  };
}

export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (!next) return history;
  return {
    past: [...history.past, { value: history.present, label: next.label }],
    present: next.value,
    future: history.future.slice(1),
  };
}
