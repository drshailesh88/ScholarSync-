import { describe, expect, it } from "vitest";
import type { Cell } from "../../types";
import { cleanWorkbook } from "../index";
import { book, clean, column, repeat } from "./helpers";

/** An invented Master Chart with most of the usual trouble in it. */
const nasty: Cell[][] = [
  ["DEPARTMENT OF GENERAL MEDICINE, MASTER CHART", null, null, null, null, null, null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null, null, null, null, null, null, null],
  ["S.No", "Name", "UHID", "Mobile", "Age (yrs)", "Sex", "DOA", "BP", "NYHA class", "Lab values", null, "DM", "Serum creatinine (mg/dl)", "Outcome"],
  [null, null, null, null, null, null, null, null, null, "Hb g/dl", "Ferritin", null, null, null],
  [1, "Ramesh Kumar", 2021001234, 9876543210, "45 yrs", "M", "03/04/2021", "120/80", "II", 10.2, "2140ng", "Y", 0.9, "Discharged"],
  [2, "Sunita Devi", 2021004321, 9876501234, 32, "female", "15/04/2021", "130/90", "III", 9.8, "85ng", "no", "<0.01", "Discharged"],
  [3, "Mohd Ali", 2021007777, 9812345678, "fifty", "male ", "31/02/2021", "90/140", "I", "11,2", "1,890", "+", 1.1, "Expired"],
  [4, "Geeta Rani", 2021003333, 9988776655, 240, "F", "20/05/2021", "110/70", "IV", 12.1, "300ng", "present", "1.4", "discharged"],
  [5, "Suresh Yadav", 2021005555, 9123456780, 61, 1, "21/05/2021", "??", "II", 8.7, "NA", "-", 999, "Discharged"],
  [6, "Anita Sharma", 2021006666, 9345678901, "38yrs", "Female", "22/05/2021", "140/85", "II", 13.4, "412ng", "No", 0.8, "Expired"],
  [7, "Vijay Singh", 2021008888, 9456789012, 55, "m", 44340, "150/95", "III", 10.9, "95ng", "N", 1.2, "Dischrged"],
  [8, "Kavita Patel", 2021009999, 9567890123, 47, "F", "25/05/2021", "118/76", "I", 11.8, "150ng", "Yes", 1.0, "Discharged"],
  [9, "Rajesh Gupta", 2021001111, 9678901234, 66, "Male", "26/05/2021", "160/100", "IV", 9.1, "760ng", "Y", 2.3, "Expired"],
  [10, "Meena Joshi", 2021002222, 9789012345, 29, "F", "27/05/2021", "112/74", "I", 12.6, "44ng", "N", 0.7, "Discharged"],
  ["Mean", null, null, null, 49.2, null, null, null, null, 10.98, null, null, 1.05, null],
  [null, null, null, null, null, null, null, null, null, null, null, null, null, null],
  ["Key: NYHA = New York Heart Association", null, null, null, null, null, null, null, null, null, null, null, null, null],
];

