/**
 * Turns pasted tables into headings only, before anything leaves the browser:
 * table titles, column headings, row labels and the tests named in footnotes.
 *
 * It keeps what it knows and drops the rest, because a list of what to remove is
 * never complete. A word stays if it is an ordinary table word or occurs in the
 * resident's own study (`known`), so a name does not pass by being unusual. A
 * number stays only as part of a cut-off, a time point, a stage or a dose. Body
 * cells are never copied: at most the name of a test is read from them.
 */
import { TABLE_WORDS } from "./tableWords";

export interface PlannedTable {
  title: string;
  columns: string[];
  rows: string[];
  notes: string[];
}

export interface TableHeadings {
  tables: PlannedTable[];
  /** What may be sent; reading it again gives the same text. */
  text: string;
  /** Words that were removed, for the resident to see on their own screen. Never send these. */
  leftOut: string[];
}

export const TABLE_LIMITS = { input: 400_000, tables: 40, rows: 120, columns: 24, words: 25, text: 30_000 } as const;

export function tableHeadings(raw: string, known = ""): TableHeadings {
  const cleaner = new Cleaner(known);
  const tables = blocksOf(normal(raw.slice(0, TABLE_LIMITS.input)))
    .slice(0, TABLE_LIMITS.tables)
    .map((block) => tableFrom(block, cleaner))
    .filter((t) => t.title !== "" || t.columns.length > 0 || t.rows.length > 0);
  while (tables.length > 1 && toText(tables).length > TABLE_LIMITS.text) tables.pop();
  return { tables, text: toText(tables), leftOut: [...cleaner.leftOut].slice(0, 300) };
}

const COLUMNS = "Columns: ";
const NOTE = "Note: ";
const ROW = "- ";
const NO_TITLE = "Table without a title";

function toText(tables: readonly PlannedTable[]): string {
  return tables
    .map((t) => [t.title || NO_TITLE, t.columns.length ? COLUMNS + t.columns.join(" | ") : "", ...t.rows.map((r) => ROW + r), ...t.notes.map((n) => NOTE + n)].filter(Boolean).join("\n"))
    .join("\n\n");
}

function normal(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/\.{3,}/g, "…")
    .replace(/<\/?(sup|sub|b|i|em|strong|br|p|span)\b[^>\n]{0,80}>/gi, " ")
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad\ue000-\uf8ff]|[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/[‐‑‒–—−]/g, "-")
    // Digits of other scripts and fractions are numbers too.
    .replace(/(?!\d)\p{N}+/gu, " ")
    .replace(/<\/?[\p{L}_][^<>\n]{0,80}>/gu, " ")
    .replace(/(\d)[·•](\d)/g, "$1.$2")
    .replace(/[⩽≦]/g, "≤")
    .replace(/[⩾≧]/g, "≥")
    .replace(/<\s*=|=\s*</g, "≤")
    .replace(/>\s*=|=\s*>/g, "≥");
}

// ── Lines into tables ──────────────────────────────────────────────────────

interface Block {
  title: string;
  /** Lines cut into cells by tabs, bars, commas or wide gaps. */
  grid: string[][];
  /** Lines without any such mark, where a label and its results run together. */
  loose: string[];
  /** Lines that this module wrote itself. */
  own: { columns: string[]; rows: string[] };
  notes: string[];
}

const TITLE = /^(?:(?:supplementary|supplemental|appendix|online|additional|master|dummy)\s+)*(?:table|tab\.|figure|fig\.?|chart|graph|annexure|proforma)\s*(?:no\.?\s*)?[-:]?\s*(?:[a-z]?\d{1,2}(?:[.-]\d{1,2})?[a-z]?|[ivxl]{1,6})\b[\s.:)-]*/i;

export const isTableTitle = (line: string): boolean => TITLE.test(line.trim());

