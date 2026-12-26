/** Turning what a resident typed in one cell into a number, a date or a pair. */
import { plain } from "./text";

// ── Missing ────────────────────────────────────────────────────────────────

const MISSING = new Set([
  "na", "n/a", "n.a", "n.a.", "n a", "#n/a", "nan", "null", "#null!", "-", "--", "---", "?", "??", "???", ".", "..", "...", "*", "**", "x", "xx", "xxx", "_", "__", "/", "//",
  "not done", "notdone", "nd", "n.d", "n.d.", "not available", "not avail", "not avaliable", "notavailable", "not applicable", "not aplicable", "not known", "unknown", "unk", "uk", "missing", "miss", "blank",
  "not recorded", "not reported", "not mentioned", "not documented", "not measured", "not tested", "not assessed", "no data", "no record", "nr", "nk", "dnk", "don't know", "dont know", "data not available", "dna", "lost", "awaited", "pending", "could not be done", "not sent", "sysmis", "system missing",
]);

/** Text that means "no value here", whatever the column. */
export function isMissingText(s: string): boolean {
  const t = plain(s).toLowerCase();
  return t === "" || MISSING.has(t) || /^\.[a-z]$/.test(t) || /^#(null!|div\/0!|value!|ref!|name\?|num!|n\/a|error!|getting_data)$/.test(t) || /^-{2,}$/.test(t);
}

/** Means "none" in a list of conditions, "no" beside yes, and probably "not done" beside numbers. */
export function isNil(s: string): boolean {
  return /^(nil+|none|nill)\.?$/i.test(plain(s));
}

// ── Units ──────────────────────────────────────────────────────────────────

const DAY = 1;
/** Length in days of each time unit. */
const TIME: Record<string, number> = { minutes: DAY / 1440, hours: DAY / 24, days: DAY, weeks: 7, months: 365.25 / 12, years: 365.25 };

const UNIT_PATTERNS: [RegExp, string][] = [
  [/^(y|yr|yrs|yr\.|yrs\.|year|years|ys)( old)?$/, "years"],
  [/^(mo|mos|mth|mths|mnth|mnths|month|months|mon)\.?$/, "months"],
  [/^(wk|wks|week|weeks|w)\.?$/, "weeks"],
  [/^(d|day|days|dy|dys)\.?$/, "days"],
  [/^(h|hr|hrs|hour|hours)\.?$/, "hours"],
  [/^(min|mins|minute|minutes)\.?$/, "minutes"],
  [/^(s|sec|secs|second|seconds)\.?$/, "seconds"],
  [/^(ms|msec)$/, "ms"],
  [/^%|^(percent|percentage|per cent)$/, "%"],
  [/^mm ?(of )?hg$/, "mmHg"],
  [/^cm ?(of )?h2o$/, "cmH2O"],
  [/^(cm|cms|centimeters?|centimetres?)\.?$/, "cm"],
  [/^(mm|millimeters?|millimetres?)$/, "mm"],
  [/^(m|mt|mts|mtr|mtrs|meters?|metres?)$/, "m"],
  [/^(ft|feet|foot)$/, "feet"],
  [/^(in|inch|inches)$/, "inches"],
  [/^(kg|kgs|kilograms?)\.?$/, "kg"],
  [/^(g|gm|gms|gram|grams)\.?$/, "g"],
  [/^(mg|mgs)$/, "mg"],
  [/^(ng|pg|mcg|ug|µg|μg)$/, "$&"],
  [/^kg ?\/ ?m\^?[2²]$/, "kg/m²"],
  [/^(ml|mls|cc|millilitres?|milliliters?)$/, "mL"],
  [/^(l|lit|litres?|liters?)$/, "L"],
  [/^(bpm|beats? ?\/ ?min(ute)?|beats per min(ute)?|\/ ?min(ute)?|per min(ute)?|breaths ?\/ ?min)$/, "/min"],
  [/^(°|º|deg(rees?)?)? ?(c|celsius|centigrade)$/, "°C"],
  [/^(°|º|deg(rees?)?)? ?(f|fahrenheit)$/, "°F"],
  [/^(iu|u|units?)$/, "units"],
  [/^(rs|inr|rupees)\.?$/, "Rs"],
  [/^(cells?|copies|lakhs?|lacs?|thousands?|x ?10\^?\d+)( ?\/ ?(cu\.? ?mm|mm\^?[3³]|[uµμ]l|ml|l))?$/, "$&"],
  [/^\/ ?(cu\.? ?mm|cumm|mm\^?[3³]|[uµμ]l|hpf|lpf)$/, "$&"],
  // amount per volume, weight, time…
  [/^(x? ?10\^?\d+|[mµμunpk]?(g|gm|iu|u|mol|eq|osm|l|cal)|cells?|copies|mm|cm|ml|units?|meq|mosm|µmol|mcg|gms?|mgs?) ?(\/|per) ?(\d+ ?)?([dmµμu]?l|kg|g|gm|m\^?[2²]|cm\^?[2²]|mm\^?[3³]|cu\.? ?mm|cumm|hr?|hour|min|day|d|s|sec|beat|dl|hpf|lpf|creatinine|1\.73 ?m[2²])( ?(\/|per) ?(min|hr?|hour|day|d|kg|1\.73 ?m\^?[2²]))*$/, "$&"],
];

