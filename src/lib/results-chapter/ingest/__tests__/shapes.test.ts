/** Small made-up sheets with the shape of real ones that were once read wrongly. */
import { describe, expect, it } from "vitest";
import type { Cell } from "../../types";
import { addCorrection, changeRef, type Overrides } from "../index";
import { clean, column, repeat } from "./helpers";

const rows = (n: number, f: (i: number) => Cell[]): Cell[][] => Array.from({ length: n }, (_, i) => f(i));

describe("a stray mark in a column of codes", () => {
  it.each([["1`"], ["1'"], ['1"'], ["1°"], ["1m"], ["1h"], ["1 g"]])("%s is a slip, not a unit", (odd) => {
    const cells: Cell[] = [...repeat<Cell>([1, 2, 1], 10)];
    cells[4] = odd;
    const r = clean(column("URB/RUR", cells));
    expect(r.col("urb_rur")).toMatchObject({ kind: "binary" });
    expect(r.col("urb_rur").unit).toBeUndefined();
    expect(r.values("urb_rur")[4]).toBe(1);
    expect(r.changes.filter((c) => c.columnId === "urb_rur" && c.row === 6)).toMatchObject([{ needsReview: true, before: odd === "1`" ? "1'" : odd }]);
  });
  it("still reads feet where the heading or the other cells say so", () => {
    expect(clean(column("Height", ["5'4\"", "5'", "6'1\"", "5'8\"", "5'2\"", "5'6\""])).values("height")[1]).toBeCloseTo(152.4, 1);
  });
  it("keeps units that many cells carry", () => {
    const r = clean(column("Fever", ["3 days", "5 days", "7 days", "4 days", "10 days", "6 days", "12 days", "9 days"]));
    expect(r.col("fever")).toMatchObject({ kind: "continuous", unit: "days" });
  });
  it("leaves free answers among zeros as they are", () => {
    const odd = ["OCCASIONALLY", "2-3/D-2Y", "10 YEARS", "1/D 25Y", "2Y", "PKT/DAY"];
    const r = clean(column("Frequency", [...repeat<Cell>([0], 30), ...odd]));
    expect(r.col("frequency").kind).not.toBe("continuous");
    expect(r.values("frequency").slice(-6)).toEqual(odd);
  });
});

describe("the patient sheet among sheets of results", () => {
  const patients: Cell[][] = [["Patient ID", "Cohort", "Age", "Sex", "NSE", "Stage"], ...rows(20, (i) => [`S${100 + i}`, i % 2 ? "Discovery" : "Validation", 50 + i, i % 3 ? "Male" : "Female", 12.5 + i * 1.7, i % 2 ? "Limited" : "Extended"])];
  const roc: Cell[][] = [["Cohort", "Marker", "FPR", "TPR", "Threshold"], ...rows(90, (i) => [i % 2 ? "Discovery" : "Validation", i % 2 ? "NSE" : "CEA", i / 90, i / 90, i === 0 ? "inf" : i / 3])];
  const summary: Cell[][] = [["Cohort", "Marker", "AUC"], ["Discovery", "NSE", 0.7], ["Validation", "NSE", 0.8]];
  it("is chosen, and keeps its own headings", () => {
    const r = clean({ S1_patient_level: patients, S4_ROC_coordinates: roc, S5_ROC_summary: summary });
    expect(r.sheets).toEqual(["S1_patient_level"]);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["Patient ID", "Cohort", "Age", "Sex", "NSE", "Stage"]);
  });
  it("takes names from a codebook sheet", () => {
    const short: Cell[][] = [["id", "dm", "nse"], ...rows(20, (i) => [i + 1, i % 2, 12.5 + i * 1.7])];
    const r = clean({ Data: short, Codebook: [["Variable", "Description"], ["id", "Patient number"], ["dm", "Diabetes mellitus"], ["nse", "Neuron specific enolase"]] });
    expect(r.col("dm").label).toBe("Diabetes mellitus");
  });
});