describe("a messy Master Chart from top to bottom", () => {
  const r = clean(nasty);

  it("keeps the ten patients and nothing else", () => {
    expect(r.dataset.rows).toHaveLength(10);
    expect(r.rowOrigins[0].row).toBe(5);
    expect(r.rule("title_row")).toHaveLength(1);
    expect(r.rule("summary_row")[0].row).toBe(15);
  });

  it("removes what identifies a patient and gives a study number", () => {
    expect(r.removedIdentifiers).toEqual(["Name", "UHID", "Mobile"]);
    const all = JSON.stringify([r.dataset, r.changes, r.questions]);
    for (const secret of ["Ramesh", "2021001234", "9876543210", "Meena"]) expect(all).not.toContain(secret);
    expect(r.dataset.columns.filter((c) => c.kind === "id")).toHaveLength(1);
  });

  it("reads numbers, units and limits", () => {
    expect(r.col("age_yrs")).toMatchObject({ kind: "continuous", unit: "years", label: "Age" });
    expect(r.values("age_yrs")).toEqual([45, 32, 50, 240, 61, 38, 55, 47, 66, 29]);
    expect(r.rule("implausible_value")).toEqual([expect.objectContaining({ row: 8, columnId: "age_yrs", before: 240, after: 240, needsReview: true })]);
    const hb = r.dataset.columns.find((c) => /Hb/.test(c.label))!;
    expect(hb).toMatchObject({ kind: "continuous", unit: "g/dL" });
    expect(r.values(hb.id)[2]).toBe(11.2);
    const ferritin = r.dataset.columns.find((c) => /Ferritin/.test(c.label))!;
    expect(ferritin.unit).toBe("ng");
    expect(r.values(ferritin.id).slice(0, 5)).toEqual([2140, 85, 1890, 300, null]);
    const cr = r.dataset.columns.find((c) => /creatinine/.test(c.label))!;
    expect(r.values(cr.id).slice(0, 5)).toEqual([0.9, 0.01, 1.1, 1.4, null]);
    expect(r.rule("below_limit")[0]).toMatchObject({ before: "<0.01", after: 0.01, needsReview: true });
    expect(r.rule("missing_number")[0]).toMatchObject({ before: 999, after: null, needsReview: true });
  });

  it("splits blood pressure and flags the reversed reading without touching it", () => {
    expect(r.values("bp_systolic")).toEqual([120, 130, 90, 110, null, 140, 150, 118, 160, 112]);
    expect(r.values("bp_diastolic")[2]).toBe(140);
    expect(r.rule("diastolic_above_systolic")).toEqual([expect.objectContaining({ row: 7, needsReview: true })]);
  });

  it("merges spellings of the same answer", () => {
    expect(r.col("sex")).toMatchObject({ kind: "binary", missing: 0 });
    expect(r.values("sex")).toEqual(["Male", "Female", "Male", "Female", "Male", "Female", "Male", "Female", "Male", "Female"]);
    expect(r.rule("sex_code")[0]).toMatchObject({ row: 9, needsReview: true });
    expect(r.col("dm").kind).toBe("binary");
    expect(r.labels("dm")).toEqual(["No", "Yes"]);
    expect(r.labels("outcome")).toEqual(["Discharged", "Expired"]);
    expect(r.rule("spelling_merged")).toEqual([expect.objectContaining({ before: "Dischrged", after: "Discharged", needsReview: true })]);
  });

  it("orders NYHA and reads Indian dates, day first", () => {
    expect(r.col("nyha_class").kind).toBe("ordinal");
    expect(r.labels("nyha_class")).toEqual(["I", "II", "III", "IV"]);
    expect(r.col("doa").kind).toBe("date");
    expect(r.values("doa").slice(0, 3)).toEqual(["2021-04-03", "2021-04-15", null]);
    expect(r.values("doa")[6]).toBe("2021-05-24");
    expect(r.rule("impossible_date")).toEqual([expect.objectContaining({ row: 7, before: "31/02/2021", after: null, needsReview: true })]);
  });

  it("gives every change one plain sentence and never repeats a question", () => {
    for (const c of r.changes) expect(c.reason).toMatch(/^.{10,}[.)]$/);
    expect(new Set(r.questions.map((q) => q.id)).size).toBe(r.questions.length);
    expect(r.questions.length).toBeLessThanOrEqual(1);
    for (const q of r.questions) expect(q.assumed).not.toBe("");
  });

  it("does the same every time and leaves the raw file alone", () => {
    const raw = book(nasty);
    const before = JSON.stringify(raw);
    expect(cleanWorkbook(raw)).toEqual(cleanWorkbook(raw));
    expect(JSON.stringify(raw)).toBe(before);
  });
});

