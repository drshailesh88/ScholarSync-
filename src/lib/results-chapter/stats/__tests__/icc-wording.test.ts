import { describe, expect, it } from "vitest";
import { icc } from "../agreement";
const base = [4, 7, 9, 12, 15, 21];
const said = (second: number[]) => icc([base, second]).warnings.join(" ");
describe("ICC when nothing is left over", () => {
  it("calls a constant gap between raters a disagreement", () => {
    expect(said(base.map((v) => v + 2))).toContain("differ from each other by the same amount");
  });
  it("says so when the raters gave identical values", () => {
    expect(said(base)).toContain("identical values in every case");
  });
});