describe("a key stacked under the headings", () => {
  const sheet: Cell[][] = [
    ["①Sex", "②Age", "③Disease", "④Treatment", "⑤Survival (days)"],
    ["Female:1", "≦70 :1", "Gastric ca. :1", "BSC :1", null],
    ["Male   :2", "＞70 :2", "Colon ca. :2", "Palliative chemo. :2", null],
    [null, null, "CUP :3", null, null],
    [null, null, "MMT :4", null, null],
    ...rows(24, (i): Cell[] => [(i % 2) + 1, (i % 3 ? 1 : 0) + 1, (i % 4) + 1, (i % 5 ? 1 : 0) + 1, 20 + i * 13]),
  ];
  it("names the codes and leaves the headings clean", () => {
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(24);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["Sex", "Age", "Disease", "Treatment", "Survival"]);
    expect(r.labels("sex")?.slice().sort()).toEqual(["Female", "Male"]);
    expect(r.labels("age")).toEqual(["≤70", ">70"]);
    expect(r.labels("disease")).toEqual(["Gastric ca.", "Colon ca.", "CUP", "MMT"]);
    expect(r.labels("treatment")).toEqual(["BSC", "Palliative chemo."]);
    expect(r.questions).toEqual([]);
  });
});

describe("few whole numbers", () => {
  it("are categories to ask about, even under a laboratory heading", () => {
    const r = clean([["S.No", "Hb", "Albumin", "Metastases Number"], ...rows(40, (i): Cell[] => [i + 1, i % 3, (i + 1) % 3, i % 3 ? i % 3 : 0])]);
    expect(["hb", "albumin", "metastases_number"].map((c) => r.col(c).kind)).toEqual(["nominal", "nominal", "nominal"]);
    expect(r.questions.map((q) => q.id)).toEqual(["codes_many"]);
  });
  it("are codes under a heading that only mentions months, and counts under Number of", () => {
    const r = clean([["S.No", "HR HRE 2-4 month", "Number of admissions"], ...rows(120, (i): Cell[] => [i + 1, i % 4 ? 1 : 2, i % 9 ? 0 : (i % 2) + 1])]);
    expect(r.col("hr_hre_2_4_month").kind).toBe("binary");
    expect(r.col("number_of_admissions").kind).toBe("continuous");
  });
  it("are scores together in a run rated from 0 to 10", () => {
    const r = clean([["S.No", "Item1", "Item2", "Item3", "Item4"], ...rows(60, (i): Cell[] => [i + 1, i % 11, 3 + (i % 8), 5 + (i % 6), 2 + (i % 7)])]);
    expect(r.dataset.columns.slice(1).map((c) => c.kind)).toEqual(["continuous", "continuous", "continuous", "continuous"]);
  });
  it("are amounts when they run on", () => {
    expect(clean(column("Hb", rows(40, (i) => [8 + (i % 9)]).flat())).col("hb").kind).toBe("continuous");
  });
});

describe("a key below the table under slightly different names", () => {
  const sheet: Cell[][] = [
    ["S No", "Age", "Sex", "Specimen Type", "Observer #1A", "Observer #1B", "TIS-A"],
    ...rows(60, (i): Cell[] => [i + 1, 20 + i, i % 2, i % 4, i % 5, (i * 2) % 5, (i * 3) % 5]),
    [],
    ["Sex:", "Value:"], ["Female", 0], ["Male", 1],
    [],
    ["Fluid Type:", "Value:"], ["Ascitic", 0], ["Pleural", 1], ["Wash", 2], ["Pericardial", 3],
    [],
    ["Observer #1:", "Value:"], ["Non-diagnostic", 0], ["Negative", 1], ["Atypia", 2], ["Suspicious", 3], ["Malignant", 4],
  ];
  const r = clean(sheet);
  it("reaches the columns it names", () => {
    expect(r.col("sex").label).toBe("Sex");
    expect(r.labels("sex")?.slice().sort()).toEqual(["Female", "Male"]);
    expect(r.labels("observer_1a")).toEqual(["Non-diagnostic", "Negative", "Atypia", "Suspicious", "Malignant"]);
    expect(r.labels("observer_1b")).toEqual(r.labels("observer_1a"));
  });
  it("says so where the match is a guess", () => {
    expect(r.labels("specimen_type")).toEqual(["Ascitic", "Pleural", "Wash", "Pericardial"]);
    expect(r.labels("tis_a")).toEqual(r.labels("observer_1a"));
    expect(r.rule("key_guessed").map((c) => [c.columnId, c.needsReview])).toEqual([["specimen_type", true], ["tis_a", true]]);
    expect(r.unexplainedCodes).toEqual(["specimen_type", "tis_a"]);
  });
  it("can be told the guess was wrong", () => {
    const undone = clean(sheet, { overrides: { undo: [changeRef(r.rule("key_guessed")[1])] } });
    expect(undone.labels("tis_a")).toEqual(["0", "1", "2", "3", "4"]);
  });
});