describe("numbers", () => {
  const values = (heading: string, cells: Cell[]) => {
    const r = clean(column(heading, cells));
    const c = r.dataset.columns.find((x) => x.id !== "s_no")!;
    return { r, c, v: r.values(c.id) };
  };

  it("feet and inches, words, spaces, trailing units", () => {
    const h = values("Height", [`5'4"`, `5'10"`, 160, 172, 155, `6'`, 168, 150]);
    expect(h.c.unit).toBe("cm");
    expect(h.v).toEqual([162.6, 177.8, 160, 172, 155, 182.9, 168, 150]);
    expect(values("Hospital stay (days)", ["twelve", 3, " 4 ", "5 days", 6, 7, "2 weeks", 9]).v).toEqual([12, 3, 4, 5, 6, 7, 14, 9]);
  });

  it("ages of children in months and days become years when others are in years", () => {
    const { c, v } = values("Age", ["6 months", "2 yrs", 5, 7, "18 months", 3, 9, 11]);
    expect(c.unit).toBe("years");
    expect(v[0]).toBe(0.5);
    expect(v[4]).toBe(1.5);
  });

  it("tells a decimal comma from a thousands comma", () => {
    expect(values("Bilirubin", ["1,2", "0,8", "3,4", "2,25", "1,1", "0,9"]).v).toEqual([1.2, 0.8, 3.4, 2.25, 1.1, 0.9]);
    expect(values("TLC", ["11,200", "8,400", "1,24,000", 9000, 7600, "12,100"]).v).toEqual([11200, 8400, 124000, 9000, 7600, 12100]);
  });

  it("blanks what is not one number, and says so", () => {
    const { r, v } = values("Urea", [20, 31, "20-25", "hemolysed", 40, 28, "nil", 35, 44, 50, 61, 23]);
    expect(v.slice(2, 4)).toEqual([null, null]);
    expect(v[6]).toBeNull();
    for (const rule of ["range_not_number", "not_a_number", "nil_in_numbers"]) expect(r.rule(rule)[0].needsReview).toBe(true);
  });

  it("999 and 99 are missing only where they cannot be real", () => {
    expect(values("Age", [34, 45, 99, 71, 88, 60, 52, 47]).v[2]).toBe(99);
    expect(values("Platelets", [999, 1200, 850, 1500, 999, 700]).v).toEqual([999, 1200, 850, 1500, 999, 700]);
    expect(values("Hb", [11, 12, 999, 9, 10, 13, 14, -99]).v).toEqual([11, 12, null, 9, 10, 13, 14, null]);
  });

  it("keeps an unusual but possible value and flags an impossible one, changing neither", () => {
    const { r, v } = values("Temperature", [98.6, 99, 101, 100.2, 986, 97.9, 104]);
    expect(v[4]).toBe(986);
    expect(r.rule("implausible_value")).toHaveLength(1);
    expect(r.rule("implausible_value")[0].before).toBe(986);
  });

  it("units in different systems are not mixed silently", () => {
    const { r, c, v } = values("Weight", ["60 kg", "7200 g", "55kg", "71 kg", "64 kg", "58 kg"]);
    expect(c.unit).toBe("kg");
    expect(v[1]).toBe(7.2);
    expect(r.rule("unit_converted")).toHaveLength(1);
  });

  it("a date that Excel made out of a range is not turned into a number", () => {
    const { r, v } = values("Duration", [1, 2, "2024-10-05", 4, 6, 3, 2, 8, 9, 5]);
    expect(v[2]).toBeNull();
    expect(r.rule("number_became_date")).toHaveLength(1);
  });
});

describe("missing codes", () => {
  it("blanks the usual ways of writing nothing", () => {
    const cells: Cell[] = ["NA", "-", "?", "??", "not done", "#N/A", ".", "N/A", 1.1, 2.2, 3.3, 4.4, 5.5, 6.6, 7.7, 8.8];
    const r = clean(column("TSH", cells));
    expect(r.col("tsh")).toMatchObject({ kind: "continuous", missing: 8 });
  });
  it("99 among words is missing, and needs a look", () => {
    const r = clean(column("Stage of tumour", [...repeat(["Stage I", "Stage II", "Stage III"], 5), 99]));
    expect(r.values("stage_of_tumour")[15]).toBeNull();
    expect(r.rule("missing_number")[0].needsReview).toBe(true);
  });
  it("- beside + is a negative result, not a blank", () => {
    const r = clean(column("HBsAg", repeat(["+", "-", "-", "-"], 4)));
    expect(r.col("hbsag")).toMatchObject({ kind: "binary", missing: 0 });
    expect(r.labels("hbsag")?.[1]).toMatch(/Positive|Yes/);
  });
});

