/**
 * The results chapter, written from the outputs alone: no language model, and the
 * same words every time for the same results. Sentences come from narrative.ts,
 * the "Statistical analysis" paragraph from methods.ts, and every number from
 * `formatNumber`.
 */
import type { AnalysisOutput, AnalysisPlan, ChapterBlock, CleanResult, Dataset, ResultsChapter } from "../types";
import type { Finished, SpecOf } from "../run/context";
import { applyFilters, columnsOf, prepare, scaleWarning } from "../run/prepare";
import { withRocModels } from "../run/rocModels";
import { generateRScript } from "../r/generate";
import { formatNumber, inSentence, listText } from "./format";
import { droppedSentences, incompleteNotice } from "./incomplete";
import { methodsText } from "./methods";
import { rocCutMethod, rocCutsUsed, withRocCutNotes } from "./rocCuts";
import { capital, figureRef, filterSentence, nameOf, narrate, notReported, refusalSentences, sampleOf, tableRef } from "./narrative";
import { teachingNotes } from "./teaching";

export const CHAPTER_TITLE = "Results";
/** From this many P values on, some are likely to be below 0.05 by chance alone. */
const MANY_TESTS = 20;

/**
 * `clean` adds what was done to the spreadsheet; without it the chapter starts from the clean data.
 * `text` is the study question with the Methods, which tell a cut-off fixed beforehand from one that these patients gave.
 */
export function writeChapter(dataset: Dataset, plan: AnalysisPlan, outputs: readonly AnalysisOutput[], clean?: Pick<CleanResult, "changes">, text?: string): ResultsChapter {
  const prepared = prepare(dataset, plan);
  const whole = prepared.dataset;
  const finished = outputs.map((output) => ({ output, f: finish(output, whole, plan.primaryOutcome) }));
  const rocCuts = rocCutsUsed(plan, dataset, outputs, text);
  const told = new Set<string>();
  const blocks: ChapterBlock[] = [
    ...incompleteNotice(outputs),
    { type: "heading", level: 1, text: "Study participants" },
    ...participants(whole, outputs, clean).map((text): ChapterBlock => ({ type: "paragraph", text })),
  ];
  for (const { heading, parts } of sections(finished)) {
    blocks.push({ type: "heading", level: 1, text: heading });
    for (const { output, f } of parts) {
      // The title names an analysis when its section holds several, or when nothing else would.
      if ((parts.length > 1 || !output.tables.length) && !same(output.spec.title, heading)) blocks.push({ type: "heading", level: 2, text: output.spec.title });
      blocks.push(...section(output, f, whole, told));
    }
  }
  return {
    title: CHAPTER_TITLE,
    blocks,
    tables: outputs.flatMap((o) => withRocCutNotes(o, rocCuts)),
    figures: outputs.flatMap((o) => o.figures),
    methodsParagraph: methodsText(outputs, rocCutMethod(rocCuts)),
    teaching: teachingNotes(outputs, whole),
    rScript: generateRScript(dataset, plan, outputs),
    warnings: warnings(finished, [...prepared.warnings, ...scales(whole, outputs), ...(rocCuts.length ? [rocCutMethod(rocCuts)] : [])], clean),
  };
}

function finish(output: AnalysisOutput, whole: Dataset, primary?: string): Finished {
  const { spec, results } = output;
  try {
    const f: Finished = { spec, results, primary, data: applyFilters(whole, spec.filter) };
    return spec.type === "roc" ? withRocModels(f as Finished<SpecOf<"roc">>) : f;
  } catch {
    return { spec, results, primary, data: whole };   // the analysis was refused for the same reason
  }
}

type Part = { output: AnalysisOutput; f: Finished };
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One section per objective, in the order of the plan; an analysis without an objective stands alone. */
function sections(parts: readonly Part[]): { heading: string; parts: Part[] }[] {
  const out: { heading: string; objective: boolean; parts: Part[] }[] = [];
  for (const part of parts) {
    const { objective, title, id } = part.output.spec;
    const asked = objective?.trim();
    const heading = capital(asked || title.trim() || id);
    const open = asked ? out.find((s) => s.objective && same(s.heading, heading)) : undefined;
    if (open) open.parts.push(part);
    else out.push({ heading, objective: !!asked, parts: [part] });
  }
  return out;
}

// ── Participants ───────────────────────────────────────────────────────────
const patients = (n: number): string => `${formatNumber(n, "count")} patient${n === 1 ? "" : "s"}`;

