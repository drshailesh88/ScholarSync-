import { describe, expect, it } from "vitest";
import type { Cell } from "../../types";
import { profileDataset, SMALL_CELL } from "../index";
import { clean, repeat } from "./helpers";

const n = 24;
const rows: Cell[][] = [
  ["S.No", "Age (yrs)", "Diagnosis", "NYHA", "DOA", "Remarks", "Name"],
  ...Array.from({ length: n }, (_, i): Cell[] => [
    i + 1,
    30 + i,
    i === 0 ? "Whipple disease" : ["Pneumonia", "Asthma"][i % 2],
    ["I", "II", "III"][i === 5 ? 2 : i % 2],
    `${String((i % 27) + 1).padStart(2, "0")}/05/2021`,
    `came from village number ${i} by bus, ${i * 7} km`,
    `Person ${["Asha", "Ravi", "Leela", "Imran"][i % 4]} Verma${i}`,
  ]),
];

describe("what may be sent to the AI planner", () => {
  const { dataset } = clean(rows);
  const p = profileDataset(dataset);
  const text = JSON.stringify(p);

  it("describes each column", () => {
    expect(p.rows).toBe(n);
    expect(p.columns.map((c) => c.id)).toEqual(dataset.columns.map((c) => c.id));
    expect(p.columns.find((c) => c.id === "age_yrs")).toMatchObject({ kind: "continuous", unit: "years", missing: 0, min: 30, median: 41.5, max: 53 });
    expect(p.columns.find((c) => c.kind === "date")?.years).toEqual([2021, 2021]);
  });

  it("holds no comments, names or rows", () => {
    expect(text).not.toMatch(/village|Verma|2021-05/);
    expect(text).not.toContain("rows\":[");
    const remarks = p.columns.find((c) => c.id === "remarks");
    expect(remarks).toEqual({ id: "remarks", label: "Remarks", kind: "text", missing: 0 });
  });

  it("masks a diagnosis that only one patient has, but keeps a rare NYHA class", () => {
    const dx = p.columns.find((c) => c.id === "diagnosis");
    expect(text).not.toContain("Whipple");
    expect(dx?.hiddenLevels).toEqual({ levels: 1, patients: 1 });
    expect(p.columns.find((c) => c.id === "nyha")?.levels?.find((l) => l.label === "III")).toMatchObject({ count: null });
  });

  it("never gives a count below the limit", () => {
    for (const c of p.columns) for (const l of c.levels ?? []) if (l.count !== null) expect(l.count).toBeGreaterThanOrEqual(SMALL_CELL);
  });

  it("hides numbers and emails typed in a heading", () => {
    const r = clean([["S.No", "Call 9876543210 or dr@example.com", "Hb"], ...repeat(["Yes", "No"], 8).map((v, i): Cell[] => [i + 1, v, 9 + i / 4])]);
    expect(JSON.stringify(profileDataset(r.dataset).columns.map((c) => c.label))).not.toMatch(/9876543210|example\.com/);
    expect(JSON.stringify(profileDataset(r.dataset))).not.toMatch(/9876543210/);
  });
});