describe("codes", () => {
  it("asks once for all 0/1 columns, assumes 1 = Yes, and follows the answer", () => {
    const rows: Cell[][] = [["S.No", "HTN", "Smoker", "CAD"], ...Array.from({ length: 20 }, (_, i): Cell[] => [i + 1, i % 2, i % 3 ? 0 : 1, i % 5 ? 0 : 1])];
    const r = clean(rows);
    expect(r.questions.map((q) => q.id)).toEqual(["codes_0_1"]);
    expect(r.col("htn").levels).toEqual([{ value: 0, label: "No" }, { value: 1, label: "Yes" }]);
    const flipped = clean(rows, { overrides: { answers: { codes_0_1: "1 = No, 0 = Yes" } } });
    expect(flipped.questions).toEqual([]);
    expect(flipped.col("htn").levels).toEqual([{ value: 1, label: "No" }, { value: 0, label: "Yes" }]);
  });

  it("asks which sex is which, and says nothing false about 0/1", () => {
    const one = clean(column("Sex", repeat([1, 2, 2], 5)));
    expect(one.questions[0]).toMatchObject({ id: "sex_codes:sex", options: ["1 = Male, 2 = Female", "1 = Female, 2 = Male"] });
    expect(one.questions[0].assumed).toContain("Nothing was assumed");
    expect(one.labels("sex")).toEqual(["code 1", "code 2"]);
    expect(one.unexplainedCodes).toEqual(["sex"]);
    const zero = clean(column("Gender", repeat([0, 1, 1], 5)));
    expect(zero.labels("gender")).toEqual(["code 0", "code 1"]);
  });

  it("reads keys in headings, below the table and on another sheet", () => {
    const data: Cell[][] = [["S.No", "Sex (1=Male, 2=Female)", "Religion", "Smear"], ...Array.from({ length: 18 }, (_, i): Cell[] => [i + 1, (i % 2) + 1, (i % 3) + 1, i % 4 ? 0 : 1])];
    const r = clean({ "Master Chart": [...data, [], ["Religion: 1=Hindu, 2=Muslim, 3=Christian"]], Codes: [["Smear", "0 = Negative", "1 = Positive"]] });
    expect(r.labels("sex")).toEqual(["Male", "Female"]);
    expect(r.labels("religion")).toEqual(["Hindu", "Muslim", "Christian"]);
    expect(r.labels("smear")).toEqual(["Negative", "Positive"]);
    expect(r.questions).toEqual([]);
    expect(r.dataset.rows).toHaveLength(18);
  });

  it("reads a codebook with one code to a line", () => {
    const data: Cell[][] = [["ID", "SD6", "Age"], ...Array.from({ length: 30 }, (_, i): Cell[] => [i + 1, (i % 3) + 1, 30 + i])];
    const r = clean({ Data: data, Codebook: [["Variable", "Label", "Level", "Value", "Value label"], ["SD6", "Marital status", "Nominal", 1, "single"], ["SD6", "Marital status", "Nominal", 2, "married"], ["SD6", "Marital status", "Nominal", 3, "widowed"]] });
    expect(r.labels("sd6")).toEqual(["single", "married", "widowed"]);
    expect(r.col("sd6").label).toBe("Marital status");
  });

  it("counts stay counts; grades are ordinal; ward codes are asked about", () => {
    const rows: Cell[][] = [["S.No", "Number of children", "Grade", "Ward"], ...Array.from({ length: 40 }, (_, i): Cell[] => [i + 1, i % 5, (i % 3) + 1, (i % 4) + 1])];
    const r = clean(rows);
    expect(r.col("number_of_children").kind).toBe("continuous");
    expect(r.col("grade").kind).toBe("ordinal");
    expect(r.col("ward").kind).toBe("nominal");
    expect(r.questions.map((q) => q.id)).toEqual(["codes_many"]);
    expect(r.questions[0].question).toContain("Ward");
    expect(clean(rows, { overrides: { answers: { codes_many: "They are amounts or scores" } } }).col("grade").kind).toBe("ordinal");
  });

  it("a code outside the key is kept and flagged", () => {
    const r = clean(column("Smoking (0=Never, 1=Former, 2=Current)", [...repeat([0, 1, 2], 6), 7]));
    expect(r.rule("code_not_in_key")).toEqual([expect.objectContaining({ row: 20, before: 7, after: 7, needsReview: true })]);
  });
});

