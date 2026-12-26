/** No patient may vanish into the headings or be left out without a line that says so. */
import { describe, expect, it } from "vitest";
import type { Cell } from "../../types";
import { addCorrection, changeRef, cleanWorkbook, type IngestResult, type Overrides, type ReadWorkbook } from "../index";
import { book, clean, type Sheets } from "./helpers";

const rows = (n: number, f: (i: number) => Cell[]): Cell[][] => Array.from({ length: n }, (_, i) => f(i));
const kept = (r: IngestResult) => r.rowOrigins.map((o) => o.row);
const left = (r: IngestResult) => r.rowsLeftOut.map((o) => o.row);

/** Every filled row is a patient, a heading, or on the list of rows left out. */
function accounted(r: IngestResult, sheets: Sheets | Cell[][]): void {
  for (const s of book(sheets).sheets.filter((x) => r.sheets.includes(x.name))) {
    const full = s.rows.flatMap((row, i) => (row.some((v) => v !== null && v !== "") ? [i + 1] : []));
    const seen = [...r.rowOrigins.flatMap((o) => (o.sheet === s.name ? (o.rows ?? [o.row]) : [])), ...r.headingRows.filter((h) => h.sheet === s.name).map((h) => h.row), ...r.rowsLeftOut.filter((h) => h.sheet === s.name).map((h) => h.row)];
    expect([...seen].sort((a, b) => a - b)).toEqual(full);
  }
}

const LABS = 60;
/** Twelve facts for everyone, then laboratory values that the first `few` patients do not have. */
const wide = (n: number, few: number, serial = false): Cell[][] => [
  [...(serial ? ["S.No"] : ["Group"]), "Age", "Sex", "BMI", "Smoking", "Diabetes", ...Array.from({ length: LABS }, (_, k) => `Lab ${String.fromCharCode(65 + (k % 26))}${k}`)],
  ...rows(n, (i) => [serial ? i + 1 : i < n / 2 ? 0 : 1, 40 + ((i * 7) % 35), 1 + (i % 2), 20.5 + ((i * 13) % 90) / 10, i % 3 ? 0 : 1, i % 4 ? 0 : 1, ...Array.from({ length: LABS }, (_, k) => (i < few ? null : 3.1 + ((i * (k + 3)) % 41) / 10))]),
];

describe("a file with its own column names", () => {
  const statistics = (cells: Cell[][]): ReadWorkbook => ({ fileName: "chart.sav", sheets: [{ name: "SPSS data", rows: cells, meta: { columnInfo: cells[0].map(() => ({})) } }] });
  it("never gives a patient to the headings", () => {
    const r = cleanWorkbook(statistics(wide(40, 4)));
    expect(r.dataset.rows).toHaveLength(40);
    expect(r.dataset.columns.slice(0, 3).map((c) => c.label)).toEqual(["Group", "Age", "Sex"]);
    expect(r.headingRows).toMatchObject([{ row: 1 }]);
    expect(r.changes.some((c) => c.rule === "stacked_headings")).toBe(false);
  });
  it("keeps patients with one value, odd words, or nothing but text", () => {
    const cells = wide(30, 0);
    cells[1] = cells[1].map((_, c) => (c === 1 ? 44 : null));
    cells[2] = cells[2].map((_, c) => (c < 4 ? "refused" : null));
    cells[30] = cells[30].map((_, c) => (c === 0 ? 1 : c === 7 ? "died" : null));
    expect(cleanWorkbook(statistics(cells)).dataset.rows).toHaveLength(30);
  });
  it("names the cases that are blank from end to end", () => {
    const cells = wide(30, 0);
    cells[9] = cells[9].map(() => null);
    const r = cleanWorkbook(statistics(cells));
    expect(r.dataset.rows).toHaveLength(29);
    expect(r.changes.find((c) => c.rule === "empty_rows")?.reason).toContain("Row 10");
  });
});

