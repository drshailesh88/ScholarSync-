/**
 * Safe expressions for derived columns: `weight_kg / (height_cm / 100) ^ 2`,
 * `if(age >= 60, 1, 0)`, `datediff(discharge, admission, "days")`.
 *
 * Hand-written tokenizer and recursive-descent parser. Nothing is ever handed
 * to eval or Function. The same tree is translated to R by `expressionToR`, so
 * the R script derives the column by the same rule.
 *
 * Accepts everything plan/expression.ts accepts and gives the same values; it
 * adds types (so mistakes are caught before any row is read) and the R form.
 *
 * Missing values: arithmetic and comparisons with a missing value are missing;
 * `false and missing` is false; `true or missing` is true. sum, mean, min and
 * max skip missing values and are missing only when every value is. A result
 * that is not a finite number (1/0, log(0)) is missing.
 */
import type { Column, Dataset, Row } from "../types";

export type ValueType = "number" | "string" | "boolean" | "date";
export type ExprValue = number | string | boolean | null;

export type BinaryOp =
  | "+" | "-" | "*" | "/" | "^"
  | "==" | "!=" | "<" | "<=" | ">" | ">="
  | "and" | "or";

export type FunctionName =
  | "if" | "min" | "max" | "log" | "log10" | "log2" | "exp" | "sqrt" | "abs"
  | "round" | "floor" | "ceiling" | "datediff" | "date" | "missing" | "sum" | "mean" | "coalesce";

export type DateUnit = "days" | "weeks" | "months" | "years";

export type Expr =
  | { kind: "literal"; type: ValueType; value: number | string | boolean }
  | { kind: "na"; type: ValueType }
  | { kind: "column"; type: ValueType; id: string }
  | { kind: "unary"; type: ValueType; op: "-" | "+" | "not"; arg: Expr }
  | { kind: "binary"; type: ValueType; op: BinaryOp; left: Expr; right: Expr }
  | { kind: "call"; type: ValueType; fn: FunctionName; args: Expr[]; unit?: DateUnit };

export class ExpressionError extends Error {
  constructor(message: string, readonly position?: number) {
    super(message);
    this.name = "ExpressionError";
  }
}

export const DAYS_PER: Record<DateUnit, number> = {
  days: 1,
  weeks: 7,
  months: 30.4375,
  years: 365.25,
};

// ── Tokenizer ──────────────────────────────────────────────────────────────
type Token =
  | { t: "num"; v: number; pos: number }
  | { t: "str"; v: string; pos: number }
  | { t: "id"; v: string; pos: number; quoted: boolean }
  | { t: "op"; v: string; pos: number }
  | { t: "end"; v: ""; pos: number };

const OPS = ["<=", ">=", "==", "!=", "<>", "&&", "||", "+", "-", "*", "/", "^", "<", ">", "=", "!", "(", ")", ","];
const MAX_LENGTH = 4000;
const MAX_DEPTH = 60;