describe("categories", () => {
  it("merges case and spacing, asks about doubtful pairs, keeps different things apart", () => {
    const r = clean(column("Diagnosis", [...repeat(["Pneumonia", "pneumonia", "PNEUMONIA ", "Bronchitis"], 6), "Pnuemonia", "Hyperthyroid", "Hyperthyroid", "Hyperthyroid", "Hypothyroid", "Hypothyroid", "Hypothyroid"]));
    expect(r.labels("diagnosis")).toEqual(expect.arrayContaining(["Hyperthyroid", "Hypothyroid"]));
    expect(r.labels("diagnosis")?.filter((l) => /pn/i.test(l)).length).toBeLessThanOrEqual(2);
  });

  it("never merges stages, blood groups or doses that differ by one character", () => {
    const stages = clean(column("Cancer stage", repeat(["IIA", "IIB", "IIIA", "IIIB"], 5)));
    expect(stages.labels("cancer_stage")).toEqual(["IIA", "IIB", "IIIA", "IIIB"]);
    expect(stages.col("cancer_stage").kind).toBe("ordinal");
    const blood = clean(column("Blood group", repeat(["A+", "A-", "B+", "O+", "AB+"], 5)));
    expect(blood.labels("blood_group")).toHaveLength(5);
    expect(blood.col("blood_group").kind).toBe("nominal");
  });

  it("orders words that have an order", () => {
    expect(clean(column("Severity", repeat(["severe", "Mild", "moderate"], 5))).labels("severity")).toEqual(["Mild", "moderate", "severe"]);
    expect(clean(column("Age group", repeat([">60", "20-40", "41-60", "<20"], 5))).labels("age_group")).toEqual(["<20", "20-40", "41-60", ">60"]);
    expect(clean(column("LV function", repeat(["Severe LV dysfunction", "Normal", "Mild LV dysfunction", "Moderate LV dysfunction"], 4))).col("lv_function").kind).toBe("ordinal");
  });

  it("free comments are text, and phone numbers inside them go", () => {
    const words = ["came late", "lost to follow up in may", "wife informed", "call 9876543210 for review", "refused biopsy", "shifted to ICU", "on oxygen", "referred from PHC"];
    const r = clean(column("Remarks", words));
    expect(r.col("remarks").kind).toBe("text");
    expect(JSON.stringify(r)).not.toContain("9876543210");
  });

  it("only yes is typed: blanks are taken as No, but the user is asked", () => {
    const r = clean(column("Vomiting", repeat(["Yes", null, null], 6)));
    expect(r.values("vomiting").slice(0, 3)).toEqual(["Yes", "No", "No"]);
    expect(r.questions[0].id).toBe("blank_means_no");
    const other = clean(column("Vomiting", repeat(["Yes", null, null], 6)), { overrides: { answers: { blank_means_no: "Blank means not known" } } });
    expect(other.values("vomiting")[1]).toBeNull();
  });
});

