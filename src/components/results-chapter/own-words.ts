/** Answers that are only half an answer until the person has written the rest: "I will type the cut-offs myself". */
import type { AnalysisPlan } from "@/lib/results-chapter/types";
import { isElsewhere } from "./planned-tables";

interface Words {
  label: string;
  example: string;
  /** Said when the box is still empty. */
  short: string;
  /** What is typed must hold a number. */
  number?: true;
}

function wordsFor(option: string): Words | null {
  if (isElsewhere(option)) return { label: "Which column is it?", example: "ACR is the column Urine protein", short: "Write which column it is, or choose another answer." };
  if (/\bI will type the cut-offs?\b/i.test(option)) return { label: "Which cut-offs?", example: "Ferritin 1000, haemoglobin 9", short: "Write each cut-off as a number, or choose another answer.", number: true };
  if (/\bI will (say how|explain)\b/i.test(option)) return { label: "How does it differ?", example: "For Diabetes a blank means No; leave the others out", short: "Write how it differs, or choose another answer." };
  return null;
}

const startOf = (option: string) => option.replace(/\s*\(write which\)$/, "");

export interface Written extends Words {
  /** The option as the plan words it. */
  option: string;
  options: string[];
  chosen: boolean;
  text: string;
  /** Chosen, and nothing usable written yet. */
  empty: boolean;
  answer: (typed: string) => string;
}

/** Null when no answer to this question needs words. */
export function writtenAnswer(question: AnalysisPlan["questions"][number], answer: string): Written | null {
  // An answer written before comes back among the options; it belongs in the box.
  const option = question.options.filter((o) => wordsFor(o)).sort((a, b) => a.length - b.length)[0];
  const words = option === undefined ? null : wordsFor(option);
  if (option === undefined || !words) return null;
  const start = startOf(option);
  const chosen = answer.startsWith(start);
  const text = chosen && answer !== option ? answer.slice(start.length).replace(/^:\s?/, "") : "";
  return {
    ...words, option, chosen, text,
    options: question.options.filter((o) => o === option || !o.startsWith(start)),
    empty: chosen && !(words.number ? /\d/ : /\S/).test(text),
    answer: (typed) => (typed.trim() ? `${start}: ${typed.trimStart()}` : option),
  };
}