function tokenize(src: string): Token[] {
  if (src.length > MAX_LENGTH) throw new ExpressionError("The expression is too long.");
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      const after = src[i + num[0].length];
      if (after && /[A-Za-z_]/.test(after)) throw new ExpressionError(`"${num[0]}${after}" is not a number or a column.`, i);
      out.push({ t: "num", v: Number(num[0]), pos: i });
      i += num[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new ExpressionError("A quote is not closed.", i);
      out.push({ t: "str", v: src.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (c === "`") {
      const end = src.indexOf("`", i + 1);
      if (end < 0) throw new ExpressionError("A backtick is not closed.", i);
      out.push({ t: "id", v: src.slice(i + 1, end), pos: i, quoted: true });
      i = end + 1;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: "id", v: id[0], pos: i, quoted: false });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExpressionError(`"${c}" is not allowed in an expression.`, i);
    const alias: Record<string, string> = { "<>": "!=", "=": "==", "&&": "and", "||": "or", "!": "not" };
    out.push({ t: "op", v: alias[op] ?? op, pos: i });
    i += op.length;
  }
  out.push({ t: "end", v: "", pos: src.length });
  return out;
}

// ── Column types ───────────────────────────────────────────────────────────
/** What a stored value of this column is, for arithmetic and for R. */
export function columnType(col: Column): ValueType {
  if (col.kind === "date") return "date";
  if (col.levels && col.levels.length > 0) {
    return col.levels.every((l) => typeof l.value === "number") ? "number" : "string";
  }
  if (col.kind === "text" || col.kind === "id") return "string";
  if (col.kind === "nominal") return "string";
  return "number";
}

// ── Parser ─────────────────────────────────────────────────────────────────
const FUNCTIONS: Record<string, FunctionName> = {
  if: "if", ifelse: "if", if_else: "if",
  min: "min", max: "max",
  log: "log", ln: "log", log10: "log10", log2: "log2", exp: "exp",
  sqrt: "sqrt", abs: "abs", round: "round", floor: "floor", ceiling: "ceiling", ceil: "ceiling",
  datediff: "datediff", date_diff: "datediff", date: "date",
  missing: "missing", is_missing: "missing", ismissing: "missing",
  sum: "sum", mean: "mean", coalesce: "coalesce", days: "datediff",
};

const WORD_OPS = new Set(["and", "or", "not"]);

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[], private readonly columns: Map<string, Column>) {}

  parse(): Expr {
    const e = this.or();
    const tok = this.peek();
    if (tok.t !== "end") throw new ExpressionError(`"${tok.v}" was not expected here.`, tok.pos);
    return e;
  }

  private peek(): Token { return this.tokens[this.i]; }
  private next(): Token { return this.tokens[this.i++]; }

  private isOp(...ops: string[]): string | null {
    const t = this.peek();
    const v = t.t === "op" ? t.v
      : t.t === "id" && !t.quoted && WORD_OPS.has(t.v.toLowerCase()) ? t.v.toLowerCase()
      : null;
    return v !== null && ops.includes(v) ? v : null;
  }

  private expect(op: string): void {
    const t = this.peek();
    if (!this.isOp(op)) throw new ExpressionError(`"${op}" is missing.`, t.pos);
    this.next();
  }

  private guard<T>(f: () => T): T {
    if (++this.depth > MAX_DEPTH) throw new ExpressionError("The expression is nested too deeply.");
    try { return f(); } finally { this.depth--; }
  }

  private or(): Expr {
    return this.guard(() => {
      let left = this.and();
      while (this.isOp("or")) { const p = this.next().pos; left = this.logic("or", left, this.and(), p); }
      return left;
    });
  }

  private and(): Expr {
    let left = this.not();
    while (this.isOp("and")) { const p = this.next().pos; left = this.logic("and", left, this.not(), p); }
    return left;
  }

  private not(): Expr {
    if (this.isOp("not")) {
      const p = this.next().pos;
      const arg = condition(this.guard(() => this.not()), "not", p);
      return { kind: "unary", type: "boolean", op: "not", arg };
    }
    return this.comparison();
  }

  private logic(op: "and" | "or", left: Expr, right: Expr, pos: number): Expr {
    return { kind: "binary", type: "boolean", op, left: condition(left, op, pos), right: condition(right, op, pos) };
  }

  private comparison(): Expr {
    const left = this.additive();
    const op = this.isOp("==", "!=", "<", "<=", ">", ">=");
    if (!op) return left;
    const pos = this.next().pos;
    const right = this.additive();
    if (this.isOp("==", "!=", "<", "<=", ">", ">="))
      throw new ExpressionError("Join two comparisons with \"and\", for example age >= 40 and age < 60.", this.peek().pos);
    return this.compare(op as BinaryOp, left, right, pos);
  }

  private compare(op: BinaryOp, l0: Expr, r0: Expr, pos: number): Expr {
    this.notNa(l0, r0, pos);
    let l = l0;
    let r = r0;
    l = this.matchLevel(l, r);
    r = this.matchLevel(r, l);
    if (l.type === "date" && r.kind === "literal" && r.type === "string") r = dateLiteral(String(r.value), pos);
    if (r.type === "date" && l.kind === "literal" && l.type === "string") l = dateLiteral(String(l.value), pos);
    if (l.type === "boolean" && r.type === "number") l = { kind: "unary", type: "number", op: "+", arg: l };
    if (r.type === "boolean" && l.type === "number") r = { kind: "unary", type: "number", op: "+", arg: r };
    if (l.type !== r.type) throw new ExpressionError(`A ${l.type} cannot be compared with a ${r.type}.`, pos);
    if ((l.type === "string" || l.type === "boolean") && op !== "==" && op !== "!=")
      throw new ExpressionError(`"${op}" needs numbers or dates.`, pos);
    return { kind: "binary", type: "boolean", op, left: l, right: r };
  }

  /** `sex == "Male"` works whether the sheet stores "Male", 1 or "M". */
  private matchLevel(lit: Expr, other: Expr): Expr {
    if (lit.kind !== "literal" || other.kind !== "column") return lit;
    const levels = this.columns.get(other.id)?.levels;
    if (!levels || levels.length === 0 || typeof lit.value === "boolean") return lit;
    const wanted = String(lit.value).trim().toLowerCase();
    const hit =
      levels.find((l) => l.value === lit.value) ??
      levels.find((l) => String(l.value).trim().toLowerCase() === wanted) ??
      levels.find((l) => l.label.trim().toLowerCase() === wanted);
    if (!hit) {
      if (lit.type === "number" && other.type === "number") return lit;
      throw new ExpressionError(`"${lit.value}" is not a category of ${other.id}. It has: ${levels.map((l) => l.label).join(", ")}.`);
    }
    return { kind: "literal", type: typeof hit.value === "number" ? "number" : "string", value: hit.value };
  }

  private additive(): Expr {
    let left = this.multiplicative();
    for (let op = this.isOp("+", "-"); op; op = this.isOp("+", "-")) {
      const pos = this.next().pos;
      const right = this.multiplicative();
      if (op === "-" && left.type === "date" && right.type === "date") {
        left = { kind: "call", type: "number", fn: "datediff", args: [left, right], unit: "days" };
      } else {
        left = this.arith(op as BinaryOp, left, right, pos);
      }
    }
    return left;
  }

  private multiplicative(): Expr {
    let left = this.unary();
    for (let op = this.isOp("*", "/"); op; op = this.isOp("*", "/")) {
      const pos = this.next().pos;
      left = this.arith(op as BinaryOp, left, this.unary(), pos);
    }
    return left;
  }

  private unary(): Expr {
    if (this.isOp("-")) {
      const pos = this.next().pos;
      const arg = this.guard(() => this.unary());
      return { kind: "unary", type: "number", op: "-", arg: num(arg, "-", pos) };
    }
    if (this.isOp("+")) { this.next(); return this.unary(); }
    return this.power();
  }

  private power(): Expr {
    const base = this.primary();
    if (!this.isOp("^")) return base;
    const pos = this.next().pos;
    return this.arith("^", base, this.guard(() => this.unary()), pos);
  }

  /** Nothing is ever equal to a missing value, so "x == NA" would quietly be missing for everyone. */
  private notNa(l: Expr, r: Expr, pos: number): void {
    if (l.kind === "na" || r.kind === "na") throw new ExpressionError("To ask whether a value is missing, write is_missing(x) or not is_missing(x).", pos);
  }

  private arith(op: BinaryOp, left: Expr, right: Expr, pos: number): Expr {
    return { kind: "binary", type: "number", op, left: num(left, op, pos), right: num(right, op, pos) };
  }

  private primary(): Expr {
    const t = this.next();
    if (t.t === "num") return { kind: "literal", type: "number", value: t.v };
    if (t.t === "str") return { kind: "literal", type: "string", value: t.v };
    if (t.t === "op" && t.v === "(") {
      const e = this.or();
      this.expect(")");
      return e;
    }
    if (t.t === "id") {
      const isCall = !t.quoted && this.isOp("(") !== null;
      if (isCall) return this.call(t.v, t.pos);
      const col = this.columns.get(t.v);
      if (col) return { kind: "column", type: columnType(col), id: col.id };
      const lower = t.v.toLowerCase();
      if (lower === "true" || lower === "false") return { kind: "literal", type: "boolean", value: lower === "true" };
      if (lower === "na" || lower === "null") return { kind: "na", type: "number" };
      throw new ExpressionError(`There is no column called "${t.v}".`, t.pos);
    }
    throw new ExpressionError(t.t === "end" ? "The expression stops too early." : `"${t.v}" was not expected here.`, t.pos);
  }

  private call(name: string, pos: number): Expr {
    const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, name.toLowerCase()) ? FUNCTIONS[name.toLowerCase()] : undefined;
    if (!fn) throw new ExpressionError(`"${name}" is not a function that can be used here.`, pos);
    this.expect("(");
    const args: Expr[] = [];
    if (!this.isOp(")")) {
      args.push(this.or());
      while (this.isOp(",")) { this.next(); args.push(this.or()); }
    }
    this.expect(")");
    const need = (lo: number, hi = lo) => {
      if (args.length < lo || args.length > hi)
        throw new ExpressionError(`${name}() needs ${lo === hi ? lo : `${lo} to ${hi}`} value${hi === 1 ? "" : "s"}.`, pos);
    };
    switch (fn) {
      case "if": {
        need(3);
        const c = condition(args[0], "if", pos);
        const [, a, b] = args;
        let yes: Expr = a.kind === "na" ? { kind: "na", type: b.type } : a;
        let no: Expr = b.kind === "na" ? { kind: "na", type: yes.type } : b;
        if (yes.type === "boolean" && no.type === "number") yes = num(yes, "if", pos);
        if (no.type === "boolean" && yes.type === "number") no = num(no, "if", pos);
        if (yes.type !== no.type) throw new ExpressionError("Both answers of if() must be the same kind.", pos);
        return { kind: "call", type: yes.type, fn, args: [c, yes, no] };
      }
      case "min": case "max": case "sum": case "mean": {
        need(1, 200);
        if ((fn === "min" || fn === "max") && args.every((a) => a.type === "date"))
          return { kind: "call", type: "date", fn, args };
        return { kind: "call", type: "number", fn, args: args.map((a) => num(a, fn, pos)) };
      }
      case "round": {
        need(1, 2);
        if (args[1] && args[1].kind !== "literal") throw new ExpressionError("round() needs a fixed number of decimals.", pos);
        return { kind: "call", type: "number", fn, args: args.map((a) => num(a, fn, pos)) };
      }
      case "coalesce": {
        need(2, 50);
        const typed = args.find((a) => a.kind !== "na")?.type ?? "number";
        const same = args.map((a): Expr => (a.kind === "na" ? { kind: "na", type: typed } : typed === "number" ? num(a, fn, pos) : a));
        if (same.some((a) => a.type !== typed)) throw new ExpressionError("The values in coalesce() must be the same kind.", pos);
        return { kind: "call", type: typed, fn, args: same };
      }
      case "missing": need(1); return { kind: "call", type: "boolean", fn, args };
      case "date": {
        need(1);
        const a = args[0];
        if (a.kind !== "literal" || a.type !== "string") throw new ExpressionError('date() needs a date in quotes, such as date("2024-01-31").', pos);
        return dateLiteral(String(a.value), pos);
      }
      case "datediff": {
        need(2, 3);
        const parts = args.slice(0, 2).map((a) => (a.kind === "literal" && a.type === "string" ? dateLiteral(String(a.value), pos) : a));
        if (parts.some((a) => a.type !== "date")) throw new ExpressionError("datediff(later, earlier, \"days\") needs two dates.", pos);
        let unit: DateUnit = "days";
        if (name.toLowerCase() === "days") {
          need(2);
          parts.reverse(); // days(from, to)
        } else if (args[2]) {
          const u = args[2].kind === "literal" ? String(args[2].value).toLowerCase().replace(/s?$/, "s") : "";
          if (u !== "days" && u !== "weeks" && u !== "months" && u !== "years")
            throw new ExpressionError('The unit of datediff() must be "days", "weeks", "months" or "years".', pos);
          unit = u;
        }
        return { kind: "call", type: "number", fn, args: parts, unit };
      }
      default:
        need(1);
        return { kind: "call", type: "number", fn, args: [num(args[0], fn, pos)] };
    }
  }
}