describe("letters and bands", () => {
  it("Thai calendar years are moved back 543 years and flagged; one odd year is not", () => {
    const r = clean(column("Date of surgery", repeat(["2568-09-04", 244242, "11/09/2568"], 4)));
    expect(r.col("date_of_surgery").kind).toBe("date");
    expect(r.values("date_of_surgery")).toEqual(repeat(["2025-09-04", "2025-09-15", "2025-09-11"], 4));
    expect(r.changes.filter((c) => c.rule === "buddhist_year").every((c) => c.needsReview)).toBe(true);
    const one = clean(column("Date of surgery", [...repeat(["2025-09-04"], 11), "2525-09-05"]));
    expect(one.changes.some((c) => c.rule === "buddhist_year")).toBe(false);
  });
  it("in-hospital death coded 0 and 1 is a yes or no", () => {
    expect(clean(column("In-hospital death", repeat([0, 1, 0, 0], 5))).labels("in_hospital_death")).toEqual(["No", "Yes"]);
  });
  it("headings printed twice under a side table are still the headings", () => {
    const head: Cell[] = ["Centre", "Visit no", "Sex", "Age", "Smoker", "Side"];
    const people = Array.from({ length: 10 }, (_, i): Cell[] => ["A", i, i % 2 ? "M" : "F", 40 + i, "N", "Left"]);
    const none: Cell[] = [null, null, null, null, null, null];
    const r = clean([[null, null, null, "before", "after", null], [null, null, null, 12, 14, null], none, none, head, ...people, head, ...people]);
    expect(r.dataset.columns.map((c) => c.label)).toEqual(expect.arrayContaining(["Sex", "Age", "Smoker"]));
    expect(r.dataset.rows).toHaveLength(20);
  });
  it("amino acids are not yes and no", () => {
    const r = clean(column("Pvmdr1 Y976F", repeat(["Y", "Y", "F"], 8)));
    expect(r.labels("pvmdr1_y976f")?.sort()).toEqual(["F", "Y"]);
  });
  it("bands stay bands and keep their order", () => {
    const r = clean(column("Urine output (24 h)", repeat(["≥1.0 L", "<0.5 L", "0.5-0.99 L"], 8)));
    const c = r.dataset.columns[1];
    expect(c).toMatchObject({ kind: "ordinal", missing: 0 });
    expect(c.levels?.map((l) => l.label)).toEqual(["<0.5 L", "0.5-0.99 L", "≥1.0 L"]);
  });
  it("a stray 1 among Yes, No and Unsure does not turn the words into blanks", () => {
    const r = clean(column("Aware", [...repeat([1], 30), ...repeat(["Yes", "No", "Unsure"], 5)]));
    expect(r.col("aware")).toMatchObject({ kind: "nominal", missing: 0 });
  });
  it("a heading over its own key is the name of the column", () => {
    const r = clean([["Group", null, null], ["A=Drug one", "Age", "Hb"], ["B=Drug two", null, null], ...Array.from({ length: 12 }, (_, i): Cell[] => [i % 2 ? "A" : "B", 30 + i, 9 + i / 5])]);
    expect(r.col("group")).toMatchObject({ kind: "binary", label: "Group" });
    expect(r.labels("group")?.sort()).toEqual(["Drug one", "Drug two"]);
  });
});

describe("identifiers", () => {
  const people = ["Asha Verma", "Ravi Nair", "Leela Pillai", "Imran Khan", "Deepa Rao", "Kiran Shah", "Manoj Das", "Rekha Iyer"];
  const with8 = (heading: string, make: (i: number) => Cell): Cell[][] => [["Age", heading, "Sex"], ...people.map((_, i): Cell[] => [30 + i, make(i), i % 2 ? "M" : "F"])];

  it.each([
    ["Patient Name", (i: number) => people[i]],
    ["Pt", (i: number) => people[i]],
    ["Phone no", (i: number) => 9876543210 + i],
    ["Contact", (i: number) => `98765 4321${i}`],
    ["Aadhaar", (i: number) => `1234 5678 901${i}`],
    ["E-mail", (i: number) => `p${i}@example.com`],
    ["IP No.", (i: number) => `IP/2021/${1000 + i * 37}`],
    ["MRD number", (i: number) => 554433 + i * 91],
    ["Address", (i: number) => `${i + 4}, Gandhi Nagar, Ward ${i}`],
  ] as [string, (i: number) => Cell][])("removes %s", (heading, make) => {
    const r = clean(with8(heading, make));
    expect(r.removedIdentifiers).toEqual([heading]);
    for (let i = 0; i < 8; i++) expect(JSON.stringify([r.dataset, r.changes])).not.toContain(String(make(i)));
    expect(r.rule("identifier_removed")).toHaveLength(1);
  });

  it("works out age from the date of birth, then removes it", () => {
    const rows: Cell[][] = [["DOB", "Date of admission", "Hb"], ...Array.from({ length: 8 }, (_, i): Cell[] => [`1${i}/06/1980`, "15/06/2020", 10 + i])];
    const r = clean(rows);
    expect(r.removedIdentifiers).toEqual(["DOB"]);
    expect(r.values("age")).toEqual([40, 40, 40, 40, 40, 40, 39, 39].map((x, i) => (10 + i <= 15 ? 40 : x)));
    expect(JSON.stringify(r)).not.toContain("1980-06");
  });

  it("rows with the same hospital number share a study number", () => {
    const r = clean([["UHID", "Visit", "Pain score"], ...Array.from({ length: 12 }, (_, i): Cell[] => [700100 + Math.floor(i / 2) * 13, (i % 2) + 1, i % 7])]);
    expect(r.values("study_no")).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });

  it("does not mistake drug, disease or ward names for people", () => {
    const r = clean([["S.No", "Name of drug", "Name of ward"], ...Array.from({ length: 12 }, (_, i): Cell[] => [i + 1, ["Aspirin", "Clopidogrel"][i % 2], ["ICU", "HDU"][i % 2]])]);
    expect(r.removedIdentifiers).toEqual([]);
  });
});

