import { expect, it } from "vitest";
import type { AnalysisOutput } from "@/lib/results-chapter/types";
import { refusals } from "../chapter-layout";
const refused = (key: string, label: string) => ({ key, result: { status: "refused", label, refusal: "Too few events." } });
it("lists one refused model once", () => {
  const outputs = [{ spec: { title: "Death" }, results: [refused("full", "Cox model"), refused("multi", "Cox model"), refused("age", "Age")] }] as unknown as AnalysisOutput[];
  expect(refusals(outputs).map((r) => r.what)).toEqual(["Cox model", "Age"]);
});