describe("the same patient typed twice", () => {
  /** Vital signs of patient i. */
  const vitals = (i: number): Cell[] => [20 + ((i * 7) % 50), 60 + ((i * 11) % 41), 101 + ((i * 13) % 47), 61 + ((i * 17) % 29), 45 + ((i * 19) % 43), 91 + ((i * 23) % 9), 14 + ((i * 5) % 11), 18 + ((i * 29) % 37), 130 + ((i * 31) % 53)];
  const head: Cell[] = ["Case No", "Age", "HR", "SBP", "DBP", "Weight", "SpO2", "RR", "Urea", "Sodium"];
  const sheet: Cell[][] = [head, ...rows(30, (i) => [i + 1, ...vitals(i)]), [31, ...vitals(4)], [32, ...vitals(9)], [33, ...vitals(12).map((v, k) => (k === 1 ? Number(v) + 1 : v))]];
  it("is flagged and kept", () => {
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(33);
    expect(r.rule("duplicate_row").map((c) => c.row)).toEqual([32, 33]);
    expect(r.rule("similar_row")).toMatchObject([{ row: 34, needsReview: true }]);
    expect(r.rule("similar_row")[0].reason).toContain("row 14 in 8 of 9 measured columns");
  });
  it("is not seen in patients who merely share common values", () => {
    const r = clean([head, ...rows(60, (i) => [i + 1, ...vitals(i % 47).map((v, k) => Number(v) + (i * (k + 1)) % 4)])]);
    expect(r.rule("similar_row")).toEqual([]);
  });
  it("is reduced to the first or last row only when asked", () => {
    let o: Overrides = addCorrection({}, { type: "keep_one", by: "identical", keep: "first" });
    const first = clean(sheet, { overrides: o });
    expect(first.rule("copy_removed").map((c) => c.row)).toEqual([32, 33]);
    expect(first.dataset.rows).toHaveLength(31);
    expect(first.rowOrigins).toHaveLength(31);
    const last = clean(sheet, { overrides: addCorrection({}, { type: "keep_one", by: "identical", keep: "last" }) });
    expect(last.rule("copy_removed").map((c) => c.row)).toEqual([6, 11]);
    o = addCorrection(o, { type: "undo", change: changeRef(first.rule("copy_removed")[0]) });
    expect(clean(sheet, { overrides: o }).rule("copy_removed").map((c) => c.row)).toEqual([33]);
    expect(clean(sheet, { overrides: addCorrection(o, { type: "keep_all" }) }).dataset.rows).toHaveLength(33);
  });
  it("goes by the patient number, also one that was removed", () => {
    const visits: Cell[][] = [["UHID", "Age", "Hb"], ...rows(24, (i): Cell[] => [`IP${5000 + (i >= 20 ? i - 20 : i)}`, 30 + i, 9 + i / 10])];
    const r = clean(visits, { overrides: { keepOne: { by: "id", keep: "last" } } });
    expect(r.removedIdentifiers).toEqual(["UHID"]);
    expect(r.rule("copy_removed").map((c) => c.row)).toEqual([2, 3, 4, 5]);
    expect(r.values("age")).toHaveLength(20);
    const none = clean(column("Age", [30, 41, 52, 28, 39]), { overrides: { keepOne: { by: "id", keep: "first" } } });
    expect(none.rule("no_copies")).toHaveLength(1);
    expect(none.dataset.rows).toHaveLength(5);
  });
});

