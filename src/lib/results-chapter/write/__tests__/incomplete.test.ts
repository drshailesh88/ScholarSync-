/** A chapter that lacks part of its plan says so, first of all, on the screen and in Word. */
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { chapterToDocx } from "../../docx";
import { runPlan } from "../../run/runAnalysis";
import { planOf, trial } from "../../run/__tests__/fixtures";
import type { AnalysisSpec, Derivation } from "../../types";
import { writeChapter } from "../chapter";
import { checkProse } from "../prose";

const bad: Derivation = { id: "stage", label: "Stage of disease", kind: "ordinal", expression: 'if(sex == "Man", 1, 2)' };
const table = (id: string, over: object = {}): AnalysisSpec => ({ id, title: `Table ${id}`, type: "compare_groups", group: "arm", variables: ["age", "stage", "sex"], ...over }) as AnalysisSpec;
function write(analyses: AnalysisSpec[]) {
  const plan = planOf(analyses, [bad]);
  const outputs = runPlan(trial(), plan);
  const chapter = writeChapter(trial(), plan, outputs);
  const texts = chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : []));
  for (const text of texts) expect(checkProse(text, outputs).problems, text).toEqual([]);
  return { chapter, texts };
}
const WHY = 'its formula looks for "Man" in "Sex", and that answer is not in the data';

describe("a chapter without part of its plan", () => {
  it("opens with how many analyses are missing, which and why", async () => {
    const { chapter, texts } = write([table("a1"), table("a2", { group: "stage", variables: ["age"] }), table("a3", { group: "stage", variables: ["sex"] })]);
    expect(texts.slice(0, 3)).toEqual([
      "<b>Most of this chapter is missing.</b> 2 of the 3 planned analyses could not be run:",
      `• Table a2: It needs "Stage of disease", which could not be made: ${WHY}.`,
      `• Table a3: It needs "Stage of disease", which could not be made: ${WHY}.`,
    ]);
    expect(chapter.blocks.slice(0, 4).map((b) => b.type)).toEqual(["paragraph", "paragraph", "paragraph", "heading"]);
    const zip = await JSZip.loadAsync(await chapterToDocx(chapter, { rasterizeSvg: async () => new Uint8Array() }));
    const word = (await zip.file("word/document.xml")?.async("string") ?? "").replace(/<[^>]+>/g, "");
    expect(word.indexOf("2 of the 3 planned analyses could not be run")).toBeGreaterThan(-1);
    expect(word.indexOf("2 of the 3 planned")).toBeLessThan(word.indexOf("Study participants"));
  });
  it("says so for a single one, and when nothing is left", () => {
    expect(write([table("a1"), table("a2"), table("a3", { group: "stage" })]).texts[0]).toBe("<b>This chapter is not complete.</b> 1 of the 3 planned analyses could not be run:");
    expect(write([table("a1", { group: "stage" })]).texts[0]).toBe("<b>This chapter has no results.</b> The planned analysis could not be run:");
  });
  it("says nothing when every analysis was run, and names a column left out once with its reason", () => {
    const { chapter, texts } = write([table("a1"), table("a2")]);
    expect(chapter.blocks[0]).toEqual({ type: "heading", level: 1, text: "Study participants" });
    expect(texts.filter((t) => t.includes(WHY))).toHaveLength(1);
    expect(texts.join("\n")).toContain(`"Stage of disease" could not be made and is left out: ${WHY}.`);
    expect(texts.join("\n")).toContain('"Stage of disease" is left out here as well.');
  });
  it("says that a model is not adjusted for the missing column", () => {
    expect(write([{ id: "a1", title: "T", type: "regression", family: "linear", outcome: "after", predictors: ["arm", "stage", "age"] }]).texts.join("\n")).toContain("The results are not adjusted for it.");
  });
});
