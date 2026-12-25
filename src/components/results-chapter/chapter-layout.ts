/** Splits the chapter into numbered sections and says which analysis each one reports. */
import { chapterNumbers, type ChapterNumbers } from "@/lib/results-chapter/docx";
import type { AnalysisOutput, ChapterBlock, ResultsChapter } from "@/lib/results-chapter/types";

export interface Section {
  id: string;
  heading: { number: string; level: 1 | 2 | 3; text: string } | null;
  blocks: Exclude<ChapterBlock, { type: "heading" }>[];
  /** Analyses whose tables, figures or title are in this section. */
  outputs: AnalysisOutput[];
}

export interface ChapterLayout {
  title: string;
  numbers: ChapterNumbers;
  sections: Section[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function layOutChapter(chapter: ResultsChapter, outputs: readonly AnalysisOutput[], chapterNumber: number): ChapterLayout {
  const ownerOfTable = new Map(outputs.flatMap((o) => o.tables.map((t) => [t.id, o] as const)));
  const ownerOfFigure = new Map(outputs.flatMap((o) => o.figures.map((f) => [f.id, o] as const)));
  const title = chapter.title.trim() || "Results";
  const blocks = chapter.blocks[0]?.type === "heading" && same(chapter.blocks[0].text, title) ? chapter.blocks.slice(1) : chapter.blocks;
  const top = Math.min(3, ...blocks.flatMap((b) => (b.type === "heading" ? [b.level] : [])));
  const counters = [0, 0, 0];
  const sections: Section[] = [];
  const claimed = new Set<AnalysisOutput>();
  const open = (heading: Section["heading"]): Section => {
    const section: Section = { id: `rc-section-${sections.length}`, heading, blocks: [], outputs: [] };
    sections.push(section);
    return section;
  };
  const claim = (section: Section, output: AnalysisOutput | undefined) => {
    if (output && !section.outputs.includes(output)) section.outputs.push(output);
    if (output) claimed.add(output);
  };
  let current: Section | null = null;
  for (const block of blocks) {
    if (block.type === "heading") {
      const deepest = counters.findIndex((c) => c === 0);
      const level = Math.min(block.level - top + 1, deepest === -1 ? 3 : deepest + 1) as 1 | 2 | 3;
      counters[level - 1] += 1;
      counters.fill(0, level);
      const text = block.text.replace(/^\s*(?:\d+(?:\.\d+)+\.?|\d+\.)\s+/, "");
      current = open({ number: [chapterNumber, ...counters.slice(0, level)].join("."), level, text });
      claim(current, outputs.find((o) => !claimed.has(o) && same(o.spec.title, text)));
      continue;
    }
    current ??= open(null);
    current.blocks.push(block);
    if (block.type === "table") claim(current, ownerOfTable.get(block.tableId));
    if (block.type === "figure") claim(current, ownerOfFigure.get(block.figureId));
  }
  return { title, numbers: chapterNumbers(chapter, chapterNumber), sections };
}

export interface Refusal {
  analysis: string;
  what: string;
  why: string;
}

/** Everything the program declined to calculate, and why. */
export function refusals(outputs: readonly AnalysisOutput[]): Refusal[] {
  const all = outputs.flatMap((o) =>
    o.results.flatMap(({ result }) => (result.status === "refused" ? [{ analysis: o.spec.title, what: result.label, why: result.refusal ?? "It could not be calculated from this data." }] : [])),
  );
  // One model refused before and after adjustment for the same reason is one thing to read.
  return all.filter((r, i) => all.findIndex((x) => x.analysis === r.analysis && x.why === r.why && x.what === r.what) === i);
}