/** The tidy form of a unit, or null when the text is not one we know. */
export function asUnit(text: string): string | null {
  const s = plain(text).replace(/^[([{]+|[)\]}.]+$/g, "").replace(/^in\s+/i, "").trim();
  if (!s || s.length > 24) return null;
  const lower = s.toLowerCase();
  // "M" and "F" stand for the sexes far more often than for metres and °F.
  if (/^(M|F|C|S|D|H|G|U)$/.test(s)) return null;
  // "mM" is a concentration, not a length.
  if (/^[mnpuµμ]M$/.test(s)) return s.replace(/^[uμ]/, "µ");
  for (const [re, name] of UNIT_PATTERNS) {
    if (re.test(lower)) return name === "$&" ? s.replace(/\s*\/\s*/g, "/").replace(/\bdl\b/i, "dL").replace(/\bml\b/i, "mL").replace(/μ/g, "µ") : name;
  }
  return null;
}

export function isTimeUnit(unit: string): boolean {
  return unit in TIME;
}
export function convertTime(value: number, from: string, to: string): number {
  return Number(((value * TIME[from]) / TIME[to]).toPrecision(4));
}

// ── Numbers ────────────────────────────────────────────────────────────────

const ONES: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

function wordsToNumber(text: string): number | null {
  const words = text.toLowerCase().replace(/-/g, " ").split(/\s+/).filter((w) => w !== "and");
  if (words.length === 0 || words.length > 5) return null;
  let total = 0;
  for (const w of words) {
    if (w in ONES) total += ONES[w];
    else if (w in TENS) total += TENS[w];
    else if (w === "hundred") total = (total || 1) * 100;
    else return null;
  }
  return total;
}

export type NumberNote =
  /** Plain digits kept as text. */
  | "text"
  | "unit"
  | "thousands"
  | "decimal_comma"
  | "word"
  | "below_limit"
  | "above_limit"
  | "approximate"
  | "doubtful"
  | "typing_slip"
  | "compound_time"
  | "feet_inches"
  /** "1'" or "2°": a mark that is a unit only when the heading or other cells say so. */
  | "stray_mark";

export interface ParsedNumber {
  value: number;
  unit?: string;
  note: NumberNote;
  /** The mark of a "stray_mark". */
  mark?: string;
}

/** "1,890", "1,20,000" (Indian) and "1.234,5" (European) against "1,5". */
function digits(s: string, decimalComma: boolean): { value: number; note: NumberNote } | null {
  if (/^[-+]?\d*\.?\d+$|^[-+]?\d+\.$/.test(s)) return { value: Number(s), note: "text" };
  if (/^[-+]?\d*\.?\d+e[-+]?\d+$/i.test(s)) return { value: Number(s), note: "text" };
  if (!decimalComma && /^[-+]?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(s)) return { value: Number(s.replace(/,/g, "")), note: "thousands" };
  if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(s)) return { value: Number(s.replace(/\./g, "").replace(",", ".")), note: "decimal_comma" };
  if (/^[-+]?\d*,\d+$/.test(s)) return { value: Number(s.replace(",", ".")), note: "decimal_comma" };
  if (/^\d{1,3}( \d{3})+(\.\d+)?$/.test(s)) return { value: Number(s.replace(/ /g, "")), note: "thousands" };
  return null;
}