function participants(whole: Dataset, outputs: readonly AnalysisOutput[], clean?: Pick<CleanResult, "changes">): string[] {
  const total = whole.rows.length;
  const removed = new Set(clean?.changes.filter((c) => c.rule === "user_row_removed").map((c) => c.row)).size;
  const first = removed > 0
    ? `The records held ${patients(total + removed)}. ${formatNumber(removed, "count")} ${removed === 1 ? "record was" : "records were"} removed before the analysis, which left ${patients(total)}.`
    : `The records of ${patients(total)} were available for analysis.`;
  const missing = new Map<string, number>();
  for (const o of outputs) if (!o.spec.filter?.length) for (const m of sampleOf(o)?.missing ?? []) missing.set(m.label, m.count);
  const list = [...missing].sort((a, b) => b[1] - a[1]);
  const shown = list.slice(0, 10).map(([label, count]) => `${inSentence(label)} (${formatNumber(count, "count")})`);
  const gaps = !outputs.some((o) => sampleOf(o)) ? "" : !list.length
    ? "No value was missing from the variables studied."
    : `Values were missing for ${listText(list.length > shown.length ? [...shown, "some other variables"] : shown)}. Each analysis used the patients with complete data for the variables concerned.`;
  const parts = outputs.flatMap((o) => { const s = sampleOf(o); return s && s.included < s.records && o.tables.length ? 1 : []; }).length;
  return [[first, gaps, parts ? "Where an analysis was limited to some of the patients, the text says so." : ""].filter(Boolean).join(" ")];
}

// ── One analysis ───────────────────────────────────────────────────────────
function section(output: AnalysisOutput, f: Finished, whole: Dataset, told: Set<string>): ChapterBlock[] {
  let paragraphs: string[];
  try {
    paragraphs = narrate(f);
  } catch (e) {
    if (typeof process !== "undefined" && process.env?.RESULTS_CHAPTER_STRICT) throw e;
    paragraphs = [];
  }
  paragraphs = [...paragraphs];
  const known = new Set([...output.tables.map((t) => tableRef(t.id)), ...output.figures.map((x) => figureRef(x.id))]);
  const cited = new Set(paragraphs.flatMap((p) => p.match(/\{\{[^}]+\}\}/g) ?? []));
  // A sentence must not point at a table that was not made.
  if ([...cited].some((c) => !known.has(c))) { paragraphs = []; cited.clear(); }
  const limited = filterSentence(f, whole);
  if (limited && paragraphs.length) paragraphs[0] = `${limited} ${paragraphs[0]}`;
  const left = output.tables.filter((t) => !cited.has(tableRef(t.id)));
  if (left.length) paragraphs.push(left.map((t) => `${tableRef(t.id)} shows ${inSentence(t.title)}.`).join(" "));
  if (output.figures.length) paragraphs[Math.max(0, paragraphs.length - 1)] = `${paragraphs[paragraphs.length - 1] ?? ""} ${figureSentence(output)}`.trim();
  const refused = [...droppedSentences(output, told), ...refusalSentences(f)];
  if (refused.length) paragraphs.push(refused.join(" "));

  const out: ChapterBlock[] = [];
  const placed = new Set<string>();
  for (const text of paragraphs) {
    out.push({ type: "paragraph", text });
    // Tables and figures follow the paragraph that mentions them first, so that they are numbered in order.
    for (const m of text.matchAll(/\{\{(table|figure):([^}]+)\}\}/g)) {
      if (placed.has(m[0])) continue;
      placed.add(m[0]);
      out.push(m[1] === "table" ? { type: "table", tableId: m[2] } : { type: "figure", figureId: m[2] });
    }
  }
  return out;
}

function figureSentence(output: AnalysisOutput): string {
  const refs = output.figures.map((x) => figureRef(x.id));
  return refs.length === 1 ? `${refs[0]} shows ${inSentence(output.figures[0].title).replace(/^(?=ROC curve|Bland-Altman plot)/, "the ")}.` : `These results are also shown in ${listText(refs)}.`;
}

const scales = (whole: Dataset, outputs: readonly AnalysisOutput[]): string[] =>
  [...new Set(outputs.flatMap((o) => columnsOf(o.spec)))].flatMap((id) => { const c = whole.columns.find((x) => x.id === id); const w = c ? scaleWarning(c, whole.rows) : null; return w ? [w] : []; });

// ── Warnings ───────────────────────────────────────────────────────────────
function warnings(parts: readonly Part[], fromColumns: readonly string[], clean?: Pick<CleanResult, "changes">): string[] {
  const out: string[] = [...fromColumns];
  const review = clean?.changes.filter((c) => c.needsReview).length ?? 0;
  if (review) out.push(`${formatNumber(review, "count")} cleaning ${review === 1 ? "change needs" : "changes need"} your check against the case records before you rely on these results.`);
  let tests = 0;
  for (const { output, f } of parts) {
    const said = new Map<string, string[]>();
    for (const { key, result } of output.results) {
      if (result.status === "refused") { out.push(`${output.spec.title}: ${nameOf(f, key) === `"${output.spec.title}"` ? "" : `${notReported(nameOf(f, key))} `}${result.refusal ?? ""}`.trim()); continue; }
      if (result.p !== undefined) tests++;
      for (const w of result.warnings) said.set(w, [...(said.get(w) ?? []), nameOf(f, key)]);
    }
    for (const [w, names] of said) out.push(`${output.spec.title}${names.length === 1 && output.results.length > 1 && !names[0].startsWith('"') && names[0] !== "This analysis" ? ` (${inSentence(names[0].replace(/^The /, "the "))})` : ""}: ${w}`);
  }
  if (tests >= MANY_TESTS) out.push(`This chapter reports ${formatNumber(tests, "count")} tests. With so many, about 1 in 20 would fall below 0.05 by chance alone, so rely on the main outcome and treat the others as exploratory.`);
  return [...new Set(out)];
}