function dateLiteral(s: string, pos: number): Expr {
  if (dayNumber(s) === null) throw new ExpressionError(`"${s}" is not a date in the form 2024-01-31.`, pos);
  return { kind: "literal", type: "date", value: s.slice(0, 10) };
}

/** A 0/1 column can stand where a condition is needed. */
function condition(e: Expr, op: string, pos: number): Expr {
  if (e.type === "boolean") return e;
  if (e.type === "number")
    return { kind: "binary", type: "boolean", op: "!=", left: e, right: { kind: "literal", type: "number", value: 0 } };
  throw new ExpressionError(`"${op}" needs a condition, such as age >= 60.`, pos);
}

/** Conditions count as 1 or 0 in arithmetic, so scores can be added up. */
function num(e: Expr, op: string, pos: number): Expr {
  if (e.type === "number") return e;
  if (e.type === "boolean") return { kind: "unary", type: "number", op: "+", arg: e };
  const what = e.kind === "column" ? e.id : `a ${e.type}`;
  throw new ExpressionError(`"${op}" needs a number, but ${what} is ${e.type === "date" ? "a date" : "text"}.`, pos);
}

export function parseExpression(source: string, columns: Column[]): Expr {
  return new Parser(tokenize(source), new Map(columns.map((c) => [c.id, c]))).parse();
}