describe("rows and sheets", () => {
  it("cases and controls in two sheets become one table with a Sheet column", () => {
    const part = (from: number): Cell[][] => [["S.No", "Age", "Hb", "BMI"], ...Array.from({ length: 15 }, (_, i): Cell[] => [i + 1, from + i, 9 + ((i * from) % 7) / 7, 20 + ((i * i + from) % 11)])];
    const r = clean({ Cases: part(30), Controls: part(41) });
    expect(r.dataset.rows).toHaveLength(30);
    expect(r.labels("sheet")).toEqual(["Controls", "Cases"]);
    expect(r.questions.map((q) => q.id)).toContain("stack_sheets");
    expect(new Set(r.values("s_no")).size).toBe(30);
  });

  it("a second block with its headings in another order is matched by name", () => {
    const a: Cell[][] = [["Data of the study group", null, null, null, null], ["No", "Age", "Sex", "Hb", "Grade"], ...Array.from({ length: 8 }, (_, i): Cell[] => [i + 1, 30 + i, "M", 9 + i / 10, "II"])];
    const b: Cell[][] = [["Data of the control group", null, null, null, null], ["No", "Hb", "Age", "Sex", null], ...Array.from({ length: 8 }, (_, i): Cell[] => [i + 1, 13 + i / 10, 50 + i, "F", null])];
    const r = clean([...a, ...b]);
    expect(r.dataset.rows).toHaveLength(16);
    expect(r.values("age").slice(8, 10)).toEqual([50, 51]);
    expect(r.values("hb").slice(8, 10)).toEqual([13, 13.1]);
    expect(r.rule("second_headings")).toHaveLength(1);
    expect(r.values("section")[0]).not.toBe(r.values("section")[8]);
  });

  it("flags identical rows and repeated numbers but keeps them", () => {
    const rows: Cell[][] = [["Patient ID", "Age", "Hb", "Urea", "Sodium"], ...Array.from({ length: 12 }, (_, i): Cell[] => [i + 1, 30 + i, 9 + i / 3, 20 + i * 2, 130 + i])];
    rows.push([...rows[3]]);
    const r = clean(rows);
    expect(r.dataset.rows).toHaveLength(13);
    expect(r.rule("duplicate_id")).toEqual([expect.objectContaining({ row: 14, needsReview: true })]);
    expect(r.rule("duplicate_row")).toHaveLength(1);
  });

  it("drops empty columns, repeated headings and a heading with no data", () => {
    const head: Cell[] = ["S.No", "Age", null, "Remarks", "Hb"];
    const r = clean([head, ...Array.from({ length: 6 }, (_, i): Cell[] => [i + 1, 40 + i, null, null, 10 + i]), head, ...Array.from({ length: 6 }, (_, i): Cell[] => [i + 7, 50 + i, null, null, 11 + i])]);
    expect(r.dataset.rows).toHaveLength(12);
    expect(r.dataset.columns.map((c) => c.id)).toEqual(["s_no", "age", "hb"]);
  });

  it("makes ids that R accepts, whatever the heading", () => {
    const heads = ["2nd reading", "%", "Hb (g/dl)", "Hb (g/dl)", "वजन", "if", "TRUE", "a".repeat(120), "β-HCG", "Age  /  Sex"];
    const r = clean([heads, ...Array.from({ length: 9 }, (_, i): Cell[] => heads.map((_, k) => i * 1.37 + k * 0.11 + 1))]);
    const ids = r.dataset.columns.map((c) => c.id);
    expect(ids).toHaveLength(heads.length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(["if", "true", "in", "for", "function", "next"]).not.toContain(id);
    }
    expect(r.col("hb_g_dl_2").label).toBe("Hb (2)");
  });

  it("says so when there is no table", () => {
    expect(() => clean([["only a title"]])).toThrow(/No table of patients/);
    expect(() => clean([])).toThrow(/No table of patients/);
  });
});
