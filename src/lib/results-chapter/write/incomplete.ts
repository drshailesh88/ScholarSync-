/** What the chapter says about the part of the plan that it lacks. */
import type { AnalysisOutput, ChapterBlock, StatResult } from "../types";
import type { Dropped } from "../run/dropped";
import type { Sample } from "../run/runAnalysis";
import { formatNumber, listText } from "./format";

const firstSentence = (s: string): string => /^.*?[.!?](?=\s+[A-Z"]|$)/.exec(s)?.[0] ?? s;

/** Why a result is missing, in one sentence with the names of the sheet. */
export function whyRefused(r: StatResult): string {
  const needed = r.details.needed as Dropped | undefined;
  return needed ? `It needs "${needed.label}", which could not be made: ${needed.why}.` : firstSentence(r.refusal ?? "");
}

export const whollyRefused = (o: AnalysisOutput): boolean => o.results.length > 0 && o.results.every((r) => r.result.status === "refused");

/** The first lines of the chapter when an analysis gave no result at all: how many, which and why. */
export function incompleteNotice(outputs: readonly AnalysisOutput[]): ChapterBlock[] {
  const missing = outputs.filter(whollyRefused);
  if (!missing.length) return [];
  const [n, all] = [missing.length, outputs.length];
  const count = (v: number): string => formatNumber(v, "count");
  const opening = n === all ? `<b>This chapter has no results.</b> ${all === 1 ? "The planned analysis" : `None of the ${count(all)} planned analyses`} could ${all === 1 ? "not " : ""}be run:`
    : `<b>${n > all / 2 ? "Most of this chapter is missing" : "This chapter is not complete"}.</b> ${count(n)} of the ${count(all)} planned analyses could not be run:`;
  return [opening, ...missing.map((o) => {
    const why = [...new Set(o.results.map((r) => whyRefused(r.result)))];
    // One line for each reason would bury the list; the section itself has them all.
    return `• ${(o.spec.title.trim() || o.spec.id).replace(/[.:]$/, "")}: ${why[0]}${why.length > 1 ? " The other reasons are given in its section." : ""}`;
  })].map((text) => ({ type: "paragraph", text }));
}

/** Variables that an analysis had to do without. The reason is given the first time; `told` remembers. */
export function droppedSentences(o: AnalysisOutput, told: Set<string>): string[] {
  const dropped = (o.results[0]?.result.details.sample as Sample | undefined)?.dropped ?? [];
  if (!dropped.length) return [];
  const fresh = dropped.filter((d) => !told.has(d.id)), again = dropped.filter((d) => told.has(d.id));
  dropped.forEach((d) => told.add(d.id));
  const names = (list: readonly string[]): string => listText(list.map((l) => `"${l}"`));
  const models = [...new Set(dropped.flatMap((d) => d.models ?? []))];
  return [
    ...fresh.map((d) => `"${d.label}" could not be made and is left out: ${d.why}.`),
    ...(again.length ? [`${names(again.map((d) => d.label))} ${again.length === 1 ? "is" : "are"} left out here as well.`] : []),
    ...(o.spec.type === "regression" ? [`The results are not adjusted for ${dropped.length === 1 ? "it" : "them"}.`] : []),
    ...(models.length ? [`The combined ${models.length === 1 ? "model" : "models"} ${names(models)} needed ${dropped.length === 1 ? "it" : "them"} and ${models.length === 1 ? "is" : "are"} left out too.`] : []),
  ];
}