/** Column ids an expression reads. */
export function columnsUsed(e: Expr): string[] {
  const out = new Set<string>();
  const walk = (x: Expr): void => {
    if (x.kind === "column") out.add(x.id);
    else if (x.kind === "unary") walk(x.arg);
    else if (x.kind === "binary") { walk(x.left); walk(x.right); }
    else if (x.kind === "call") x.args.forEach(walk);
  };
  walk(e);
  return [...out];
}

// ── Evaluation ─────────────────────────────────────────────────────────────
/** Whole days since 1970-01-01, or null when not a real ISO date. */
export function dayNumber(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / 86400000);
}

const finite = (x: number): number | null => (Number.isFinite(x) ? x : null);

/** Halves go up, as a person rounding by hand would do. */
function roundTo(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.floor(x * f + 0.5) / f;
}

/** Dates evaluate to their day number. */
export function evaluate(e: Expr, row: Row): ExprValue {
  switch (e.kind) {
    case "na": return null;
    case "literal": return e.type === "date" ? dayNumber(String(e.value)) : e.value;
    case "column": {
      const v = Object.prototype.hasOwnProperty.call(row, e.id) ? row[e.id] : null;
      if (v === null || v === undefined || v === "") return null;
      if (e.type === "date") return dayNumber(String(v));
      if (e.type === "number") return typeof v === "number" ? finite(v) : finite(Number(v));
      return String(v);
    }
    case "unary": {
      const v = evaluate(e.arg, row);
      if (v === null) return null;
      return e.op === "not" ? !v : e.op === "-" ? -Number(v) : Number(v);
    }
    case "binary": return binary(e.op, evaluate(e.left, row), evaluate(e.right, row));
    case "call": return call(e, row);
  }
}