/** True when the column clearly writes decimals with a comma ("1,5"). */
export function usesDecimalComma(values: string[]): boolean {
  let yes = 0;
  let no = 0;
  for (const v of values) {
    if (/^[-+]?\d+,(\d{1,2}|\d{4,})(?![\d,])/.test(v) || /^0,\d+/.test(v)) yes++;
    else if (/^\d{1,3}(,\d{2,3})*,\d{3}(\D|$)/.test(v) && v.split(",").length > 2) no++;
  }
  return yes > 0 && yes > no;
}

export function parseNumber(raw: string, decimalComma = false): ParsedNumber | null {
  const s = plain(raw);
  if (!/\d/.test(s)) {
    const w = wordsToNumber(s);
    return w === null ? null : { value: w, note: "word" };
  }
  const whole = digits(s, decimalComma);
  if (whole) return whole;

  const marked = /^([-+]?[\d][\d,.]*)\s*(['"°º^~\\|!_;:]+)$/.exec(s);
  const alone = marked ? digits(marked[1].replace(/[,.]+$/, ""), decimalComma) : null;
  if (marked && alone) return { value: alone.value, note: "stray_mark", mark: marked[2] };

  // 5'4", 5 ft 4 in, 5 feet
  const height = /^(\d)\s*(?:'|ft\.?|feet|foot)\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:"|''|in\.?|inch|inches)?)?$/i.exec(s);
  if (height && Number(height[2] ?? 0) < 12) {
    return { value: Number(height[1]) * 12 + Number(height[2] ?? 0), unit: "inches", note: "feet_inches" };
  }
  // 1 yr 6 months, 2 hrs 30 min
  const two = /^(\d+(?:\.\d+)?)\s*([a-z]+)\.?\s*(?:and|&|,)?\s*(\d+(?:\.\d+)?)\s*([a-z]+)\.?$/i.exec(s);
  if (two) {
    const a = asUnit(two[2].toLowerCase());
    const b = asUnit(two[4].toLowerCase());
    if (a && b && isTimeUnit(a) && isTimeUnit(b) && TIME[a] > TIME[b]) {
      return { value: Number((Number(two[1]) + (Number(two[3]) * TIME[b]) / TIME[a]).toPrecision(4)), unit: a, note: "compound_time" };
    }
  }
  const m = /^(<=|>=|=<|=>|<|>|≤|≥|~|≈|=|approx\.?|about|around|upto|up to|less than|more than|below|above|nearly)?\s*([-+]?[\d][\d,. ]*?(?:e[-+]?\d+)?)\s*([^\d\s,.].*)?$/i.exec(s);
  if (m) {
    const n = digits(m[2].replace(/[,.\s]+$/, ""), decimalComma);
    if (n) {
      const sign = (m[1] ?? "").toLowerCase();
      let rest = (m[3] ?? "").trim();
      let note: NumberNote = sign === "" || sign === "=" ? n.note : /^(<|≤|=<|less|below|up)/.test(sign) ? "below_limit" : /^(>|≥|=>|more|above)/.test(sign) ? "above_limit" : "approximate";
      if (/^\?+$|^\(\?\)$/.test(rest)) return { value: n.value, note: "doubtful" };
      if (/^\*+$|^#+$/.test(rest)) rest = "";
      if (rest === "+" ) return { value: n.value, note: "above_limit" };
      if (rest === "") return { value: n.value, note };
      const unit = asUnit(/^[a-z]$/i.test(rest) ? rest.toLowerCase() : rest);
      if (unit) {
        if (note === "text") note = "unit";
        return { value: n.value, unit, note };
      }
    }
  }
  // A letter O or l typed for a digit, or a doubled decimal point.
  if (/^[\dOolI.,\s]+$/.test(s) && /\d/.test(s)) {
    const fixed = s.replace(/[Oo]/g, "0").replace(/[lI]/g, "1").replace(/\.{2,}/g, ".").replace(/,\./g, ".").replace(/(\d)\s*\.\s*(\d)/g, "$1.$2");
    if (fixed !== s && /^\d+(\.\d+)?$/.test(fixed)) return { value: Number(fixed), note: "typing_slip" };
  }
  return null;
}

/** Text after the number, for columns whose unit is not in our list ("10 cigarettes"). */
export function trailingWord(raw: string): { value: number; word: string } | null {
  const m = /^(\d+(?:\.\d+)?)\s*([a-z][a-z /.-]{1,20})$/i.exec(plain(raw));
  return m ? { value: Number(m[1]), word: m[2].toLowerCase().trim() } : null;
}

export function isRange(raw: string): boolean {
  return /^\d+(\.\d+)?\s*(-|to|–)\s*\d+(\.\d+)?(\s*[a-z%]+\.?)?$/i.test(plain(raw));
}

// ── Blood pressure ─────────────────────────────────────────────────────────

export function parsePair(raw: string): [number, number] | null {
  const m = /^(\d{2,3})\s*[/\\]\s*(\d{2,3})\s*(mm ?(of )?hg\.?)?$/i.exec(plain(raw));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// ── Dates ──────────────────────────────────────────────────────────────────

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (w: string) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;

export type DateOrder = "dmy" | "mdy";

export interface DateParts {
  y: number;
  m: number;
  d: number;
  time?: string;
  /** Written with two plain numbers for day and month, so the order matters. */
  numeric: boolean;
}

function year(text: string): number {
  const y = Number(text);
  if (text.length > 2) return y;
  return y <= 40 ? 2000 + y : 1900 + y;
}

/** Reads a date without judging whether it exists. */
export function parseDate(raw: string, order: DateOrder): DateParts | null {
  let s = plain(raw).replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, "");
  let time: string | undefined;
  const t = /[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(am|pm)?(?:Z)?$/i.exec(s);
  if (t) {
    let h = Number(t[1]);
    if (t[4]) h = (h % 12) + (/pm/i.test(t[4]) ? 12 : 0);
    if (h < 24 && Number(t[2]) < 60) time = `${String(h).padStart(2, "0")}:${t[2]}:${t[3] ?? "00"}`;
    s = s.slice(0, t.index);
  }
  if (time === "00:00:00") time = undefined;
  let m = /^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})$/.exec(s);
  if (m) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), time, numeric: false };
  m = /^(\d{1,2})\s*[-/.\\]+\s*(\d{1,2})\s*[-/.\\]+\s*(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return order === "dmy" ? { y: year(m[3]), m: b, d: a, time, numeric: true } : { y: year(m[3]), m: a, d: b, time, numeric: true };
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*([a-z]{3,9})\.?[\s\-/.,']*(\d{2}|\d{4})$/i.exec(s);
  if (m && monthOf(m[2])) return { y: year(m[3]), m: monthOf(m[2]), d: Number(m[1]), time, numeric: false };
  m = /^([a-z]{3,9})\.?[\s\-/.]*(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]+(\d{2}|\d{4})$/i.exec(s);
  if (m && monthOf(m[1])) return { y: year(m[3]), m: monthOf(m[1]), d: Number(m[2]), time, numeric: false };
  return null;
}

export function dateExists(p: DateParts): boolean {
  if (p.y < 1890 || p.y > 2100 || p.m < 1 || p.m > 12 || p.d < 1) return false;
  return p.d <= new Date(Date.UTC(p.y, p.m, 0)).getUTCDate();
}

export function isoDate(p: DateParts): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.y}-${two(p.m)}-${two(p.d)}${p.time ? `T${p.time}` : ""}`;
}

/** Thai charts count years from 543 BC: 2568 is 2025. */
export const isBuddhistYear = (y: number): boolean => y >= 2460 && y <= 2600;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/;

/** Days since 30 Dec 1899, Excel's own count. */
export function excelSerial(iso: string): number {
  if (iso.startsWith("1900-02-29")) return 60;
  const days = Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000 + 25_569;
  // Excel believes 1900 was a leap year, so earlier days are off by one.
  return days < 61 ? days - 1 : days;
}
export function fromExcelSerial(serial: number): string {
  return new Date((Math.floor(serial) - 25_569) * 86_400_000).toISOString().slice(0, 10);
}