describe("a first patient with few values", () => {
  it.each([1, 2, 4])("is kept (%i of them)", (few) => {
    const sheet = wide(40, few);
    const r = clean(sheet);
    expect(kept(r)).toEqual(rows(40, (i) => [i + 2]).flat());
    expect(r.dataset.columns[1]).toMatchObject({ label: "Age" });
    accounted(r, sheet);
  });
  it("is kept on the strength of the serial number alone", () => {
    const sheet = wide(40, 0, true);
    sheet[1] = sheet[1].map((v, c) => (c === 0 ? v : null));
    sheet[2] = sheet[2].map((v, c) => (c === 0 ? v : c === 1 ? "refused" : null));
    expect(clean(sheet).dataset.rows).toHaveLength(40);
    const coded = sheet.map((r, i) => (i === 0 ? r : [`P${String(i).padStart(3, "0")}`, ...r.slice(1)]));
    expect(clean(coded).dataset.rows).toHaveLength(40);
  });
  it("is kept under a title, group headings and units", () => {
    const [head, ...body] = wide(30, 2);
    const sheet: Cell[][] = [["Master chart of the study", ...head.slice(1).map(() => null)], head.map((_, c) => (c === 1 ? "Basic facts" : c === 6 ? "Laboratory" : c === 30 ? "Later visits" : null)), head, head.map((_, c) => (c === 1 ? "years" : c === 3 ? "kg/m2" : c >= 6 ? "mg/dl" : null)), ...body];
    const r = clean(sheet);
    expect(kept(r)).toEqual(rows(30, (i) => [i + 5]).flat());
    expect(r.headingRows.map((h) => h.row)).toEqual([2, 3, 4]);
    expect(r.dataset.columns.find((c) => c.id.endsWith("age"))?.unit).toBe("years");
    accounted(r, sheet);
  });
  it.each([1, 2, 5])("is kept below row numbers without a heading, as R writes them (%i values)", (n) => {
    const sheet: Cell[][] = [["", "id", "age", "sex", "hb", "sbp", "dbp", "bmi", "stage", "smoker"], ...rows(30, (i): Cell[] => [i + 1, 200 + i * 3, 30 + ((i * 7) % 40), i % 2 ? "M" : "F", 9 + (i % 6), 110 + (i % 40), 70 + (i % 20), 21 + (i % 9), (i % 4) + 1, i % 2])];
    for (const r of [1, 2]) sheet[r] = sheet[r].map((v, c) => (c <= n ? v : null));
    expect(clean(sheet).dataset.rows).toHaveLength(30);
  });
  it("is kept when another patient has the same few facts", () => {
    const sheet: Cell[][] = [["Age group", "Sex", "Diagnosis", ...Array.from({ length: 12 }, (_, k) => `Score ${k + 1}`)], ...rows(40, (i): Cell[] => [["12-15", "16-19", "20-25"][i % 3], i % 2 ? "M" : "F", i % 4 ? "Leukemia" : "Solid tumor", ...Array.from({ length: 12 }, (_, k) => 10 + ((i * (k + 2)) % 23))])];
    sheet[1] = sheet[1].map((v, c) => (c < 3 ? v : null));
    expect(clean(sheet).dataset.rows).toHaveLength(40);
  });
  it("is kept in a table of nothing but free text", () => {
    const sheet: Cell[][] = [["image", "key", "finding"], ...rows(12, (i) => [`IM-0${i + 10}-01.jpeg`, `im-0${i + 10}`, i < 7 ? `Finding number ${i * 3 + 11} seen` : "Clear"])];
    expect(clean(sheet).dataset.rows).toHaveLength(12);
  });
});