function binary(op: BinaryOp, l: ExprValue, r: ExprValue): ExprValue {
  if (op === "and") {
    if (l === false || r === false) return false;
    return l === null || r === null ? null : true;
  }
  if (op === "or") {
    if (l === true || r === true) return true;
    return l === null || r === null ? null : false;
  }
  if (l === null || r === null) return null;
  switch (op) {
    case "==": return l === r;
    case "!=": return l !== r;
    case "<": return l < r;
    case "<=": return l <= r;
    case ">": return l > r;
    case ">=": return l >= r;
    default: break;
  }
  const a = Number(l);
  const b = Number(r);
  switch (op) {
    case "+": return finite(a + b);
    case "-": return finite(a - b);
    case "*": return finite(a * b);
    case "/": return finite(a / b);
    default: return finite(a ** b);
  }
}

function call(e: Extract<Expr, { kind: "call" }>, row: Row): ExprValue {
  if (e.fn === "if") {
    const c = evaluate(e.args[0], row);
    return c === null ? null : evaluate(e.args[c ? 1 : 2], row);
  }
  if (e.fn === "missing") return evaluate(e.args[0], row) === null;
  const vals = e.args.map((a) => evaluate(a, row));
  if (e.fn === "coalesce") return vals.find((v) => v !== null) ?? null;
  const skips = e.fn === "min" || e.fn === "max" || e.fn === "sum" || e.fn === "mean";
  const present = vals.filter((v) => v !== null);
  if (skips ? present.length === 0 : present.length < vals.length) return null;
  const x = present.map(Number);
  switch (e.fn) {
    case "min": return Math.min(...x);
    case "max": return Math.max(...x);
    case "sum": return finite(x.reduce((a, b) => a + b, 0));
    case "mean": return finite(x.reduce((a, b) => a + b, 0) / x.length);
    case "log": return finite(Math.log(x[0]));
    case "log10": return finite(Math.log10(x[0]));
    case "log2": return finite(Math.log2(x[0]));
    case "exp": return finite(Math.exp(x[0]));
    case "sqrt": return finite(Math.sqrt(x[0]));
    case "abs": return Math.abs(x[0]);
    case "round": return finite(roundTo(x[0], x[1] ?? 0));
    case "floor": return Math.floor(x[0]);
    case "ceiling": return Math.ceil(x[0]);
    case "datediff": return (x[0] - x[1]) / DAYS_PER[e.unit ?? "days"];
    default: return null;
  }
}

