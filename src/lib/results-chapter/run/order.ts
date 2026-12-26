/** The order of two categories, and whether two columns with other names for the same codes mean the same. */
import type { Column, Dataset, Level } from "../types";
import { certainYes, columnOf, levelsOf, NO, YES } from "./context";

const plain = (s: string): string => s.trim().toLowerCase().replace(/[\s-]+/g, " ");
/** "Not controlled", "non-adherent", "uncontrolled" against "controlled", "adherent". */
function negates(a: string, b: string): boolean {
  const [x, y] = [plain(a), plain(b)];
  return x !== y && (x.replace(/^(no|not|non|without)\s+/, "") === y || x === `un${y}` || x === `in${y}`);
}
const OPPOSITES: [RegExp, RegExp][] = [
  [/^(low|lower|below|less|under|<|≤)(?![a-z])/, /^(high|higher|above|more|over|at least|>|≥)(?![a-z])/],
  [/^mild\b/, /^severe\b/], [/^early\b/, /^(late|advanced)\b/], [/^small\b/, /^large\b/], [/^short\b/, /^long\b/], [/^young(er)?\b/, /^old(er)?\b/], [/^poor\b/, /^good\b/], [/^weak\b/, /^strong\b/],
];

/** The level whose name says that it is the higher, more or present one; undefined when that would be a guess. */
function higherByName(levels: readonly Level[]): Level | undefined {
  if (levels.length !== 2) return undefined;
  const sure = certainYes(levels);
  if (sure) return sure;
  for (const [low, high] of [[levels[0], levels[1]], [levels[1], levels[0]]]) {
    const [a, b] = [plain(low.label), plain(high.label)];
    if ((NO.test(a) && YES.test(b)) || negates(a, b) || OPPOSITES.some(([down, up]) => down.test(a) && up.test(b))) return high;
  }
  return undefined;
}

/**
 * The higher of two categories, for a correlation. Besides the names, bare numbers count in
 * their own order, and a column that the plan made as 1 when a condition holds and 0 when not.
 */
export function higherLevel(data: Dataset, column: Column): Level | undefined {
  const levels = levelsOf(data, column);
  if (levels.length !== 2) return undefined;
  const named = higherByName(levels);
  if (named) return named;
  const top = [...levels].sort((a, b) => Number(b.value) - Number(a.value))[0];
  const numbers = levels.every((l) => typeof l.value === "number" && plain(l.label).replace(/^code /, "") === String(l.value));
  const condition = column.sourceIndex === -1 && levels.every((l) => l.value === 0 || l.value === 1);
  return numbers || condition ? top : undefined;
}

/** "Yes" counts as higher than "No" for a, b and c. One sentence for each pair of names, without the full stop. */
export function directions(data: Dataset, columns: readonly Column[], say: (columns: Column[]) => string): string[] {
  const groups = new Map<string, Column[]>();
  for (const c of columns) {
    const levels = levelsOf(data, c);
    const high = c.kind === "ordinal" ? undefined : higherLevel(data, c);
    const low = levels.find((l) => l !== high);
    if (!high || !low) continue;
    const text = `"${high.label}" counts as higher than "${low.label}"`;
    groups.set(text, [...(groups.get(text) ?? []), c]);
  }
  return [...groups].map(([text, list]) => `${text} for ${say(list)}`);
}

export interface CodeMatch {
  /** How the categories were matched, for the table. */
  note: string;
  /** False when nothing in the names shows that a code means the same everywhere. */
  sure: boolean;
}
const sameCodes = (a: readonly Level[], b: readonly Level[]): boolean => a.length === b.length && a.every((l) => b.some((x) => String(x.value) === String(l.value)));
export const sameNames = (a: readonly Level[], b: readonly Level[]): boolean => a.length === b.length && a.every((l, i) => plain(l.label) === plain(b[i].label));
const at = (levels: readonly Level[], code: Level): Level => levels.find((l) => String(l.value) === String(code.value)) ?? code;

/**
 * Two-category columns whose lists of names differ. Null when they do not share the same two
 * codes; an error when the names show that a code means one thing here and the opposite there.
 */
export function matchByCode(data: Dataset, ids: readonly string[]): CodeMatch | null {
  const columns = ids.map((id) => columnOf(data, id));
  const lists = columns.map((c) => levelsOf(data, c));
  const codes = [...lists[0]].sort((a, b) => (String(a.value) < String(b.value) ? -1 : 1));
  if (codes.length !== 2 || lists.some((l) => !sameCodes(codes, l))) return null;
  let sure = true;
  for (let i = 0; i < lists.length; i++) for (let j = i + 1; j < lists.length; j++) {
    const [a, b] = [codes.map((c) => at(lists[i], c).label), codes.map((c) => at(lists[j], c).label)];
    const [ha, hb] = [higherByName(lists[i]), higherByName(lists[j])];
    const sided = (s: string): number => (YES.test(s.trim()) ? 1 : NO.test(s.trim()) ? -1 : 0);
    const against = (k: number): boolean => sided(a[k]) * sided(b[k]) < 0 || negates(a[k], b[k]) || negates(b[k], a[k]) || plain(a[k]) === plain(b[1 - k]) || (!!ha && !!hb && String(ha.value) !== String(hb.value));
    const k = [0, 1].find(against);
    if (k !== undefined) throw new Error(`The same code means different things: ${codes[k].value} is "${a[k]}" in "${columns[i].label}" but "${b[k]}" in "${columns[j].label}". Give both columns the same codes first.`);
    sure &&= [0, 1].some((x) => plain(a[x]) === plain(b[x]) || sided(a[x]) * sided(b[x]) > 0) || (!!ha && !!hb);
  }
  const said = codes.map((c) => {
    const names = lists.map((l) => at(l, c).label);
    return `${c.value} is ${new Set(names.map(plain)).size === 1 ? `"${names[0]}" in ${names.length === 2 ? "both" : "all"}` : names.map((n, i) => `"${n}" (${columns[i].label})`).join(names.length === 2 ? " and " : ", ")}`;
  });
  return { note: `The columns name their categories differently, so they were matched by code: ${said.join("; ")}.`, sure };
}

/** Columns matched by code, with their categories in the order of the first column. */
export function inFirstOrder(data: Dataset, ids: readonly string[]): Dataset {
  const first = levelsOf(data, columnOf(data, ids[0]));
  return { ...data, columns: data.columns.map((c) => (ids.includes(c.id) ? { ...c, levels: first.map((l) => at(levelsOf(data, c), l)) } : c)) };
}