describe("one row for each visit", () => {
  const weeks = [0, 2, 6];
  const sheet: Cell[][] = [["id", "week", "age", "sex", "BMI (kg/m2)", "stage"], ...rows(30, (i): Cell[] => [Math.floor(i / 3) + 1, weeks[i % 3], 40 + Math.floor(i / 3), Math.floor(i / 3) % 2 ? "M" : "F", 20 + i / 10, i % 3 ? "mild" : "severe"])];
  const wide = "Repeat visits: put each patient on one row, with a column for each visit";
  it("is found and asked about, and nothing is moved unasked", () => {
    const r = clean(sheet);
    expect(r.dataset.rows).toHaveLength(30);
    expect(r.questions).toMatchObject([{ id: "visit_rows", columnId: "id" }]);
    expect(r.questions[0].options).toContain(wide);
    expect(r.questions[0].question).toContain("week 0, week 2 and week 6");
  });
  it("becomes one row for each patient on request", () => {
    const r = clean(sheet, { overrides: { answers: { visit_rows: wide }, rename: { bmi_kg_m2_week_6: "Final BMI" }, setValues: [{ row: 4, columnId: "bmi_kg_m2_week_6", value: "33.3" }], kinds: { stage_week_0: "ordinal" } } });
    expect(r.dataset.rows).toHaveLength(10);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["id", "age", "sex", "BMI, week 0", "BMI, week 2", "Final BMI", "stage, week 0", "stage, week 2", "stage, week 6"]);
    expect(r.values("bmi_kg_m2_week_2").slice(0, 2)).toEqual([20.1, 20.4]);
    expect(r.values("bmi_kg_m2_week_6").slice(0, 2)).toEqual([33.3, 20.5]);
    expect(r.col("stage_week_2").kind).toBe("ordinal");
    expect(r.rowOrigins[1]).toEqual({ sheet: "Sheet1", row: 5, rows: [5, 6, 7] });
    expect(r.rule("one_row_per_patient")).toHaveLength(1);
    expect(r.questions).toEqual([]);
  });
  it("names a visit typed twice and one with no date", () => {
    const messy = sheet.map((r) => [...r]);
    messy[2][1] = 0;
    messy[6][1] = null;
    const r = clean(messy, { overrides: { answers: { visit_rows: wide } } });
    expect(r.rule("visit_twice")).toMatchObject([{ row: 3, needsReview: true }]);
    expect(r.rule("visit_unknown")).toMatchObject([{ row: 7, needsReview: true }]);
    expect(r.dataset.rows).toHaveLength(10);
  });
  it("puts baseline before the numbered visits", () => {
    const named: Cell[][] = [["Patient ID", "Visit", "Pain"], ...rows(24, (i): Cell[] => [Math.floor(i / 3) + 1, ["Month 3", "Baseline", "Month 1"][i % 3], (i * 7) % 11])];
    const r = clean(named, { overrides: { answers: { visit_rows: wide } } });
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["Patient ID", "Pain, Baseline", "Pain, Month 1", "Pain, Month 3"]);
  });
});

describe("a 0/1 column that says the opposite of its own count", () => {
  const sheet = (flip: boolean): Cell[][] => [["S.No", "Metastases Present", "Metastases Number", "Diabetes"], ...rows(36, (i): Cell[] => { const n = i % 2 ? 0 : (i % 3) + 1; return [i + 1, n > 0 === flip ? 0 : 1, n, i % 5 ? 0 : 1]; })];
  const id = "codes_opposite:metastases_present";
  it("is asked about, with the reason", () => {
    const r = clean(sheet(true));
    expect(r.labels("metastases_present")).toEqual(["code 0", "code 1"]);
    const q = r.questions.find((x) => x.id === id);
    expect(q?.question).toContain('1 in 18 of the 18 rows where "Metastases Number" is 0');
    expect(r.questions.find((x) => x.id === "codes_0_1")?.question).not.toContain("Metastases Present");
    expect(r.unexplainedCodes).toContain("metastases_present");
  });
  it("takes the answer", () => {
    const r = clean(sheet(true), { overrides: { answers: { [id]: "1 = No, 0 = Yes" } } });
    expect(r.col("metastases_present").levels).toEqual([{ value: 1, label: "No" }, { value: 0, label: "Yes" }]);
  });
  it("asks once for several columns", () => {
    const two = sheet(true).map((r, i) => [...r, i === 0 ? "Nodes Number" : (r[2] as number), i === 0 ? "Nodes Present" : r[1]]);
    expect(clean(two).questions.map((q) => q.id)).toEqual(["codes_opposite", "codes_0_1", "codes_many"]);
    const told = clean(two, { overrides: { answers: { codes_opposite: "1 = No, 0 = Yes" } } });
    expect(told.labels("nodes_present")).toEqual(["No", "Yes"]);
    expect(told.unexplainedCodes).not.toContain("nodes_present");
  });
  it("is left alone when the two agree", () => {
    expect(clean(sheet(false)).questions.map((q) => q.id)).not.toContain(id);
  });
  it("is seen against a yes/no twin, but not against another category", () => {
    const twin = clean([["S.No", "Diabetes", "Diabetes code"], ...rows(30, (i): Cell[] => [i + 1, i % 3 ? "No" : "Yes", i % 3 ? 1 : 0])]);
    expect(twin.questions.map((q) => q.id)).toContain("codes_opposite:diabetes_code");
    const unsure = clean([["S.No", "HPV is preventable", "HPV is preventable"], ...rows(40, (i): Cell[] => [i + 1, ["Yes", "Yes", "No", "I don't know"][i % 4], i % 4 < 2 ? 0 : 1])]);
    expect(unsure.questions.map((q) => q.id)).toContain("codes_opposite:hpv_is_preventable_2");
    const apart = clean([["S.No", "Survived", "Died"], ...rows(30, (i): Cell[] => [i + 1, i % 3 ? 1 : 0, i % 3 ? "No" : "Yes"])]);
    expect(apart.questions.map((q) => q.id)).toEqual(["codes_0_1"]);
  });
});