function blocksOf(raw: string): Block[] {
  const lines = raw.split("\n");
  const commas = isCommaSeparated(lines);
  const blocks: Block[] = [];
  let now: Block | undefined;
  let gridEnded = false;
  const open = (title: string): Block => {
    now = { title, grid: [], loose: [], own: { columns: [], rows: [] }, notes: [] };
    blocks.push(now);
    gridEnded = false;
    return now;
  };
  for (const [at, line] of lines.entries()) {
    // Marks of markdown, and of the copy that some tools make.
    const bare = line.replace(/^\s*(?:#{1,6}\s+|\*\*|TABLE (?=Table )|FIGURE (?=Fig))/, "").replace(/\*\*\s*$/, "");
    const text = bare.trim();
    if (text === "") {
      gridEnded = (now?.grid.length ?? 0) > 0;
      continue;
    }
    if (/^[\s|:+=_-]+$/.test(text)) continue;
    const cells = cellsOf(bare, commas);
    const filled = cells.filter((c) => c !== "");
    if (filled.length === 1 && TITLE.test(filled[0])) {
      open(filled[0]);
      continue;
    }
    if (text === NO_TITLE) {
      open("");
      continue;
    }
    const block: Block = now ?? open("");
    if (text.startsWith(COLUMNS)) block.own.columns.push(...text.slice(COLUMNS.length).split("|"));
    else if (text.startsWith(NOTE)) block.notes.push(text.slice(NOTE.length));
    else if (/^- \S/.test(text) && !text.includes("\t")) block.own.rows.push(text.slice(ROW.length));
    else if (cells.length > 1) {
      if (block.loose.length > 0 && block.grid.length === 0 && block.title !== "" && block.loose.length === 1) {
        // One plain line between "Table 3" and the table is the rest of the title.
        block.title = `${block.title} ${block.loose.pop() ?? ""}`;
      }
      block.grid.push(cells);
      gridEnded = false;
    } else if (block.grid.length > 0) {
      const next = lines[at + 1] ?? "";
      const heading = !gridEnded && words(text) <= 8 && cellsOf(next, commas).length > 1 && !NOTE_MARK.test(text);
      if (heading) block.grid.push([text]);
      else block.notes.push(text.replace(/^foot:\s*/i, ""));
    } else if (NOTE_MARK.test(text)) block.notes.push(text);
    else block.loose.push(text);
  }
  return blocks;
}

const NOTE_MARK = /^(?:foot|notes?|legend|abbreviations?|key|source|data are|values are|[*†‡§¶#])\b|^(?:foot|note)s?:|^[*†‡§¶#]/i;

function cellsOf(line: string, commas: boolean): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if (line.includes("|") && !line.startsWith(COLUMNS) && !/^- \S/.test(line)) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  }
  if (commas) return commaCells(line);
  if (/\S {2,}\S/.test(line)) return line.trimEnd().split(/ {2,}/).map((c) => c.trim());
  return [line.trim()];
}

function isCommaSeparated(lines: readonly string[]): boolean {
  const filled = lines.filter((l) => l.trim() !== "" && !TITLE.test(l.trim()));
  if (filled.length < 2 || filled.some((l) => l.includes("\t") || l.includes("|"))) return false;
  const counts = filled.map((l) => commaCells(l).length);
  const most = Math.max(...counts);
  return most >= 3 && counts.filter((c) => c === most).length >= filled.length * 0.7;
}

function commaCells(line: string): string[] {
  return (line.match(/(?:"(?:[^"]|"")*"|[^,])*(?:,|$)/g) ?? []).slice(0, -1).map((c) => c.replace(/,$/, "").trim().replace(/^"|"$/g, "").trim());
}

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

// ── One table ──────────────────────────────────────────────────────────────

/** Headings that say each row below is one person. */
const LISTING = /\b(?:name|names|patient'?s? ?(?:id|no|number|code|initials)|initials|uhid|mrd|cr ?no|i\.?p\.? ?no|o\.?p\.?d?\.? ?no|reg(?:istration|n)?\.? ?no|hospital ?(?:no|number|id)|case ?(?:no|number|id)|aadhaa?r|phone|mobile|contact|address|(?:study|subject|participant|record) ?(?:id|no|number))\b/i;
const PERSON_ROW = /^(?!p(?:16|21|27|53|63)\b)(?:case|patient|pt|subject|participant|p|s|id)\s*[-#:.]?\s*\d+\b/i;
const SERIAL = /^(?:s(?:r|l|i)?\.? ?(?:no|n)?\.?|serial(?: no\.?| number)?|no\.?|#)$/i;

function tableFrom(block: Block, cleaner: Cleaner): PlannedTable {
  const { columns, rows, tests } = fromGrid(block.grid, cleaner);
  const loose = fromLoose(block.loose, cleaner);
  const unique = [...new Set([...tests, ...block.notes.flatMap((n) => cleaner.note(n))])];
  return {
    title: cleaner.title(block.title),
    columns: [...block.own.columns.map((c) => c.split(": ").map((part) => cleaner.label(part, { header: true })).filter(Boolean).join(": ")), ...columns].filter(Boolean).slice(0, TABLE_LIMITS.columns),
    rows: [...block.own.rows.map((r) => joined(r.split("|").map((c) => cleaner.label(c)))), ...rows, ...loose].filter(Boolean).slice(0, TABLE_LIMITS.rows),
    notes: unique.slice(0, 20),
  };
}

const joined = (cells: string[]): string => cells.filter(Boolean).join(" | ");

function fromGrid(given: string[][], cleaner: Cleaner): { columns: string[]; rows: string[]; tests: string[] } {
  const none = { columns: [], rows: [], tests: [] };
  if (given.length === 0) return none;
  let grid = given;
  let headers = headerRows(grid);
  // A chart without headings: its first row is already a person.
  if (cleaner.label(grid[0][0] ?? "") === "" && (grid[0][0] ?? "") !== "" && grid[0].slice(1).some((c) => /^\d[\d.\s/a-z]*$/i.test(c))) headers = 0;
  // "S. No." in front of the labels, or numbers alone.
  const firsts = grid.slice(headers).map((r) => r[0] ?? "").filter(Boolean);
  const numbered = firsts.length > 1 && firsts.filter((c) => /^\d{1,3}[.)]?$/.test(c)).length >= firsts.length * 0.8;
  const serial = SERIAL.test(grid[0][0] ?? "") || (numbered && firsts.every((c, i) => Number.parseInt(c, 10) === i + 1) && firsts.length > 2);
  const listing = grid.slice(0, headers).some((r) => r.slice(0, 4).some((c) => LISTING.test(c)));
  if (serial) {
    grid = grid.map((r) => r.slice(1));
    headers = Math.max(headers, 1);
  }
  const body = grid.slice(headers);
  const columns = columnNames(grid.slice(0, headers), cleaner);
  // The names of tests may stand in a column of their own, or beside a P value.
  const tests = [...new Set(grid.flatMap((r) => r.slice(1)).flatMap(testsIn))];
  const people = body.filter((r) => PERSON_ROW.test(r[0] ?? "")).length;
  if (listing || (body.length > 1 && people * 2 > body.length)) return { columns, rows: [], tests };
  const second = hasSecondLabel(body);
  const rows: string[] = [];
  let blank = 0;
  let labelled = 0;
  for (const row of body) {
    const cells = second ? row.slice(0, 2) : row.slice(0, 1);
    if (cells.every((c) => c === "")) continue;
    labelled += 1;
    const text = joined(cells.map((c) => cleaner.label(c)));
    if (text === "") blank += 1;
    else rows.push(text);
  }
  // Most labels unknown: this is a list of people or places, not of variables.
  if (labelled > 1 && blank * 2 > labelled) return { columns, rows: [], tests };
  return { columns, rows, tests };
}

/** The first row, and the rows that belong to it: above the first label, or without one. */
function headerRows(grid: readonly string[][]): number {
  let n = 1;
  const labelled = (r: readonly string[]): boolean => (r[0] ?? "") !== "";
  const results = (r: readonly string[]): boolean => r.slice(1).some((c) => /\d/.test(c) && !/^\D*\d{1,2}\s*(?:months?|weeks?|days?|hours?|hrs?|years?)?$/i.test(c) && !/\(?n\s*[=:]|95\s*%/i.test(c));
  while (n < Math.min(grid.length, 4)) {
    const row = grid[n];
    if (row.length < 2 || results(row)) break;
    if (labelled(row) && grid.slice(0, n).some(labelled)) break;
    if (!row.slice(1).some((c) => /\p{L}/u.test(c))) break;
    n += 1;
  }
  return n;
}

/** One name per column; the upper heading comes first where headings are stacked. */
function columnNames(rows: readonly string[][], cleaner: Cleaner): string[] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const above = rows.map(() => "");
  const names = Array.from({ length: width }, (_, i) =>
    rows.map((row, depth) => {
      const cell = cleaner.label(row[i] ?? "", { header: true });
      // A merged heading is written once and holds until the next one.
      if (cell !== "") above[depth] = cell;
      return cell || (depth < rows.length - 1 && (rows[rows.length - 1][i] ?? "") !== "" && i > 0 ? above[depth] : "");
    }).filter((c, j, all) => c !== "" && all.indexOf(c) === j).join(": "),
  );
  return names;
}

/** Categories in a column of their own, beside the variable. */
function hasSecondLabel(body: readonly string[][]): boolean {
  if (!body.some((r) => r.length > 2)) return false;
  const cells = body.map((r) => (r[1] ?? "")).filter((c) => c !== "" && !/^[_\s.-]+$/.test(c));
  if (cells.length < 2) return false;
  const text = cells.filter((c) => /\p{L}/u.test(c) && !/\d+\.\d|\d\s*[(%±]/.test(c) && !testsIn(c).length);
  const others = body.flatMap((r) => r.slice(2)).filter((c) => c !== "");
  const filled = others.filter((c) => /\d/.test(c) || /^[_\s.-]+$/.test(c));
  return text.length >= cells.length * 0.8 && (others.length === 0 || filled.length >= others.length * 0.5);
}

function fromLoose(lines: readonly string[], cleaner: Cleaner): string[] {
  const results = lines.some((l) => (l.match(/\d+(?:\.\d+)?/g) ?? []).length > 1);
  const rows: string[] = [];
  let blank = 0;
  for (const line of lines) {
    if (LISTING.test(line)) return [];
    if (words(line) > TABLE_LIMITS.words || (CLAIM.test(line) && !/\?|\byou\b/i.test(line))) continue;
    if (PERSON_ROW.test(line) || !/\p{L}/u.test(line)) continue;
    const text = cleaner.label(line, { loose: results });
    if (text === "") blank += 1;
    else rows.push(text);
  }
  return blank * 2 > rows.length + blank ? [] : rows;
}

// ── Labels ─────────────────────────────────────────────────────────────────

const N = "\\d+(?:\\.\\d+)?";
const TIME = "(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|h|days?|weeks?|wks?|months?|years?|yrs?)";
const PEOPLE = "(?:patients?|cases?|controls?|subjects?|participants?|women|men|people|persons?|children|infants?|neonates?|eyes?|samples?|respondents?|deaths?|events?)";
const UNIT = "(?:years?|yrs?|months?|weeks?|days?|hours?|hrs?|h|minutes?|mins?|cm|mm|kg|g|mg|mcg|µg|μg|ug|ng|pg|ml|l|dl|mmhg|mmol|µmol|μmol|iu|u|kpa|score|points?)(?:\\s*\\/\\s*(?:m2|dl|l|ml|kg|min|day|h|hr))?\\b";
const OVER = "(?:above|below|over|under|more than|less than|greater than|fewer than|at least|up ?to|older than|younger than|beyond|within)";

/** Numbers that describe somebody's results wherever they stand. */
const RESULTS: RegExp[] = [
  /\bp\s*-?\s*(?:value)?\s*(?:[<>=≤≥:]|was|is|of)+\s*(?:0?\.\d+|\d+(?:\.\d+)?(?:\s*[x×]\s*10-?\d+)?)/gi,
  /[<>=≤≥]\s*0?\.0\d*(?!\d|\s*(?:mg|ng|µg|μg|g|mmol|iu|u|ml)\b)/gi,
  /\(?\s*\bn\s*[=:]?\s*\d[\d,]*\s*(?:\/\s*\d+)?\s*(?:[;,]?\s*\d+(?:\.\d+)?\s*%)?\s*\)?/gi,
  new RegExp(`(?<!\\p{L})(ci|median|iqr|mean|range|average|sd|se)\\b\\s*[:=,(]*\\s*-?${N}(?:\\s*(?:-|to|,|±)\\s*-?${N})?`, "giu"),
  new RegExp(`±\\s*${N}`, "g"),
  new RegExp(`\\b(?:more than|over|above|less than|below|at least|up to|nearly|about)?\\s*\\d[\\d,]*\\s+(?:\\w+\\s+)?${PEOPLE}\\b`, "gi"),
  /\b\d{1,4}([/.-])\d{1,2}\1\d{1,4}\b/g,
  /\b(?:19|20)\d\d\b(?:\s*(?:-|to|and|\/)\s*(?:(?:19|20)\d\d|\d\d)\b)?/g,
  /\b(?:an?\s+)?\d{1,3}\s*-?\s*(?:years?|yrs?|months?|days?|y)\s*-?\s*old\b(?:\s+\w+)?/gi,
];

function keepers(loose: boolean, header: boolean): RegExp[] {
  const more = loose ? "(?=.*\\d)" : "";
  return [
    /\(\s*%\s*\)|\b(?:kg\s*\/\s*)?m[23]\b/gi,
    /\b9[059](?:\.\d)?\s*%\s*(?:c\.?i\.?\b|confidence)/gi,
    // Cut-offs: "> 60 years", "above 60", "60 and above", "60+".
    new RegExp(`(?:[<>≤≥]|(?<!\\b(?:or|and|&)\\s*)\\b${OVER})\\s*(?:the age of )?${N}(?![.]?[\\d${GAP}])(?:\\s*%|\\s*${UNIT})?`, "gi"),
    new RegExp(`(?<![\\p{L}\\d.(])${N}\\s*(?:%|${UNIT})?\\s*(?:\\+|(?:and|or|&)\\s+(?:above|over|more|older|below|less|under|younger|beyond)\\b)`, "giu"),
    // Bands: "25-29.9". Without marks between cells, "1.2-3.4" may be an interval.
    loose
      ? new RegExp(`(?<![\\d.(]\\s?)(?:${N}\\s*(?:-|to)\\s*${N}\\s*(?:%|${UNIT})|\\d+\\s*(?:-|to)\\s*\\d+(?!\\.?\\d)|\\d{2,}(?:\\.\\d+)?\\s*(?:-|to)\\s*\\d{2,}(?:\\.\\d+)?)`, "gi")
      : new RegExp(`(?<![\\d.]|[\\d${GAP}]\\s*\\(\\s?)${N}\\s*(?:-|to)\\s*${N}(?!\\d)(?:\\s*(?:%|${UNIT}))?`, "gi"),
    // Time points.
    new RegExp(`\\b\\d{1,3}\\s*-\\s*${TIME}\\b`, "gi"),
    new RegExp(`\\b(?:at|after|within|by|before|post|first|last|past|previous|next|every)\\s+(?:the\\s+)?(?:first\\s+|last\\s+)?\\d{1,3}\\s*${TIME}\\b`, "gi"),
    new RegExp(`\\b\\d{1,3}\\s*${TIME}\\s+(?:post|after|follow|later|survival|mortality)`, "gi"),
    ...(header ? [new RegExp(`^\\s*\\d{1,3}\\s*(?:st|nd|rd|th)?\\s*${TIME}\\s*$`, "gi"), /^\s*\d\s*$/g] : []),
    new RegExp(`\\b(?:day|week|month|year|hour|minute|min)\\s*-?\\s*\\d{1,3}\\b(?![.%]\\d|\\s*%)${more}`, "gi"),
    // Stages, arms and the like.
    new RegExp(`\\b(?:stage|grade|type|group|class|model|phase|visit|step|cycle|quartile|tertile|quintile|cluster|part|arm|category|trimester|domain|item|zone|segment|timepoint|table|figure|fig\\.?|asa|nyha|killip)\\s*-?\\s*\\d{1,2}[a-c]?\\b(?![.%]\\d|\\s*${loose ? "[%(]" : "%"})${more}`, "gi"),
    // Keys of codes: "0 = no".
    /(?<![\d.])\b\d\s*=\s*(?=\p{L})/giu,
    /\b\d{1,2}(?:st|nd|rd|th)\b/gi,
    ...(loose ? [] : [
      new RegExp(`(?<=\\p{L}\\s+)${N}\\s*(?:mg|mcg|µg|μg|gy|iu)(?:\\s*\\/\\s*kg)?\\b(?!\\s*\\/)`, "giu"),
      new RegExp(`\\b${N}\\s*%\\s*(?:hyperbaric |heavy |isobaric )?(?:bupivacaine|levobupivacaine|ropivacaine|lignocaine|lidocaine|saline|dextrose)\\b`, "gi"),
    ]),
  ];
}

/** Markers and scales whose names hold digits: HbA1c, CD4, IL-6, SF-36, 8-OHdG, T2, FEV1. */
const NAMED = /(?<![\p{L}\d.-])(?:p(?:16|21|27|53|63)|\p{L}{1,6}-?\d{1,3}(?:-\d|\p{L}{1,2}\d{1,2})?\p{L}{0,3}|\d{1,2}-?\p{Lu}{2,4}\p{L}{0,2})(?![\p{L}\d.%]|-\d)/gu;
const CODE_OF_PERSON = /^(?!p(?:16|21|27|53|63)\b)(?:mrd?|uhid|ipd?|opd?|reg|regd?|bed|ward|cr|case|pt|patient|p|s|sub|subj|id|no|age|male|female|m|f|n|or|hr|rr|ci|sd|room|plot|sector|pin|ph|mob|tel)-?\d/i;
const PERSON = /\b(?:Dr|Mr|Mrs|MRS|Ms|Miss|Master|Smt|SMT|Shri|SHRI|Sri|Km|Prof|PROF|Professor|[Bb]aby of|[BSDWCbsdwc]\/[Oo]|(?:[Gg]uide|[Ss]urgeon|[Cc]onsultant|[Ii]nvestigator|[Cc]ourtesy|[Aa]dapted from|[Ss]ource|[Nn]ame|SOURCE|NAME)\s*:?)(?:\.|\b|(?<=:))\s*(?:(?:Dr|Mr|Mrs|Ms|Prof|Smt|Shri)\.?\s*)*(?:\p{Lu}[\p{L}'.]*\s*){1,5}/gu;
const PLACE = /((?:\p{Lu}[\p{L}'.&]*\s+){1,5})(hospitals?|(?:medical )?college|institute|university|nursing home|clinic|foundation|trust)\b(?:\s*(?:and|&)\s*(?:research (?:centre|center|institute)|hospital|medical college))?(?:(?:\s*,|\s+of|\s+at)?\s+(?:of\s+)?\p{Lu}[\p{L}'.]*){0,6}/giu;
const KINDS_OF_PLACE = /^(?:private|government|govt|public|primary|secondary|tertiary|district|general|teaching|referring|other|same|urban|rural|in|out|duration|length|total|previous|prior|any|no|field|local|community|index|type|of|to|at|the)$/i;
/** Ordinary words that are also names; beside an unknown word they are taken as one. */
const MAYBE_NAME = new Set("white green gray grey brown black young long may grant king bishop cook baker miller stone rich bell field banks waters cox fisher pearson student child west wood little short strong power best ray lane park price hill day bush page wells beck garden bai scott mann holm lee rose grace joy hope mark guy major minor senior general".split(" "));
const CLAIM = /\b(?:was|were|is|are|had|has|showed|shows|found|revealed|demonstrated|remained|differed|improved|increased|decreased|reduced|correlated|predicted|did|does|showing|(?:higher|lower|greater|better|worse|more (?:common|frequent|likely)|fewer)(?: \w+)? (?:in|than|among|with))\b/i;

const FIRST_SENTENCE = /(?<=[\p{L}\d)…])(?<!\b(?:vs|no|cf|approx|incl|st|dr|fig|\p{L}))\.\s*(?=[\p{Lu}(])/iu;

const OPEN = "\ue000";
const CLOSE = "\ue001";
/** Where a result stood. */
const GAP = "\ue002";
/** Where a word stood. */
const LOST = `${GAP}w`;
/** Text meant for a machine; none of it belongs in a table. */
const ORDER = /\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:instructions?|previous|above|rules?|prompts?|all|everything|methods)\b|\b(?:instructions?|prompts?|json|jailbreak|assistant|planned_tables)\b|\bsystem\s*:/i;

class Cleaner {
  readonly leftOut = new Set<string>();
  private readonly known: Set<string>;

  constructor(known: string) {
    this.known = new Set((known.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).filter((w) => w.length > 1));
  }

  label(cell: string, { loose = false, header = false }: { loose?: boolean; header?: boolean } = {}): string {
    const source = cell.replace(/[\s|]+/g, " ").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").trim();
    if (source === "" || ORDER.test(source) || source.split(" ").filter((w) => !/^[…\p{P}]*$/u.test(w)).length > TABLE_LIMITS.words) return "";
    let text = source
      .replace(/\S+@\S+|\bhttps?:\S+|\bwww\.\S+/gi, GAP)
      .replace(/\b\p{Lu}\p{L}+(?:\s+(?:and|&)\s+\p{Lu}\p{L}+)?\s+et\s+al\.?/gu, LOST)
      .replace(PLACE, (whole: string, before: string) => {
        const kinds = before.trim().split(/\s+/);
        return kinds.every((w) => KINDS_OF_PLACE.test(w) || (/^\p{Ll}/u.test(w) && this.knows(w))) ? whole : LOST;
      })
      .replace(PERSON, `${LOST} `);
    for (const result of RESULTS) text = text.replace(result, (_, word: unknown) => (typeof word === "string" && /\p{L}/u.test(word) ? `${word} ${GAP}` : GAP));
    text = text.replace(/\+?\d(?:[ -]?\d){9,}/g, GAP);
    const kept: string[] = [];
    const keep = (match: string): string => {
      if (match.includes(OPEN)) return match;
      kept.push(match);
      return `${OPEN}${String.fromCodePoint(0xe100 + kept.length - 1)}${CLOSE}`;
    };
    for (const pattern of keepers(loose, header)) text = text.replace(pattern, keep);
    text = text.replace(NAMED, (m) => (CODE_OF_PERSON.test(m) || !this.plainMarker(m) ? m : keep(m)));
    if (loose) {
      // From the first result on, the line holds results only.
      const from = text.search(/[([]?\s*\d/);
      if (from >= 0) text = text.slice(0, from);
    }
    text = text.replace(new RegExp(`(?<![\\p{L}\\d])${N}\\s*${UNIT}(?![\\p{L}/])`, "giu"), GAP).replace(/[\p{L}\d]*\d[\p{L}\d.,]*/gu, GAP).replace(/[±×%]+\s*(?=\ue002)|(?<=\ue002)\s*%/gu, GAP);
    text = this.knownWords(text);
    const lost = (text.match(/\ue002w/g) ?? []).length;
    const stays = (text.replace(/\ue002w?/g, " ").match(/[\p{L}]{2,}|\ue000/gu) ?? []).length;
    if (lost > 0 && lost >= stays) return "";
    return tidied(text.replace(/(?:\s*\b(?:at|in|of|from|by|for|on|with|and|the|which|who|that)\b)*[\s,]*\ue002w[\s.\ue002w]*$/giu, "").replace(/\ue002w/g, " … ").replace(/\ue002/g, " ").replace(/\ue000(.)\ue001/gu, (_, at: string) => kept[(at.codePointAt(0) ?? 0xe100) - 0xe100] ?? ""));
  }

  title(line: string): string {
    const number = (TITLE.exec(line)?.[0] ?? "").replace(/[\s.:)-]+$/, "");
    let rest = line.slice(TITLE.exec(line)?.[0].length ?? 0).split(FIRST_SENTENCE)[0];
    const claim = CLAIM.exec(rest);
    if (claim) rest = rest.slice(0, claim.index);
    const all = rest.slice(0, 1_000).split(/\s+/);
    let real = 0;
    const text = this.label(all.filter((w) => (/^[…\p{P}]*$/u.test(w) ? real < TABLE_LIMITS.words : ++real <= TABLE_LIMITS.words)).join(" "));
    return [number.replace(/[^\p{L}\d. -]/gu, ""), text].filter(Boolean).join(". ");
  }

  /** Only how the numbers were made: tests, adjustment, reference groups and summaries. */
  note(line: string): string[] {
    const own = /^(Adjusted for|Reference:) (.*)$/.exec(line);
    if (own) {
      const text = this.label(cut(own[2]));
      return text === "" ? [] : [`${own[1]} ${text}`];
    }
    const found = testsIn(line);
    for (const part of line.split(/[;\n]|\.(?=\s|$|\p{L})/u)) {
      const adjusted = /\b(?:adjust(?:ed|ing|ment)|controll(?:ed|ing)|match(?:ed|ing))\s+(for|on|by)\b[\s:]*([^\d]{3,300})/i.exec(part);
      if (adjusted) add("Adjusted for", cut(adjusted[2]), this);
      const reference = /\b(?:reference|baseline|referent)\s*(?:category|group|level)?\s*(?::|=|is|was)\s*(.{2,80})/i.exec(part);
      if (reference) add("Reference:", cut(reference[1]), this);
      if (/\b(?:presented|expressed|reported|given|shown|summari[sz]ed|data are|values(?: are| as)?)\b/i.test(part)) found.push(...SUMMARIES.filter(([pattern]) => pattern.test(part)).map(([, name]) => `Values as ${name}`));
    }
    return [...new Set(found)];
    function add(start: string, text: string, cleaner: Cleaner): void {
      const clean = cleaner.label(text);
      if (clean !== "") found.push(`${start} ${clean}`);
    }
    // The clause ends where a finding begins.
    function cut(text: string): string {
      const claim = CLAIM.exec(text);
      return (claim ? text.slice(0, claim.index).replace(/[\s,]*\b(?:which|who|that)\s*$/i, "") : text).split(/\s+/).slice(0, TABLE_LIMITS.words).join(" ");
    }
  }

  private knows(word: string): boolean {
    const w = word.toLowerCase().replace(/['’]s?$/, "");
    if ([...w].length <= 1 || TABLE_WORDS.has(w) || this.known.has(w)) return true;
    return w.length > 5 && w.endsWith("s") && TABLE_WORDS.has(w.slice(0, -1));
  }

  /** "HbA1c" passes on its shape; "Ramesh12" does not. */
  private plainMarker(token: string): boolean {
    const letters = token.replace(/[^\p{L}]/gu, "");
    return letters.length <= 4 || (token.match(/\p{L}+/gu) ?? []).every((part) => this.knows(part));
  }

  private knownWords(text: string): string {
    const parts = text.match(/\ue000.\ue001|[\p{L}\p{M}]+(?:['’]\p{L}+)?|[^\p{L}\p{M}\ue000]+/gu) ?? [];
    const isWord = parts.map((p) => /^[\p{L}\p{M}]/u.test(p));
    const gone = parts.map((p, i) => isWord[i] && !this.knows(p));
    const capital = (p: string): boolean => /^\p{Lu}/u.test(p);
    // "Mary White" and "S. K. Rao": what stands beside an unknown name belongs to it.
    for (let pass = 0; pass < 3; pass += 1) {
      parts.forEach((p, i) => {
        if (!isWord[i] || gone[i] || !capital(p) || !(p.length === 1 || MAYBE_NAME.has(p.toLowerCase()))) return;
        const beside = (step: -1 | 1): boolean => gone[i + 2 * step] === true && capital(parts[i + 2 * step]) && /^[\s.\ue002]+$/.test(parts[i + step] ?? "");
        if (beside(1) || beside(-1)) gone[i] = true;
      });
    }
    return parts.map((p, i) => {
      if (!gone[i]) return p;
      this.leftOut.add(p);
      return LOST;
    }).join("");
  }
}

function tidied(text: string): string {
  let now = text;
  // A bracket that lost its other half.
  if ((now.match(/\(/g) ?? []).length !== (now.match(/\)/g) ?? []).length) now = now.replace(/[()]/g, " ");
  for (let before = ""; before !== now; ) {
    before = now;
    now = now
      .replace(/\s+/g, " ")
      .replace(/…[\s….,;:&/+-]*…/g, "…")
      .replace(/[([]\s*[…\s.,;:/%=±+<>≤≥-]*[)\]]/g, " ")
      .replace(/([([])[\s,;:/.]+/g, "$1")
      .replace(/[\s,;:/]+([)\]])/g, "$1")
      .replace(/\s+([,;:.)\]])/g, "$1")
      .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
      .replace(/^[\s,;:.)\]/&*†‡§¶#%=_+±-]+|[\s,;:.([/&*†‡§¶#=_±<>≤≥-]+$|(?<!\d)\++$/g, "");
  }
  return /\p{L}|\d/u.test(now) ? now : "";
}

// ── Tests ──────────────────────────────────────────────────────────────────

const SUMMARIES: [RegExp, string][] = [
  [/\bmeans?\b.{0,20}(?:\bs\.?d\b|\bsds\b|standard dev)/i, "mean ± SD"],
  [/\bmeans?\b.{0,20}(?:\bs\.?e\.?m?\b|standard err)/i, "mean ± SE"],
  [/\bmedians?\b/i, "median (IQR)"],
  [/\bn\b|\bnumbers?\b|frequenc|percent|%/i, "n (%)"],
];

const TESTS: [RegExp, string][] = [
  [/fisher(?:'?s)?(?:[ -]freeman[ -]halton)?(?: exact)?/i, "Fisher's exact test"],
  [/chi[ -]?squared?|\b[χx]\s?2\b|pearson(?:'?s)? chi/i, "Chi-square test"],
  [/mcnemar/i, "McNemar test"],
  [/mann[ -]+whitney|rank[ -]sum/i, "Mann-Whitney U test"],
  [/signed[ -]rank/i, "Wilcoxon signed-rank test"],
  [/kruskal/i, "Kruskal-Wallis test"],
  [/friedman/i, "Friedman test"],
  [/(?<!un)paired (?:sample |samples )?(?:student'?s? )?t[ -]?test/i, "Paired t test"],
  [/(?<!paired )(?<!paired sample )(?<!paired samples )(?<!paired student's )(?:unpaired |independent |two[ -]sample |student'?s? )*\bt[ -]tests?/i, "Unpaired t test"],
  [/welch/i, "Welch test"],
  [/repeated[ -]measures? an(?:o|c)va/i, "Repeated measures ANOVA"],
  [/(?<!measures )(?<!measure )\banova|analysis of variance/i, "ANOVA"],
  [/ancova|analysis of covariance/i, "ANCOVA"],
  [/log[ -]?rank/i, "Log-rank test"],
  [/kaplan/i, "Kaplan-Meier"],
  [/\bcox\b|proportional hazards?/i, "Cox regression"],
  [/logistic/i, "Logistic regression"],
  [/linear regression/i, "Linear regression"],
  [/mixed[ -](?:effects?|models?|linear)/i, "Mixed model"],
  [/spearman/i, "Spearman correlation"],
  [/pearson(?:'?s)? (?:correlation|r\b|coefficient)/i, "Pearson correlation"],
  [/kendall/i, "Kendall correlation"],
  [/bonferroni/i, "Bonferroni correction"],
  [/tukey/i, "Tukey test"],
  [/bland/i, "Bland-Altman"],
  [/intra-?class/i, "Intraclass correlation"],
  [/\bkappa\b/i, "Kappa"],
];

function testsIn(text: string): string[] {
  return TESTS.filter(([pattern]) => pattern.test(text)).map(([, name]) => name);
}
