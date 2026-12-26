/** Reading keys such as "1=Male 2=Female", wherever the resident wrote them. */
import type { Cell } from "../types";
import { cellText, plain, squash } from "./text";

/** Code → meaning. Codes are kept as text: "1", "M". */
export type Key = Map<string, string>;

const tidyLabel = (s: string) =>
  s
    .replace(/^(?!-\s?ve\b)[\s,;:.|/(\[-]+|(?:[\s,;:|/(\[&]|\s-)+$/g, "")
    .replace(/^([^()]*)\)$/, "$1")
    // A key at the end of a paragraph runs on into the next sentence.
    .replace(/\.\s+[A-Z][a-z]*(?:\s+\S+){3,}$/, "")
    .replace(/\s+(and|or)$/i, "")
    .trim();

/** Codes must rise, or a year range or a dose would pass for a key. */
function rising(codes: number[]): boolean {
  return codes.every((c, i) => i === 0 || c > codes[i - 1]) || codes.every((c, i) => i === 0 || c === codes[i - 1] - 1);
}

export function parseKey(raw: string): Key | null {
  const s = plain(raw);
  if (s.length > 1500 || !/\d|=/.test(s)) return null;
  // 1(Y)0(N)
  const answers = [...s.matchAll(/(?<!\d)(\d)\s*\((y|n|yes|no|\+|-)\)/gi)];
  if (answers.length === 2 && answers[0][1] !== answers[1][1] && answers[0][2] !== answers[1][2]) {
    return new Map(answers.map((m) => [m[1], /^(y|\+)/i.test(m[2]) ? "Yes" : "No"]));
  }
  const sets: [RegExp, number][] = [
    // 1=Male 2=Female, 1 = Male; 2 = Female
    [/(?:^|[\s,;:/()[\]|.&]|(?<=[a-z]))(-?\d{1,4}(?:\.\d)?)\s*(?:=>(?!\s*\d)|=|→)\s*(?=\S)/gi, 1],
    // 0: no, 1: yes and 1-Male, 2-Female and 1.Male 2.Female and 1) Male
    [/(?:^|[\s,;/()[\]|&])(-?\d{1,2})\s*:\s*(?=\S)/g, 2],
    // 1; RCA, 2; LAD
    [/(?:^|[\s,;/()[\]|&])(\d{1,2})\s*[;:]\s*(?=[A-Za-z])/g, 2],
    [/(?:^|[\s,;/()[\]|&])(\d{1,2})\s*-+\s*(?=[^\d\s])/g, 2],
    [/(?:^|[\s,;/[\]|&])\(?(\d{1,2})\s*[.)]\s*(?=[^\d\s])/g, 2],
  ];
  for (const [re, least] of sets) {
    const found = [...s.matchAll(re)];
    if (found.length < least) continue;
    if (least > 1 && !rising(found.map((m) => Number(m[1])))) continue;
    const key: Key = new Map();
    found.forEach((m, i) => {
      const label = tidyLabel(s.slice(m.index + m[0].length, found[i + 1]?.index ?? s.length));
      if (label && label.length <= 80 && !key.has(m[1])) key.set(String(Number(m[1])), label);
    });
    if (key.size >= least && new Set(key.values()).size === key.size) return key;
  }
  // yes=1, no=0
  const reverse = [...s.matchAll(/([A-Za-z][A-Za-z0-9 +/'<>-]*?)\s*=\s*(-?\d{1,3})(?![\d.]*\s*[a-z%])/g)];
  if (reverse.length >= 1) {
    const key: Key = new Map();
    for (const m of reverse) key.set(String(Number(m[2])), tidyLabel(m[1]));
    if ([...key.values()].every((v) => v !== "" && !/^(n|p|r|x)$/i.test(v)) && key.size === reverse.length) return key;
  }
  // M=Male F=Female
  const letters = [...s.matchAll(/(?:^|[\s,;/()|])([A-Za-z][A-Za-z0-9+]{0,7})\s*=\s*([^=;,|]+?)(?=$|[;,|]|\s+[A-Za-z][A-Za-z0-9+]{0,7}\s*=)/g)];
  if (letters.length >= 1) {
    const key: Key = new Map();
    for (const m of letters) if (!/^[\d.]+$/.test(m[2])) key.set(m[1], tidyLabel(m[2]));
    // Every "=" must be accounted for, and codes are abbreviations: in "Improved = better;
    // Not improved = not improved" the word before "=" is only part of the code.
    const explained = key.size === letters.length && letters.length === (s.match(/=/g) ?? []).length;
    const short = [...key.keys()].every((k) => k.length <= 4 || k === k.toUpperCase());
    if (explained && short && ![...key.keys()].some((k) => /^(n|p|r|x|ci|or|hr|rr)$/i.test(k))) return key;
  }
  return null;
}

/** One line of a key written downwards: "Female:1", "BSC = 1", "2 - Male". */
export function parseEntry(raw: string): { code: string; label: string } | null {
  const s = plain(raw);
  if (s.length > 80) return null;
  const after = /^(\S.*?)\s*[:=→]+>?\s*(-?\d{1,2})$/.exec(s);
  if (after && /[\p{L}<>≤≥]|\d\s*-\s*\d/u.test(after[1]) && !/[:=]/.test(after[1])) return { code: String(Number(after[2])), label: tidyLabel(after[1]) };
  const before = /^(-?\d{1,2})\s*[:=→.)-]+>?\s*(\D.*)$/.exec(s);
  if (before && !/[=]/.test(before[2]) && tidyLabel(before[2])) return { code: String(Number(before[1])), label: tidyLabel(before[2]) };
  return null;
}

/** The key made by lines under one heading; null unless every line is part of it. */
export function keyOfLines(lines: string[]): Key | null {
  if (lines.length < 2) return null;
  const key: Key = new Map();
  for (const l of lines) {
    const e = parseEntry(l);
    if (!e || key.has(e.code)) return null;
    key.set(e.code, e.label);
  }
  return new Set([...key.values()].map((v) => v.toLowerCase())).size === key.size ? key : null;
}

/**
 * A little key typed beside the patients, "1 | Drug A" over "2 | Drug B" in two columns
 * with no heading. Used when just one column (`of`) has those codes.
 */
export function sideKey(columns: { unnamed: boolean; keyed: boolean }[], rows: Cell[][]): { at: number[]; of: number; key: Key } | null {
  const isCode = (v: Cell) => /^\d{1,2}$/.test(cellText(v));
  const isWord = (v: Cell) => /\p{L}/u.test(cellText(v));
  for (let i = 0; i + 1 < columns.length; i++) {
    if (!columns[i].unnamed || !columns[i + 1].unnamed) continue;
    const pairs = rows.map((r) => [r[i], r[i + 1]]).filter(([a, b]) => cellText(a) !== "" || cellText(b) !== "");
    if (pairs.length < 2 || pairs.length > 15 || pairs.length > rows.length * 0.2) continue;
    const back = pairs.every(([a, b]) => isWord(a) && isCode(b));
    if (!back && !pairs.every(([a, b]) => isCode(a) && isWord(b))) continue;
    const key: Key = new Map(pairs.map(([a, b]) => (back ? [cellText(b), cellText(a)] : [cellText(a), cellText(b)])));
    if (key.size !== pairs.length) continue;
    const fits = columns.flatMap((c, k) => {
      if (k === i || k === i + 1 || c.keyed) return [];
      const seen = new Set(rows.map((r) => cellText(r[k])).filter((t) => t !== ""));
      return seen.size === key.size && [...seen].every((s) => key.has(s)) ? [k] : [];
    });
    if (fits.length === 1) return { at: [i, i + 1], of: fits[0], key };
  }
  return null;
}

/** "Hb (1=low, 2=high)" → "Hb" and the key. The heading keeps any other words. */
export function splitHeadingKey(raw: string): { label: string; key: Key | null } {
  const out = splitHeading(raw);
  // "Smoker No = 0, Yes = 1": the heading is not part of the first answer.
  for (const [code, l] of out.key ?? []) {
    if (l.toLowerCase().startsWith(`${out.label.toLowerCase()} `)) out.key?.set(code, tidyLabel(l.slice(out.label.length)));
  }
  return out;
}

function splitHeading(raw: string): { label: string; key: Key | null } {
  const s = plain(raw);
  const paren = /[([{]([^()[\]{}]*(?:\([^()]*\)[^()[\]{}]*)*)[)\]}]?/g;
  for (const m of s.matchAll(paren)) {
    const key = parseKey(m[1]);
    if (key && (key.size > 1 || /=/.test(m[1]))) {
      const label = plain(s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).replace(/[\s:,-]+$/, "");
      if (label) return { label, key };
    }
  }
  const key = parseKey(s);
  if (key && key.size > 1) {
    const at = s.search(/\(?\s*-?\b\d{1,3}\s*[=:;.)-]|\d\s*\((?:[yYnN]|[yY]es|[nN]o|\+|-)\)|[A-Za-z]+\s*=\s*\d|(?<=\s)[A-Za-z][A-Za-z0-9+]{0,3}\s*=/);
    const label = at > 0 ? s.slice(0, at).replace(/[\s:,(-]+$/, "").trim() : "";
    if (label) return { label, key };
    // "Death=2/Alive=1": the key is all there is, so its words name the column.
    if (/^[A-Za-z]/.test(s) && s.length <= 40) return { label: [...key.values()].join("/"), key };
  }
  // Death0alive1dead
  const run = /^(.*?[A-Za-z)])\s*(\d)([A-Za-z]{2,12})(\d)([A-Za-z]{2,12})$/.exec(s);
  if (run && Number(run[4]) === Number(run[2]) + 1) {
    return { label: run[1], key: new Map([[run[2], run[3]], [run[4], run[5]]]) };
  }
  // sex M0F1
  const flip = /^(.*?[A-Za-z)])\s+([A-Za-z]{1,12})(\d)([A-Za-z]{1,12})(\d)$/.exec(s);
  if (flip && Number(flip[5]) === Number(flip[3]) + 1 && flip[2].toLowerCase() !== flip[4].toLowerCase()) {
    return { label: flip[1], key: new Map([[flip[3], flip[2]], [flip[5], flip[4]]]) };
  }
  return { label: s, key: null };
}

/** Headings of a codebook's own columns; never the name of a chart column. */
const KEY_WORD = /^(values?|codes?|labels?|value labels?|descriptions?|meanings?|keys?|coding|definitions?)\s*:?$/i;

export interface NamedKey {
  /** Heading as written in the key. */
  name: string;
  key: Key;
  description?: string;
}

/**
 * Keys written as rows: on a "codes" sheet, below the data or beside it.
 * `isHeading` says whether a text names a column of the chart.
 */
export function collectKeys(rows: Cell[][], isHeading: (text: string) => boolean): NamedKey[] {
  const out: NamedKey[] = [];
  let current: NamedKey | null = null;
  /** The last row was "Present | 1", so the next such row belongs to the same key. */
  let listing = false;
  const open = (name: string, description?: string): NamedKey => {
    // A codebook may give each code its own row and repeat the name.
    if (current && current.name === name) return current;
    current = { name, key: new Map(), description };
    out.push(current);
    return current;
  };
  for (const row of rows) {
    const cells = row.map((v) => ({ v, t: cellText(v) })).filter((c) => c.t !== "");
    if (cells.length === 0) {
      listing = false;
      continue;
    }
    const pair = cells.length === 2 && typeof cells[0].v === "string" && !parseKey(cells[0].t) && /^-?\d{1,3}$/.test(cells[1].t);
    if (pair && listing && current) {
      const target: NamedKey = current;
      if (!target.key.has(cells[1].t)) target.key.set(cells[1].t, cells[0].t);
      continue;
    }
    listing = false;
    // "Observer #1 & #2: | Value:" opens a key, whether or not a column has just that name.
    if (cells.length === 2 && typeof cells[0].v === "string" && KEY_WORD.test(cells[1].t) && !KEY_WORD.test(cells[0].t)) {
      open(cells[0].t.replace(/[\s:]+$/, ""));
      listing = true;
      continue;
    }
    // The "Variable View" of SPSS, copied into Excel: name, type, 8, 2, label, "{1.00, Male}...", None, 8, Right, Nominal.
    if (cells.some((c) => /^(left|right|cent(er|re))$/i.test(c.t)) && cells.some((c) => /^(nominal|ordinal|scale)$/i.test(c.t))) {
      if (!isHeading(cells[0].t)) continue;
      const label = cells.slice(1).find((c, i) => i > 0 && typeof c.v === "string" && !/^(none|-?\d+(\.\d+)?|\{.*)$/i.test(c.t));
      const k = open(cells[0].t, label && !/^(left|right|cent(er|re))$/i.test(label.t) ? label.t : undefined);
      for (const c of cells) for (const m of c.t.matchAll(/\{\s*(-?\d+(?:\.\d+)?)\s*,\s*([^{}]+?)\s*\}/g)) k.key.set(String(Number(m[1])), tidyLabel(m[2]));
      current = null;
      continue;
    }
    let rest = cells;
    // Which column is this row about?
    const at = cells.findIndex((c) => typeof c.v !== "number" && isHeading(c.t));
    if (at >= 0 && at <= 2) {
      rest = cells.slice(at + 1);
      // sexe | 1 homme | 2 femme
      const spaced = rest.map((c) => /^(\d{1,2}) +(\p{L}.*)$/u.exec(c.t));
      if (spaced.length >= 2 && spaced.every((m, i) => m !== null && (i === 0 || Number(m[1]) === Number(spaced[i - 1]?.[1]) + 1))) {
        const k = open(cells[at].t);
        for (const m of spaced) if (m && !k.key.has(m[1])) k.key.set(m[1], tidyLabel(m[2]));
        continue;
      }
      const words = rest.find((c) => typeof c.v === "string" && !parseKey(c.t) && !KEY_WORD.test(c.t));
      open(cells[at].t, words?.t);
    } else {
      const first = cells[0].t;
      const named = /^([^=:]{2,60}?)\s*[:(-]\s*(.*=.*|.*\d\s*[-:.)].*)$/.exec(first);
      if (named && isHeading(named[1])) {
        const k = open(named[1]);
        const key = parseKey(named[2]);
        if (key) for (const [c, l] of key) k.key.set(c, l);
        rest = cells.slice(1);
      } else {
        const split = splitHeadingKey(first);
        if (split.key && split.label && isHeading(split.label)) {
          const k = open(split.label);
          for (const [c, l] of split.key) k.key.set(c, l);
          rest = cells.slice(1);
        } else if (cells.length === 1 && !parseKey(first) && typeof cells[0].v === "string") {
          current = null;
          continue;
        } else if (cells.length > 1 && typeof cells[0].v === "string" && !parseKey(first) && squash(first).length > 2 && cells.some((c) => parseKey(c.t))) {
          open(first);
          rest = cells.slice(1);
        }
      }
    }
    if (!current) continue;
    const target: NamedKey = current;
    // With a full key in the row, lone numbers beside it are lengths or positions.
    const written = rest.some((c) => parseKey(c.t));
    for (let i = 0; i < rest.length; i++) {
      const { v, t } = rest[i];
      const key = parseKey(t);
      if (key) {
        for (const [c, l] of key) if (!target.key.has(c)) target.key.set(c, l);
        continue;
      }
      if (written) continue;
      // Code in one cell, meaning in the next (or the other way round).
      const next = rest[i + 1];
      if (next && /^-?\d{1,3}$/.test(t) && /[^\d.,;\s-]|\d\s*-\s*\d/.test(next.t) && !parseKey(next.t)) {
        const label = next.t.replace(/^[=:-]\s*/, "") || rest[i + 2]?.t;
        if (label && !target.key.has(t)) target.key.set(t, label);
        i++;
      } else if (next && typeof v === "string" && /^-?\d{1,3}$/.test(next.t) && rest.length === 2) {
        listing = rest === cells;
        if (!target.key.has(next.t)) target.key.set(next.t, t);
        i++;
      }
    }
  }
  // "Codes" that nearly all mean the same thing are neighbouring data, not a key.
  for (const k of out) if (k.key.size > 1 && new Set([...k.key.values()].map((v) => v.toLowerCase())).size <= k.key.size / 2) k.key.clear();
  return out.filter((k) => k.key.size > 0 || k.description);
}
