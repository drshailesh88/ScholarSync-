/** The notices that open a chapter: every paragraph between its title and its first section. */
import type { ChapterBlock, ResultsChapter } from "./types";

type Opened = Pick<ResultsChapter, "title" | "blocks">;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Where the notices end and the first section starts. The writer may repeat the title as the first heading. */
export function firstSection({ title, blocks }: Opened): number {
  const start = blocks[0]?.type === "heading" && same(blocks[0].text, title) ? 1 : 0;
  const at = blocks.findIndex((block, i) => i >= start && block.type === "heading");
  return at < 0 ? start : at;
}

export interface OpeningNotice {
  text: string;
  /** The same for the R script, on one line and without tags. */
  script: string;
}

/** Adds notices after those the chapter already opens with, so that whatever comes next stays below all of them. */
export function addNotices(chapter: ResultsChapter, notices: readonly OpeningNotice[]): ResultsChapter {
  if (notices.length === 0) return chapter;
  const at = firstSection(chapter);
  return {
    ...chapter,
    blocks: [...chapter.blocks.slice(0, at), ...notices.map(({ text }): ChapterBlock => ({ type: "paragraph", text })), ...chapter.blocks.slice(at)],
    rScript: `${notices.map(({ script }) => `# ${script}\n`).join("")}${chapter.rScript}`,
  };
}

/** The paragraphs whose wording may be smoothed: those of the sections. A notice is said as it was written. */
export const sectionParagraphs = (chapter: Opened): string[] =>
  chapter.blocks.slice(firstSection(chapter)).flatMap((block) => (block.type === "paragraph" ? [block.text] : []));

/** A paragraph as it was sent for smoothing, and as it came back. */
export interface Rewording {
  from: string;
  to: string;
}

/** Puts each new wording on the paragraph it was made from. One whose paragraph is gone, or can no longer be told apart, is dropped. */
export function withWording(chapter: ResultsChapter, rewordings: readonly Rewording[]): ResultsChapter {
  const first = firstSection(chapter);
  const now = sectionParagraphs(chapter);
  const used = new Map<string, number>();
  return {
    ...chapter,
    blocks: chapter.blocks.map((block, i) => {
      if (i < first || block.type !== "paragraph") return block;
      const made = rewordings.filter(({ from }) => from === block.text);
      const nth = used.get(block.text) ?? 0;
      used.set(block.text, nth + 1);
      // The same sentence can stand in two sections: the first wording belongs to the first of them.
      return made.length === now.filter((text) => text === block.text).length ? { ...block, text: made[nth].to } : block;
    }),
  };
}