// ── R translation ──────────────────────────────────────────────────────────
/** Small R helpers the translated expressions call. */
export const R_EXPRESSION_HELPERS = `# Small helpers for the new (derived) columns
finite_only   <- function(x) ifelse(is.finite(x), x, NA)
safe_divide   <- function(a, b) finite_only(a / b)
row_mean      <- function(...) { m <- cbind(...); ifelse(rowSums(!is.na(m)) == 0, NA, rowMeans(m, na.rm = TRUE)) }
row_sum       <- function(...) { m <- cbind(...); ifelse(rowSums(!is.na(m)) == 0, NA, rowSums(m, na.rm = TRUE)) }
first_present <- function(...) Reduce(function(a, b) ifelse(is.na(a), b, a), list(...))
round_half_up <- function(x, digits = 0) floor(x * 10^digits + 0.5) / 10^digits
`;

export function rString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}

/** The same rule as an R expression over raw columns of a data frame `d`. */
export function expressionToR(e: Expr): string {
  switch (e.kind) {
    case "na": return e.type === "string" ? "NA_character_" : "NA_real_";
    case "literal":
      if (e.type === "boolean") return e.value ? "TRUE" : "FALSE";
      if (e.type === "date") return `as.Date(${rString(String(e.value))})`;
      return typeof e.value === "number" ? String(e.value) : rString(String(e.value));
    case "column": return e.type === "date" ? `as.Date(${e.id})` : e.id;
    case "unary":
      if (e.op === "+") return `as.numeric(${expressionToR(e.arg)})`;
      return `${e.op === "not" ? "!" : "-"}(${expressionToR(e.arg)})`;
    case "binary": {
      const l = expressionToR(e.left);
      const r = expressionToR(e.right);
      if (e.op === "/") return `safe_divide(${l}, ${r})`;
      if (e.op === "^") return `finite_only((${l})^(${r}))`;
      const op = e.op === "and" ? "&" : e.op === "or" ? "|" : e.op;
      return `(${l} ${op} ${r})`;
    }
    case "call": {
      const a = e.args.map(expressionToR);
      switch (e.fn) {
        case "if": return `ifelse(${a.join(", ")})`;
        case "missing": return `is.na(${a[0]})`;
        case "min": return `pmin(${a.join(", ")}, na.rm = TRUE)`;
        case "max": return `pmax(${a.join(", ")}, na.rm = TRUE)`;
        case "sum": return `row_sum(${a.join(", ")})`;
        case "mean": return `row_mean(${a.join(", ")})`;
        case "coalesce": return `first_present(${a.join(", ")})`;
        case "log": case "log10": case "log2": case "sqrt": case "exp":
          return `finite_only(suppressWarnings(${e.fn}(${a[0]})))`;
        case "datediff": {
          const unit = e.unit ?? "days";
          const days = `as.numeric(${a[0]} - ${a[1]})`;
          return unit === "days" ? days : `(${days} / ${DAYS_PER[unit]})`;
        }
        case "date": return a[0];
        case "round": return `round_half_up(${a.join(", ")})`;
        default: return `${e.fn}(${a.join(", ")})`;
      }
    }
  }
}

/** Does this expression parse against the dataset? Null when it does. */
export function expressionProblem(source: string, dataset: Dataset): string | null {
  try {
    parseExpression(source, dataset.columns);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "The expression could not be read.";
  }
}