describe("a banner over the headings", () => {
  it("is left out of the labels when it only names a part of the form", () => {
    const r = clean([["General information and baseline characteristics", null, null, "Baseline", null, "After 5 min", null], ["Case+A2:S2", "Age", "Type", "HR", "SBP", "HR", "SBP"], ...rows(12, (i): Cell[] => [i + 1, 30 + i, i % 2 ? "A" : "B", 70 + i, 120 + i, 75 + i, 118 + i])]);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["Case", "Age", "Type", "Baseline HR", "Baseline SBP", "After 5 min HR", "After 5 min SBP"]);
  });
  it("keeps a numbered section line out of the headings", () => {
    const r = clean([["S.No", "Age", "Hb"], ["1. Treatment group", null, null], ...rows(8, (i): Cell[] => [i + 1, 30 + i, 9.5 + i]), ["2. Control group", null, null], ...rows(8, (i): Cell[] => [i + 9, 40 + i, 10.5 + i])]);
    expect(r.dataset.columns.slice(0, 3).map((c) => c.label)).toEqual(["S.No", "Age", "Hb"]);
    expect(r.dataset.rows).toHaveLength(16);
  });
});

describe("a key typed beside the patients", () => {
  it("names the one column with those codes", () => {
    const side: Cell[][] = [[1, "Saline"], [2, "Drug A"], [3, "Drug B"]];
    const sheet: Cell[][] = [["sl no", "Age", "GROUP", "Site", null, null], ...rows(30, (i): Cell[] => [i + 1, 30 + i, (i % 3) + 1, i % 2, ...(side[i] ?? [null, null])])];
    const r = clean(sheet);
    expect(r.dataset.columns.map((c) => c.id)).toEqual(["sl_no", "age", "group", "site"]);
    expect(r.labels("group")).toEqual(["Saline", "Drug A", "Drug B"]);
    expect(r.rule("side_key")).toMatchObject([{ needsReview: true }]);
    expect(clean(sheet, { overrides: { undo: [changeRef(r.rule("side_key")[0])] } }).labels("group")).toEqual(["1", "2", "3"]);
  });
});