describe("real headings of more than one row", () => {
  const body = rows(20, (i): Cell[] => [i + 1, 30 + i, i % 2 ? "M" : "F", 120 + i, 80 + (i % 9), 11 + (i % 5) / 10]);
  it.each<[string, Cell[][]]>([
    ["group headings above", [["No", "Age", "Sex", "Blood pressure", null, "Hb"], [null, null, null, "Systolic", "Diastolic", null]]],
    ["units below", [["No", "Age", "Sex", "SBP", "DBP", "Hb"], [null, "years", null, "mmHg", "mmHg", "g/dl"]]],
    ["codes below", [["No", "Age", "Sex", "SBP", "DBP", "Hb"], [null, null, "M=Male F=Female", null, null, "0=low 1=high"]]],
    ["days below", [["No", "Age", "Sex", "Pain score", null, null], [null, null, null, 0, 7, 14]]],
  ])("%s stay headings", (_, heads) => {
    const sheet = [...heads, ...body];
    const r = clean(sheet);
    expect(kept(r)).toEqual(body.map((_x, i) => i + 3));
    expect(r.headingRows.map((h) => h.row)).toEqual([1, 2]);
    expect(r.rule("stacked_headings")[0].reason).toContain("1 and 2");
    accounted(r, sheet);
  });
});

describe("the resident can say that a row is a patient", () => {
  const body = rows(20, (i): Cell[] => [i + 11, 30 + i, i % 2 ? "M" : "F", 120 + i, 11 + (i % 5) / 10]);
  // Nothing in these rows says "patient" to a program.
  const sheet: Cell[][] = [["Code", "Age", "Sex", "SBP", "Hb"], ["first", "young", "lady", "unread", null], ["second", "old", "man", "unread", null], ...body];
  it("in the headings, and the column names lose what was joined to them", () => {
    const r = clean(sheet);
    expect(r.headingRows).toMatchObject([{ sheet: "Sheet1", row: 1 }, { row: 2, cells: ["first", "young", "lady", "unread"] }, { row: 3 }]);
    const over = addCorrection({}, { type: "patient_rows", sheet: "Sheet1", rows: [2, 3] });
    const again = clean(sheet, { overrides: over });
    expect(kept(again)).toEqual(rows(22, (i) => [i + 2]).flat());
    expect(again.dataset.columns.map((c) => c.label)).toEqual(["Code", "Age", "Sex", "SBP", "Hb"]);
    expect(again.headingRows.map((h) => h.row)).toEqual([1]);
    accounted(again, sheet);
    const back = addCorrection(over, { type: "not_patient_rows", sheet: "Sheet1", rows: [2, 3] });
    expect(clean(sheet, { overrides: back }).dataset).toEqual(r.dataset);
  });
  it("by undoing the line about the headings", () => {
    const line = clean(sheet).rule("stacked_headings")[0];
    expect(clean(sheet, { overrides: addCorrection({}, { type: "undo", change: changeRef(line) }) }).dataset.rows).toHaveLength(22);
  });
  it("even in the first row, when the sheet has no headings", () => {
    const words: Cell[][] = rows(9, (i) => [`Mr ${"ABCDEFGHI"[i]}`, i % 2 ? "Yes" : "No", i % 3 ? "Male" : "Female"]);
    expect(clean(words, { overrides: addCorrection({}, { type: "patient_rows", sheet: "Sheet1", rows: [1] }) }).dataset.rows).toHaveLength(9);
  });
  it("among the rows left out, and can undo that", () => {
    const more: Cell[][] = [["Ward 5, list of patients seen in outdoor clinic", null, null, null, null], sheet[0], ...body, ["Total", 20, null, 2400, null]];
    const r = clean(more);
    expect(r.rowsLeftOut).toMatchObject([{ sheet: "Sheet1", row: 1, rule: "title_row" }, { row: 23, rule: "summary_row" }]);
    const over = addCorrection({}, { type: "patient_rows", sheet: "Sheet1", rows: [1, 23] });
    const again = clean(more, { overrides: over });
    expect(kept(again)).toEqual([1, ...rows(21, (i) => [i + 3]).flat()]);
    expect(again.dataset.columns.map((c) => c.label)).toEqual(r.dataset.columns.map((c) => c.label));
    const line = again.changes.filter((c) => c.rule === "user_row_kept");
    expect(line.map((c) => c.row)).toEqual([1, 23]);
    const undone: Overrides = addCorrection(over, { type: "undo", change: changeRef(line[0]) });
    expect(kept(clean(more, { overrides: undone }))).toEqual(rows(21, (i) => [i + 3]).flat());
  });
});

