import { describe, expect, it } from "vitest";
import { addNotices, firstSection, sectionParagraphs, withWording } from "../opening";
import type { ChapterBlock, ResultsChapter } from "../types";

const heading = (text: string): ChapterBlock => ({ type: "heading", level: 1, text });
const says = (text: string): ChapterBlock => ({ type: "paragraph", text });
const chapter = (...blocks: ChapterBlock[]): ResultsChapter => ({ title: "Results", blocks, tables: [], figures: [], methodsParagraph: "", teaching: [], rScript: "x <- 1", warnings: [] });
const texts = ({ blocks }: ResultsChapter) => blocks.map((b) => ("text" in b ? b.text : b.type));

describe("the opening of a chapter", () => {
  it("ends at the first section, with or without the title as a heading", () => {
    expect(firstSection(chapter(says("Not complete"), heading("Participants"), says("90")))).toBe(1);
    expect(firstSection(chapter(heading(" results "), says("Not complete"), heading("Participants")))).toBe(2);
    expect(firstSection(chapter(says("90 patients")))).toBe(0);
  });

  it("takes new notices below those it has, in the order given, and in the script", () => {
    const now = addNotices(chapter(says("Not complete"), heading("Participants")), [{ text: "<b>One</b>", script: "One" }, { text: "Two", script: "Two" }]);
    expect(texts(now)).toEqual(["Not complete", "<b>One</b>", "Two", "Participants"]);
    expect(now.rScript).toBe("# One\n# Two\nx <- 1");
  });

  it("is not among the paragraphs to be reworded", () => {
    expect(sectionParagraphs(chapter(says("Not complete"), says("• Age: refused"), heading("Participants"), says("90"), heading("Outcome"), says("Cured")))).toEqual(["90", "Cured"]);
  });
});

describe("new wording", () => {
  const made = [{ from: "A was 1.", to: "A came to 1." }, { from: "B was 2.", to: "B came to 2." }];

  it("goes on the paragraph it was made from, wherever that now stands", () => {
    expect(texts(withWording(chapter(says("Notice"), heading("H"), says("New."), says("B was 2."), says("A was 1.")), made))).toEqual(["Notice", "H", "New.", "B came to 2.", "A came to 1."]);
  });

  it("is dropped when its paragraph is gone or has changed", () => {
    expect(texts(withWording(chapter(heading("H"), says("A was 3."), says("B was 2.")), made))).toEqual(["H", "A was 3.", "B came to 2."]);
  });

  it("never touches a notice, even one that says the same", () => {
    expect(texts(withWording(chapter(says("A was 1."), heading("H")), made))).toEqual(["A was 1.", "H"]);
  });

  it("keeps two equal paragraphs apart, and leaves both alone when one is gone", () => {
    const twice = [{ from: "None died.", to: "Nobody died of it." }, { from: "None died.", to: "There were no deaths." }];
    expect(texts(withWording(chapter(heading("H"), says("None died."), heading("K"), says("None died.")), twice))).toEqual(["H", "Nobody died of it.", "K", "There were no deaths."]);
    expect(texts(withWording(chapter(heading("K"), says("None died.")), twice))).toEqual(["K", "None died."]);
  });
});