describe("faults seen in finished chapters", () => {
  it("reads a key that follows a colon in the heading", () => {
    const head = ["No", "Hypertension:2=no,1=yes", "Smoking:3=never,2=ever,1=now", "Education level:3=<=6years;2=6-12;1=>12"];
    const r = clean([head, ...rows(30, (i): Cell[] => [i + 1, (i % 2) + 1, (i % 3) + 1, (i % 3) + 1])]);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(["No", "Hypertension", "Smoking", "Education level"]);
    expect(r.col("hypertension")).toMatchObject({ kind: "binary", levels: [{ value: 2, label: "No" }, { value: 1, label: "Yes" }] });
    expect(r.col("smoking").levels).toHaveLength(3);
    expect(r.col("education_level").levels?.map((l) => l.value)).toEqual([3, 2, 1]);
    expect(r.questions).toEqual([]);
  });
  it.each([[["2nd", "3rd", "1st"], ["1st", "2nd", "3rd"]], [["third line", "first line", "second line"], ["first line", "second line", "third line"]], [["PD", "CR", "SD", "PR"], ["CR", "PR", "SD", "PD"]]])("orders %j", (typed, order) => {
    const r = clean(column("Therapy", repeat<Cell>(typed, 10)));
    expect(r.col("therapy")).toMatchObject({ kind: "ordinal" });
    expect(r.labels("therapy")).toEqual(order);
  });
  it("orders two treatment lines, first before second", () => {
    expect(clean(column("Line", repeat<Cell>(["2nd", "2nd", "1st"], 10))).labels("line")).toEqual(["1st", "2nd"]);
  });
  it("lets the heading name the sex", () => {
    const r = clean(column("Female Gender", repeat<Cell>([1, 0, 1], 10)));
    expect(r.labels("female_gender")).toEqual(["Male", "Female"]);
    expect(r.changes).toContainEqual(expect.objectContaining({ needsReview: true, columnId: "female_gender" }));
    expect(r.questions).toEqual([]);
  });
  it("asks what a blank means beside a lone 1", () => {
    const cells = rows(30, (i) => [i % 6 ? null : 1]).flat();
    const r = clean(column("G4 Thrombocytopenia", cells));
    expect(r.col("g4_thrombocytopenia")).toMatchObject({ kind: "binary", missing: 0 });
    expect(r.questions.map((q) => q.id)).toEqual(["blank_means_no"]);
    const blank = clean(column("G4 Thrombocytopenia", cells), { overrides: { answers: { blank_means_no: "Blank means not known" } } });
    expect(blank.col("g4_thrombocytopenia").missing).toBe(25);
  });
  it("does not take a missing code beside a lone 1 for No", () => {
    const r = clean(column("NS1 antigen", rows(30, (i) => [i % 3 ? 1 : "NA"]).flat()));
    expect(r.col("ns1_antigen").missing).toBe(10);
  });
  it("treats rare grades as categories and flags an age of 0 among adults", () => {
    const r = clean([["No", "Anorexia", "Age"], ...rows(40, (i): Cell[] => [i + 1, i < 7 ? (i % 3) + 1 : null, i === 5 ? 0 : 30 + i])]);
    expect(r.col("anorexia").kind).toBe("nominal");
    expect(r.changes).toContainEqual(expect.objectContaining({ columnId: "age", before: 0, after: 0, needsReview: true }));
  });
  it("reads codes and words parted by a space on a key sheet", () => {
    const data: Cell[][] = [["sujet", "sexe", "groupe"], ...rows(20, (i): Cell[] => [i + 1, (i % 2) + 1, i % 3 ? 1 : 0])];
    const r = clean({ datas: data, legend: [["groupe", "0 patient", "1 témoin", null], ["sexe", "1 homme", "2 femme", null], ["sujet", "numéro du sujet", null, null]] });
    expect(r.col("sexe").label).toBe("sexe");
    expect(r.labels("sexe")).toEqual(["homme", "femme"]);
    expect([...(r.labels("groupe") ?? [])].sort()).toEqual(["patient", "témoin"]);
  });
  it("reads 1(Y)0(N) even when every answer is 0", () => {
    const r = clean(column("AF culture 1(Y)0(N)", repeat<Cell>([0], 20)));
    expect(r.col("af_culture")).toMatchObject({ kind: "binary", levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] });
  });
  it("tells mM from mm", () => {
    const r = clean([["GSH (mM)", "Size (mm)"], ...rows(12, (i): Cell[] => [i * 1.7 + 0.3, i * 2.3 + 1])]);
    expect(r.dataset.columns.map((c) => c.unit)).toEqual(["mM", "mm"]);
  });
  it("orders Japanese age bands, counts months, and keeps 005 as a number for the patient", () => {
    const r = clean([["V1", "Age group", "Month of outcome", "numberepisode"], ...rows(75, (i): Cell[] => [String(i + 5).padStart(3, "0"), ["71〜80", "80〜", "61〜70"][i % 3], i % 25, [1, 1, 1, 2, 3][i % 5]])]);
    expect(r.col("v1").kind).toBe("id");
    expect(r.labels("age_group")).toEqual(["61-70", "71-80", "80〜"]);
    expect(r.col("month_of_outcome").kind).toBe("continuous");
    expect(r.col("numberepisode").kind).toBe("continuous");
  });
});