describe("the resident can confirm that a row is not a patient", () => {
  const head: Cell[] = ["S.No", "Age", "Sex", "Hb", "SBP"];
  const body = rows(16, (i): Cell[] => [i + 1, 30 + i, i % 2 ? "M" : "F", 10 + (i % 4), 110 + i]);
  const blank: Cell[] = [null, null, null, null, null];
  const sheet: Cell[][] = [head, ...body, blank, [null, 41, "F", null, null]];
  const first = clean(sheet);
  const say = (over: Overrides, type: "patient_rows" | "not_patient_rows", which: number[], name = "Sheet1") => addCorrection(over, { type, sheet: name, rows: which });
  const ids = (n: number) => rows(n, (i) => [`HN${100 + i * 3}`]).flat();
  const two = {
    Master: [["Hospital code", "Age", "Sex", "Stage"], ...ids(12).map((id, i): Cell[] => [id, 40 + i, i % 2 ? "M" : "F", (i % 3) + 1])],
    Labs: [["Hospital code", "Hb", "Creatinine"], ...ids(14).map((id, i): Cell[] => [id, 10 + (i % 4), 0.7 + i / 10])],
  };

  it("which stays out, needs no second look, and is in the log", () => {
    expect(first.rule("note_row")).toMatchObject([{ row: 19, needsReview: true }]);
    const r = clean(sheet, { overrides: say({}, "not_patient_rows", [19]) });
    expect(r.dataset).toEqual(first.dataset);
    expect(left(r)).toEqual([19]);
    expect(r.rule("note_row")).toMatchObject([{ row: 19, needsReview: false }]);
    expect(r.rule("user_row_not_patient")).toMatchObject([{ row: 19, needsReview: false, reason: "You confirmed that row 19 is not a patient." }]);
    accounted(r, sheet);
  });
  it("also on a second sheet, one row at a time", () => {
    const likely = (over: Overrides) => clean(two, { overrides: over }).rowsLeftOut.flatMap((r) => (r.likePatient ? [r.row] : []));
    expect(likely({})).toEqual([14, 15]);
    const one = say({}, "not_patient_rows", [14], "Labs");
    expect(likely(one)).toEqual([15]);
    expect(clean(two, { overrides: one }).rule("not_in_main_sheet")[0].needsReview).toBe(true);
    const both = say(one, "not_patient_rows", [15], "Labs");
    const r = clean(two, { overrides: both });
    expect(likely(both)).toEqual([]);
    expect(r.rowsLeftOut.map((x) => x.row)).toEqual([14, 15]);
    expect(r.dataset.rows).toHaveLength(12);
    expect(r.rule("not_in_main_sheet")[0].needsReview).toBe(false);
    expect(r.rule("user_row_not_patient").map((c) => c.reason)).toEqual(['You confirmed that row 14 of sheet "Labs" is not a patient.', 'You confirmed that row 15 of sheet "Labs" is not a patient.']);
  });
  it("and can change that by undoing it or by calling the row a patient", () => {
    const over = say({}, "not_patient_rows", [19]);
    const line = clean(sheet, { overrides: over }).rule("user_row_not_patient")[0];
    const undone = clean(sheet, { overrides: addCorrection(over, { type: "undo", change: changeRef(line) }) });
    expect(undone.rowsLeftOut).toEqual(first.rowsLeftOut);
    expect(undone.changes).toEqual(first.changes);
    const patient = clean(sheet, { overrides: say(over, "patient_rows", [19]) });
    expect(kept(patient)).toContain(19);
    expect(patient.rule("user_row_not_patient")).toHaveLength(0);
  });
  it("for a second table, once every row of it is confirmed", () => {
    const more: Cell[][] = [head, ...body, blank, ["Test", "Positive", "Negative", "Sum", "Remark"], ["Culture", 49, 22, 71, null]];
    const review = (over: Overrides) => clean(more, { overrides: over }).rule("second_table").map((c) => c.needsReview);
    expect(review({})).toEqual([true]);
    expect(review(say({}, "not_patient_rows", [19]))).toEqual([true]);
    expect(review(say({}, "not_patient_rows", [19, 20]))).toEqual([false]);
  });
  it("for a heading, and never leaves out a patient by it", () => {
    const heads: Cell[][] = [["No", "Age", "Sex", "Pain score", null, null], [null, null, null, 0, 7, 14], ...rows(20, (i): Cell[] => [i + 1, 30 + i, i % 2 ? "M" : "F", 6 + (i % 4), 3 + (i % 4), 1 + (i % 3)])];
    expect(clean(heads).headingRows[1]).toMatchObject({ row: 2, likePatient: true });
    const r = clean(heads, { overrides: say({}, "not_patient_rows", [2, 5]) });
    expect(r.headingRows[1]).toMatchObject({ row: 2, likePatient: false });
    expect(r.rule("stacked_headings")[0].needsReview).toBe(false);
    expect(r.dataset.rows).toHaveLength(20);
    expect(r.rule("user_row_not_patient").map((c) => c.row)).toEqual([2]);
  });
});

