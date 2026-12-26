/**
 * Blanks that the plan counts as an answer, such as "No". That is a guess about
 * patients nobody may have asked, so a person has to make it. Until then the
 * results that rest on it are provisional.
 */
import { BLANK_IS_THAT, BLANKS, countedBlanks } from "@/lib/results-chapter/plan/blanks";
import { toContext } from "@/lib/results-chapter/plan/context";
import { NOT_SURE } from "@/lib/results-chapter/plan/questions";
import type { AnalysisPlan, Dataset } from "@/lib/results-chapter/types";
import { plural } from "./ui";

export interface OpenBlank {
  derivation: string;
  /** Columns with blanks, and how many patients have one. */
  columns: { label: string; patients: number }[];
  /** `“No” for “Diabetes”` */
  as: string;
}

type PlanQuestion = AnalysisPlan["questions"][number];

export interface BlankQuestions {
  /** The plan's questions, with one more for blanks that none of them asks about. */
  questions: PlanQuestion[];
  /** Ids of those that a person must answer: the plan's own answer to them is a guess. */
  must: string[];
  open: OpenBlank[];
}

export const BLANKS_OPEN = "Provisional: please say what a blank means";
const COUNTED = `${BLANKS}no_`;
const ON_BLANKS = /\bblanks?\b|\bmissing\b|\bno (answer|entry|value)|\bnot (recorded|written)|\bempty\b/i;
const OUT = /\bleav\w*\b.*\bout\b|\bleft out\b|exclud|as missing/i;
const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** `"Nausea" to "Rash"` speaks of every column from the one to the other. */
function namesColumn(question: string, label: string, labels: string[]): boolean {
  if (plain(question).includes(plain(label))) return true;
  const at = labels.indexOf(label);
  return [...question.matchAll(/["“]([^"”]+)["”] (?:to|through) ["“]([^"”]+)["”]/g)].some(([, from, to]) => {
    const [first, last] = [from, to].map((name) => labels.findIndex((l) => plain(l) === plain(name)));
    return first >= 0 && at >= first && at <= last;
  });
}

const said = (answer: string | undefined): answer is string => answer !== undefined && answer.trim() !== "" && answer !== NOT_SURE;

export function blankQuestions(plan: AnalysisPlan, dataset: Dataset, answers: Readonly<Record<string, string>>): BlankQuestions {
  const context = toContext(dataset);
  const found = countedBlanks(plan, context);
  if (found.length === 0) return { questions: plan.questions, must: [], open: [] };
  const labels = context.columns.map((c) => c.label);
  const gapsOf = (c: (typeof found)[number]["columns"][number]) => context.n - c.present;
  const naming = (f: (typeof found)[number]) => plan.questions.filter((q) => (q.id.startsWith(BLANKS) || ON_BLANKS.test(q.question)) && f.columns.some((c) => namesColumn(q.question, c.label, labels)));
  // A long list of columns is cut short in the question, which still speaks for all of them.
  const whole = plan.questions.filter((q) => q.id.startsWith(COUNTED) && /\bmore columns\b/.test(q.question));
  const covering = new Map(found.map((f) => [f, naming(f).length > 0 ? naming(f) : whole]));
  const blanks = new Map(found.map((f) => [f, {
    derivation: f.derivation.id,
    columns: f.columns.map((c) => ({ label: c.label, patients: gapsOf(c) })),
    as: /^(yes|no|0|1)$/i.test(f.as) ? `“${f.as}” for “${f.derivation.label}”` : `“${f.as}”`,
  }]));
  const unasked = found.filter((f) => !covering.get(f)?.length);
  const extra: PlanQuestion[] = [];
  if (unasked.length > 0) {
    const columns = [...new Map(unasked.flatMap((f) => f.columns).map((c) => [c.id, c])).values()];
    const list = columns.slice(0, 5).map((c) => `"${c.label}" (${plural(gapsOf(c), "patient")})`).join(", ") + (columns.length > 5 ? ` and ${columns.length - 5} more columns` : "");
    const meanings = [...new Set(unasked.flatMap((f) => blanks.get(f)?.as.replace(/[“”]/g, '"') ?? []))];
    extra.push({
      id: `${COUNTED}${columns[0].id}_unasked`,
      question: `Does a blank in ${list} mean ${meanings.length > 3 ? "an answer such as " : ""}${meanings.slice(0, 3).join(" or ")}?`,
      options: [BLANK_IS_THAT, "No, leave these patients out", NOT_SURE],
      assumed: BLANK_IS_THAT,
    });
    unasked.forEach((f) => covering.set(f, extra));
  }
  // An answer to leave them out is not followed until the plan no longer counts them.
  const settled = (f: (typeof found)[number]) => (covering.get(f) ?? []).some((q) => said(answers[q.id]) && !OUT.test(answers[q.id]));
  return {
    questions: [...extra, ...plan.questions],
    must: [...new Set(found.flatMap((f) => (covering.get(f) ?? []).map((q) => q.id)))],
    open: found.filter((f) => !settled(f)).flatMap((f) => blanks.get(f) ?? []),
  };
}

const inOne = ({ columns, as }: OpenBlank) => `A blank in ${columns.slice(0, 3).map((c) => `“${c.label}” (${plural(c.patients, "patient")})`).join(", ")}${columns.length > 3 ? ` and ${columns.length - 3} more columns` : ""} is counted as ${as}`;

export const listedBlanks = (blanks: OpenBlank[]): string => `${blanks.slice(0, 3).map(inOne).join(". ")}${blanks.length > 3 ? `. The same was done in ${plural(blanks.length - 3, "more column", "more columns")}` : ""}`;