describe("rows that look like patients are not taken for something else", () => {
  const head: Cell[] = ["S.No", "Initials", "Age", "Sex", "Diagnosis", "SBP", "Remarks"];
  const patient = (i: number): Cell[] => [i + 1, "ABCDEFGHJKLMNOPQRTUVWXYZ"[i % 24] + "K", 30 + (i % 40), i % 2 ? "M" : "F", i % 3 ? "Asthma" : "COPD", 110 + (i % 30), null];
  it("initials SD, a diagnosis of CV, a gene called MAX", () => {
    const body = rows(30, patient);
    body[28][1] = "SD";
    body[29][1] = "S.E.";
    expect(clean([head, ...body]).dataset.rows).toHaveLength(30);
    const genes: Cell[][] = [["Gene", "Source"], ...rows(30, (i) => [i === 12 ? "MAX" : `GEN${i * 7}`, i % 2 ? "Chembl" : "CTD"])];
    expect(clean(genes).dataset.rows).toHaveLength(30);
  });
  it("a last patient with few values", () => {
    const body = rows(30, patient);
    body[29] = [30, null, null, null, null, null, "Left against advice"];
    expect(clean([head, ...body]).dataset.rows).toHaveLength(30);
    const coded = body.map((r, i): Cell[] => [`P${i + 1}`, ...r.slice(1)]);
    coded[14] = ["P15", null, null, null, null, null, null];
    expect(clean([head, ...coded]).dataset.rows).toHaveLength(30);
  });
  it("patients below a stray table", () => {
    const body = rows(30, patient);
    const sheet: Cell[][] = [head, ...body.slice(0, 15), head.map(() => null), ["Screened", "Excluded", "Agreed", "Refused", "Total seen", null, null], ...body.slice(15)];
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(30);
    expect(left(r)).toEqual([18]);
    accounted(r, sheet);
  });
  it("patients with no symptom, when the first columns were emptied for privacy", () => {
    const sheet: Cell[][] = [["Name", "IP No", "Fever", "Cough", "Rash", "Pain", "Vomiting"], ...rows(24, (i): Cell[] => [null, null, i % 2, i % 3 ? 0 : 1, i % 5 ? 0 : 1, i % 2, i % 7 ? 0 : 1])];
    sheet[5] = [null, null, 0, 0, 0, 0, 0];
    expect(clean(sheet).dataset.rows).toHaveLength(24);
  });
  it("a patient typed twice does not turn the rows above into headings", () => {
    const words = rows(24, (i): Cell[] => [`Village ${"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i]}`, i % 2 ? "Male" : "Female", i % 3 ? "Married" : "Single", i % 4 ? "Hindu" : "Muslim", ["Farmer", "Tailor", "Clerk", "Driver", "Cook"][i % 5]]);
    words[20] = [...words[6]];
    expect(clean([["Place", "Sex", "Marital status", "Religion", "Work"], ...words]).dataset.rows).toHaveLength(24);
  });
});

describe("every row left out is on the list", () => {
  const head: Cell[] = ["S.No", "Age", "Sex", "Hb", "SBP"];
  const body = rows(16, (i): Cell[] => [i + 1, 30 + i, i % 2 ? "M" : "F", 10 + (i % 4), 110 + i]);
  const blank: Cell[] = [null, null, null, null, null];
  it("a second table, row by row", () => {
    const sheet: Cell[][] = [head, ...body, blank, ["Test", "Positive", "Negative", "Sum", "Remark"], ["Culture", 49, 22, 71, null], ["Smear", 1, 163, 164, null], blank, ["Gold standard", "Culture", null, null, null]];
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(16);
    expect(left(r)).toEqual([19, 20, 21, 23]);
    expect(r.rule("second_table")[0].reason).toMatch(/19 to 21 and 23/);
    accounted(r, sheet);
  });
  it("a last line that explains the codes", () => {
    const sheet: Cell[][] = [["S.No", "Age", "ER", "PR"], ...rows(16, (i): Cell[] => [i + 1, 40 + i, i % 2, i % 3 ? 0 : 1]), [null, null, "0 = negative, 1 = positive", "0 = negative, 1 = positive"]];
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(16);
    expect(r.rowsLeftOut).toMatchObject([{ row: 18, rule: "note_row" }]);
  });
  it("formula rows, notes, sums, repeated headings and lines between groups", () => {
    const zeros = rows(9, (): Cell[] => [null, null, null, 0, 0, 0]);
    const wider = [[...head, "DBP"], ...body.map((r, i): Cell[] => [...r, 70 + i])];
    const sheet: Cell[][] = [...wider.slice(0, 9), [...head, "DBP"], ...wider.slice(9), ["Average", 37.5, null, 11.5, 117.5, 77.5], ...zeros];
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(16);
    expect(r.rule("empty_form_row")[0].reason).toContain("20 to 28");
    accounted(r, sheet);
    const groups: Cell[][] = [["CASES", null, null, null, null], head, ...body.slice(0, 8), ["CONTROLS", null, null, null, null], ...body.slice(8), ["Data collected in 2023", null, null, null, null]];
    accounted(clean(groups), groups);
  });
  it("patients of a joined sheet who are not in the main sheet", () => {
    const ids = (n: number) => rows(n, (i) => [`HN${100 + i * 3}`]).flat();
    const a: Cell[][] = [["Hospital code", "Age", "Sex", "Stage"], ...ids(12).map((id, i): Cell[] => [id, 40 + i, i % 2 ? "M" : "F", (i % 3) + 1])];
    const b: Cell[][] = [["Hospital code", "Hb", "Creatinine"], ...ids(14).map((id, i): Cell[] => [id, 10 + (i % 4), 0.7 + i / 10])];
    const r = clean({ Master: a, Labs: b });
    expect(r.dataset.rows).toHaveLength(12);
    expect(r.rowsLeftOut).toMatchObject([{ sheet: "Labs", row: 14 }, { sheet: "Labs", row: 15 }]);
    expect(r.rule("not_in_main_sheet")[0]).toMatchObject({ needsReview: true });
  });
  it("rows the resident left out", () => {
    const sheet = [head, ...body];
    const r = clean(sheet, { overrides: { dropRows: [4] } });
    expect(r.rowsLeftOut).toMatchObject([{ row: 4, rule: "user_row_removed" }]);
    accounted(r, sheet);
  });
});
