import { test, expect, type Page } from "@playwright/test";
import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { makePlan } from "../src/lib/results-chapter/plan/planLoop";
import type { PlannerInput } from "../src/lib/results-chapter/plan/prompt";
import { navigateTo } from "./helpers/auth";

const QUESTION = "Does iron raise haemoglobin more than placebo in women with anaemia?";

/** A small made-up sheet with names and phone numbers that must never be sent. */
const SHEET = [
  "S.No,Name of patient,Mobile no.,Age (yrs),Sex,Hb (g/dl),Group",
  ...Array.from({ length: 48 }, (_, i) => {
    const hb = (9 + ((i * 13) % 50) / 10 + (i % 2)).toFixed(1);
    return `${i + 1},Testperson Alpha${i},90000${String(10000 + i)},${20 + ((i * 7) % 40)},${i % 5 ? "F" : "female"},${i === 7 ? "nil" : hb},${i % 2 ? "Iron" : "Placebo"}`;
  }),
].join("\n");

async function openWithSheet(page: Page) {
  await page.getByTestId("results-file").setInputFiles({ name: "master-chart.csv", mimeType: "text/csv", buffer: Buffer.from(SHEET) });
  await expect(page.getByText("master-chart.csv", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("What is your study question?").fill(QUESTION);
}

/** Downloads the Word file and reads what is written in it. */
async function takeWordFile(page: Page) {
  await page.getByRole("button", { name: "Get the files" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Word file" }).click();
  const file = await download;
  const xml = await (await JSZip.loadAsync(await readFile(await file.path()))).file("word/document.xml")?.async("string");
  return { name: file.suggestedFilename(), text: (xml ?? "").replace(/<[^>]+>/g, "") };
}

test.describe("Results chapter", () => {
  test.beforeEach(async ({ page }) => {
    await navigateTo(page, "/results");
    // The page is a later module: hidden unless NEXT_PUBLIC_ENABLE_V2_MODULES is on.
    test.skip(!new URL(page.url()).pathname.startsWith("/results"), "The results chapter is not switched on");
    await expect(page.getByRole("heading", { name: "From Master Chart to results chapter" })).toBeVisible({ timeout: 45_000 });
  });

  test("a spreadsheet becomes a chapter, and no patient row is sent", async ({ page }) => {
    const sent: string[] = [];
    page.on("request", (request) => sent.push(request.postData() ?? ""));
    // Without a planner the page makes a simple plan itself.
    await page.route("**/api/results-chapter/plan", (route) => route.fulfill({ status: 503, json: { error: "No planner in tests" } }));

    await openWithSheet(page);
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await expect(page.getByRole("heading", { name: "48 patients" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Removed to protect your patients")).toBeVisible();

    await page.getByRole("button", { name: "Choose the tests" }).click();
    await page.getByRole("button", { name: "Go on with the simple plan" }).click({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Before the tests are run" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByText(/This is a simpler plan, made from the names of your columns/)).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const chapter = page.getByRole("article", { name: "Results chapter" });
    await expect(chapter.getByText("Table 5.1").first()).toBeVisible({ timeout: 45_000 });

    await chapter.getByRole("table").getByRole("button").first().click();
    await expect(page.getByRole("heading", { name: "Behind this number" })).toBeVisible();

    expect(sent.join("\n")).not.toContain("Testperson");
    expect(sent.join("\n")).not.toMatch(/90000\d{5}/);
  });

  test("the Word file downloads", async ({ page }) => {
    await page.getByRole("button", { name: "Try it with a sample sheet" }).click();
    await page.getByRole("button", { name: "Write the results chapter" }).click();
    await page.getByRole("button", { name: "Get the files" }).click({ timeout: 45_000 });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Word file" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.docx$/);
  });

  test("a removed analysis comes back with undo", async ({ page }) => {
    await page.getByRole("button", { name: "Try it with a sample sheet" }).click();
    await page.getByRole("button", { name: "Go step by step" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click();
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByRole("heading", { name: /^6 analyses/ })).toBeVisible();
    await page.getByRole("button", { name: /^Remove "Serum ferritin as a marker/ }).click();
    await expect(page.getByRole("heading", { name: /^5 analyses/ })).toBeVisible();
    await page.getByRole("button", { name: /^Undo/ }).click();
    await expect(page.getByRole("heading", { name: /^6 analyses/ })).toBeVisible();
  });

  test("fits a phone without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Try it with a sample sheet" }).click();
    await page.getByRole("button", { name: "Write the results chapter" }).click();
    await expect(page.getByRole("article", { name: "Results chapter" })).toBeVisible({ timeout: 45_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // A table wider than the phone says so, and a button brings its last column into view.
    const wide = page.locator(".rc-table", { has: page.getByRole("button", { name: /^More columns of/ }) }).first();
    const title = (await wide.locator("figcaption strong").textContent()) ?? "";
    const table = page.locator(".rc-table", { hasText: title }).first();
    const last = table.locator("thead tr").last().locator("th").last();
    const right = async () => ((await last.boundingBox())?.x ?? 0) + ((await last.boundingBox())?.width ?? 0);
    expect(await right()).toBeGreaterThan(390);
    const back = table.getByRole("button", { name: /^Back to the first columns/ });
    for (let i = 0; i < 8 && !(await back.isVisible()); i++) {
      await table.getByRole("button", { name: /^More columns of/ }).click();
      await page.waitForTimeout(100);
    }
    expect(await right()).toBeLessThanOrEqual(390);
  });

  test("asks for what it cannot tell, and an impossible value keeps the chapter provisional", async ({ page }) => {
    await page.route("**/api/results-chapter/plan", (route) => route.fulfill({ status: 503, json: { error: "No planner in tests" } }));
    const rows = ["S No,Age (yrs),Sex,Batch,Q7", ...Array.from({ length: 60 }, (_, i) => `${i + 1},${i === 19 ? 570 : 20 + ((i * 7) % 40)},${i % 3 ? "M" : "F"},${i % 2 ? "P" : "R"},${(9 + ((i * 13) % 50) / 10).toFixed(1)}`)];
    await page.getByTestId("results-file").setInputFiles({ name: "vague.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await page.getByLabel("What is your study question?").fill("Does the new counselling reduce worry?");
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await expect(page.getByRole("heading", { name: "One value cannot be right" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Choose the tests" }).click();

    await page.getByRole("button", { name: "Go on with the simple plan" }).click({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Two things only you can say" })).toBeVisible({ timeout: 30_000 });
    const groups = page.getByRole("group", { name: "Which column holds the groups you want to compare?" });
    const outcome = page.getByRole("group", { name: "Which column is the main outcome?" });
    await expect(groups.getByRole("radio", { checked: true })).toHaveCount(0);
    await groups.getByRole("radio", { name: "Batch" }).check();
    await outcome.getByRole("radio", { name: "Q7" }).check();
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByRole("heading", { name: "Comparison of Q7 by Batch" })).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const chapter = page.getByRole("article", { name: "Results chapter" });
    await expect(chapter.getByText("Provisional: a value in the sheet cannot be right").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText("Age 570 (S No 20, row 21)")).toBeVisible();
    // Under the table itself too: tables are what gets copied into a thesis.
    await expect(chapter.getByText(/^Provisional: a value in the sheet cannot be right: Age 570/).first()).toBeVisible();
    await page.getByRole("button", { name: "Get the files" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Word file" }).click();
    expect((await download).suggestedFilename()).toBe("results-chapter-provisional.docx");

    await page.getByRole("button", { name: /^Chapter/ }).click();
    await page.getByRole("button", { name: "Correct it, leave it out or keep it" }).click();
    await page.getByRole("button", { name: /^Leave out Age 570/ }).click();
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(chapter.getByText("Table 5.1").first()).toBeVisible({ timeout: 45_000 });
    await expect(chapter.getByText(/Provisional/)).toHaveCount(0);
  });

  test("an analysis added by hand reaches the chapter and the Word file", async ({ page }) => {
    await page.route("**/api/results-chapter/plan", (route) => route.fulfill({ status: 503, json: { error: "No planner in tests" } }));
    await openWithSheet(page);
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click();
    await page.getByRole("button", { name: "Go on with the simple plan" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click();
    await page.getByRole("button", { name: "Add an analysis" }).click();
    await page.getByRole("button", { name: /^Relationship between measurements/ }).click();
    await expect(page.getByText("Choose at least 2 columns.")).toBeVisible();
    const measurements = page.getByLabel("Add to Measurements");
    await measurements.selectOption({ label: "Age" });
    await measurements.selectOption({ label: "Hb" });
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const chapter = page.getByRole("article", { name: "Results chapter" });
    await expect(chapter.getByRole("heading", { name: /Relationship between measurements/i }).first()).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Get the files" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Word file" }).click();
    expect((await download).suggestedFilename()).toBe("results-chapter.docx");
  });

  const RESULTS = [
    ["Table 1: Baseline characteristics (n = 7431) seen by Dr. Zubeida Qwertyson"],
    ["Variable", "Iron", "Placebo", "P value"],
    ["Age (years)", "31.47 ± 6.29", "30.93 ± 5.81", "0.7731"],
    ["Zubeida Qwertyson", "98.7654", "87.6543", "0.0123"],
    ["Serum ferritin", "88.71", "31.62", "0.0047"],
    ["Mother's occupation", "12 (41.38)", "9 (33.33)", "0.5317"],
  ];
  const SECRET = /Zubeida|Qwertyson|7431|31\.47|6\.29|98\.7654|88\.71|0\.0047|41\.38|Testperson|90000\d{5}/;

  /** Everything that leaves the page or is written down by it. */
  function listen(page: Page): { sent: string[]; plans: () => { tables?: { source: string; text: string }; draft?: unknown }[] } {
    const sent: string[] = [];
    const plans: string[] = [];
    page.context().on("request", (request) => {
      sent.push(`${request.url()} ${JSON.stringify(request.headers())} ${request.postDataBuffer()?.toString("utf8") ?? ""}`);
      if (request.url().endsWith("/api/results-chapter/plan")) plans.push(request.postData() ?? "");
    });
    page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => sent.push(payload.toString())));
    page.on("console", (message) => sent.push(message.text()));
    return { sent, plans: () => plans.map((p) => JSON.parse(p)) };
  }

  /** Answers as the server would, with a second round once the answers are in. */
  const ROWS = 'Your planned tables have rows for which the sheet has no column: "Serum ferritin". What should be done with them?';
  const answerPlans = (page: Page, tables: { id: string; title: string; analyses: string[]; missing: string[] }[], questions: { id: string; question: string; options: string[]; assumed: string }[]) =>
    page.route("**/api/results-chapter/plan", async (route) => {
      const { profile, answers } = route.request().postDataJSON() as { profile: { columns: { id: string; label: string }[] }; answers?: { question: string; answer: string }[] };
      const id = (label: string) => profile.columns.find((c) => c.label === label)?.id ?? "";
      await route.fulfill({
        json: {
          plan: {
            question: QUESTION,
            design: "rct",
            derivations: [],
            questions: questions.map((q) => { const answer = answers?.find((a) => a.question === q.question)?.answer ?? q.assumed; return { ...q, options: [...new Set([...q.options, answer])], assumed: answer }; }),
            analyses: [
              { id: "baseline", type: "compare_groups", title: "Baseline characteristics by group", group: id("Group"), variables: [id("Age"), id("Sex")], rationale: "It fills your first table." },
              { id: "ex_hb", type: "compare_groups", title: "Haemoglobin by group", group: id("Group"), variables: [id("Hb")], rationale: "It answers the question." },
            ],
          },
          source: "model",
          warnings: [],
          provisional: [],
          tables,
          calls: 1,
        },
      });
    });

  test("pasted tables lose their results and names before anything is sent", async ({ page }) => {
    const { sent, plans } = listen(page);
    await answerPlans(page, [{ id: "T1", title: "Table 1. Baseline characteristics", analyses: ["baseline"], missing: ["Serum ferritin"] }], [
      { id: "planned_rows", question: ROWS, options: ["Leave them out", "They are in the sheet under another name (write which)", "I will add them to the sheet and upload it again"], assumed: "Leave them out" },
    ]);
    await openWithSheet(page);
    await page.getByText("Add the tables you plan to show").click();
    await page.getByRole("radio", { name: "My own empty tables, from the protocol" }).check();
    await page.getByLabel("Paste the tables here").fill(RESULTS.map((r) => r.join("\t")).join("\n"));

    const headings = page.getByRole("list", { name: "Headings of your tables" });
    await expect(headings.getByText("Serum ferritin", { exact: true })).toBeVisible();
    await expect(headings).not.toContainText(SECRET);
    await page.getByText("Words taken out").click();
    await expect(page.getByText(/Qwertyson/).last()).toBeVisible();
    await page.getByRole("button", { name: "Remove the line \"Mother's occupation\"" }).click();
    await expect(headings).not.toContainText("occupation");

    await page.getByRole("button", { name: "Clean the sheet" }).click();
    expect(plans()).toHaveLength(0);
    await page.getByRole("button", { name: "Choose the tests" }).click();
    await page.getByRole("radio", { name: /They are in the sheet under another name/ }).check({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByText("Write which column it is, or choose another answer.")).toBeVisible();
    await page.getByLabel("Which column is it?").fill("Serum ferritin is the column Hb");
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByText("Filled by 1. Baseline characteristics by group")).toBeVisible({ timeout: 30_000 });

    // The same headings go with the first request and with the answers.
    const [first, second] = plans();
    expect(first.tables?.source).toBe("own");
    expect(first.tables?.text).toContain("- Serum ferritin");
    expect(first.tables?.text).not.toContain("occupation");
    expect(second.tables).toEqual(first.tables);
    expect(second.draft).toBeTruthy();

    await page.getByRole("button", { name: /^Run the tests/ }).click();
    await expect(page.getByRole("article", { name: "Results chapter" }).getByText("Table 5.1").first()).toBeVisible({ timeout: 45_000 });
    // Saving sends the chapter to the server; whether it is kept or refused, the pasted text must not be in it.
    await page.getByRole("button", { name: "Get the files" }).click();
    const saving = page.waitForRequest((r) => r.method() === "POST" && (r.postData() ?? "").includes("master-chart.csv"));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await saving;
    expect(sent.join("\n")).not.toMatch(SECRET);
    expect(sent.join("\n")).not.toContain("occupation");
  });

  test("a similar study in Word is a check on the sheet, and its results stay here", async ({ page }) => {
    const { sent, plans } = listen(page);
    await answerPlans(page, [{ id: "T1", title: "Table 1. Baseline characteristics", analyses: ["baseline"], missing: ["Serum ferritin"] }], []);
    const [[title], ...rows] = RESULTS;
    const word = await Packer.toBuffer(new Document({ sections: [{ children: [
      new Paragraph("Zubeida Qwertyson wrote this thesis."),
      new Paragraph(title),
      new Table({ rows: rows.map((r) => new TableRow({ children: r.map((c) => new TableCell({ children: [new Paragraph(c)] })) })) }),
    ] }] }));
    await openWithSheet(page);
    await page.getByText("Add the tables you plan to show").click();
    await page.getByRole("radio", { name: "The tables of a similar thesis or paper" }).check();
    await page.getByTestId("tables-file").setInputFiles({ name: "notes.docx", mimeType: "application/octet-stream", buffer: Buffer.from("not a Word file") });
    await expect(page.getByText(/This is not a Word file/)).toBeVisible();
    await page.getByTestId("tables-file").setInputFiles({ name: "thesis.docx", mimeType: "application/octet-stream", buffer: word });
    await expect(page.getByRole("list", { name: "Headings of your tables" }).getByText("Serum ferritin", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click();
    await expect(page.getByRole("heading", { name: "What the similar study shows" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Your sheet has no column for")).toBeVisible();
    await expect(page.getByText(/Added from it: Haemoglobin by group/)).toBeVisible();
    expect(plans()[0].tables?.source).toBe("example");
    expect(sent.join("\n")).not.toMatch(SECRET);
  });

  test("a blank read as No keeps the chapter provisional until the resident says so", async ({ page }) => {
    const asked: PlannerInput[] = [];
    await page.route("**/api/results-chapter/plan", async (route) => {
      const input = route.request().postDataJSON() as PlannerInput;
      asked.push(input);
      const id = (label: string) => input.profile.columns.find((c) => c.label === label)?.id ?? "";
      const reply = {
        question: QUESTION, design: "rct", questions: [],
        derivations: [{ id: "reacted", label: "Had a reaction", kind: "binary", expression: `if(is_missing(${id("Reaction")}), 0, 1)`, levels: [{ value: 0, label: "No" }, { value: 1, label: "Yes" }] }],
        analyses: [
          { id: "hb", type: "compare_groups", title: "Haemoglobin by group", group: id("Group"), variables: [id("Hb")], rationale: "It answers the question." },
          { id: "safety", type: "compare_groups", title: "Reactions by group", group: id("Group"), variables: ["reacted"], rationale: "Safety matters too." },
        ],
        leftOut: [{ what: "Primary outcome: need for transfusion", why: "The sheet has no column for it." }],
      };
      await route.fulfill({ json: await makePlan(input, async () => JSON.stringify(reply)) });
    });
    const rows = ["Age (yrs),Group,Hb (g/dl),Reaction", ...Array.from({ length: 60 }, (_, i) => `${20 + ((i * 7) % 40)},${i % 2 ? "Iron" : "Placebo"},${(9 + ((i * 13) % 50) / 10).toFixed(1)},${i % 5 === 0 ? "Rash" : ""}`)];
    await page.getByTestId("results-file").setInputFiles({ name: "blanks.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await page.getByLabel("What is your study question?").fill(QUESTION);
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click();

    // Nothing is chosen for the resident.
    await expect(page.getByRole("heading", { name: "What does a blank mean?" })).toBeVisible({ timeout: 30_000 });
    const blank = page.getByRole("group", { name: /^Does a blank in "Reaction" \(48 patients\) mean "No"/ });
    await expect(blank.getByRole("radio", { checked: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Use these" }).click();
    await page.getByRole("button", { name: /^Run the tests/ }).click();

    const chapter = page.getByRole("article", { name: "Results chapter" });
    const mark = "Provisional: please say what a blank means";
    await expect(chapter.getByText("Table 5.2").first()).toBeVisible({ timeout: 45_000 });
    await expect(chapter.getByText(new RegExp(`^${mark}`))).toHaveCount(2);
    await expect(page.getByText(/^The main outcome is not in this chapter/)).toBeVisible();
    const first = await takeWordFile(page);
    expect(first.name).toBe("results-chapter-provisional.docx");
    expect(first.text.split(mark)).toHaveLength(3);

    await page.getByRole("button", { name: /^Chapter/ }).click();
    await page.getByRole("button", { name: "Say what a blank means" }).click();
    await blank.getByRole("radio", { name: "Yes, a blank means that" }).check();
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(chapter.getByText("Table 5.2").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/Provisional/)).toHaveCount(0);
    const second = await takeWordFile(page);
    expect(second.name).toBe("results-chapter.docx");
    expect(second.text).not.toContain("Provisional");
    // Saying "yes" changes no number, so nothing more was asked of the planner.
    expect(asked).toHaveLength(1);
  });

  test("a full plan that takes too long is said plainly, and an answer survives the wait for it", async ({ page }) => {
    const asked: PlannerInput[] = [];
    let late = true;
    await page.route("**/api/results-chapter/plan", async (route) => {
      const input = route.request().postDataJSON() as PlannerInput;
      asked.push(input);
      const id = (label: string) => input.profile.columns.find((c) => c.label === label)?.id ?? "";
      const reply = { question: QUESTION, design: "rct", questions: [], derivations: [], leftOut: [], analyses: [{ id: "hb", type: "compare_groups", title: "Haemoglobin by group, as the Methods say", group: id("Group"), variables: [id("Hb")], rationale: "The Methods ask for it." }] };
      const result = await makePlan(input, async () => {
        if (late) throw new Error("The operation was aborted due to timeout");
        return JSON.stringify(reply);
      });
      await route.fulfill({ json: result });
    });
    await openWithSheet(page);
    await page.getByText("Add the design or your protocol’s methods").click();
    await page.getByLabel("Statistical methods, as written in your protocol").fill("Haemoglobin was compared between the groups with the t test.");
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click();

    await expect(page.getByRole("heading", { name: "The full plan took too long", exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/This is a simpler plan, .* It does not follow your Methods\./)).toBeVisible();
    await page.getByRole("button", { name: "Go on with the simple plan" }).click();
    const outcome = page.getByRole("group", { name: "Which column is the main outcome?" });
    await outcome.getByRole("radio", { name: "Age" }).check();
    await page.getByRole("button", { name: "Use these" }).click();
    await page.getByRole("button", { name: "Try again" }).click();

    // After two tries the work goes on, and says so.
    await expect(page.getByText("The full plan took too long twice", { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(asked[1].answers).toContainEqual({ question: "Which column is the main outcome?", answer: "Age" });
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const chapter = page.getByRole("article", { name: "Results chapter" });
    const mark = "The Methods were not followed";
    await expect(chapter.getByText(mark)).toBeVisible({ timeout: 45_000 });
    expect((await takeWordFile(page)).text).toContain(mark);

    late = false;
    await page.getByRole("button", { name: /^Plan/ }).click();
    await page.getByRole("button", { name: "Ask once more" }).click();
    await expect(page.getByRole("heading", { name: "Haemoglobin by group, as the Methods say" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    await expect(chapter.getByText("as the Methods say").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(mark)).toHaveCount(0);
    expect((await takeWordFile(page)).text).not.toContain(mark);
  });

  test("patients read as headings are shown, and come back when the resident says so", async ({ page }) => {
    // Nothing in rows 2 and 3 says "patient" to a program.
    const rows = ["Code,Age,Sex,SBP,Hb", "first,young,lady,unread,", "second,old,man,unread,", ...Array.from({ length: 20 }, (_, i) => `${i + 11},${30 + i},${i % 2 ? "M" : "F"},${120 + i},${11 + (i % 5) / 10}`)];
    await page.getByTestId("results-file").setInputFiles({ name: "headings.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await page.getByLabel("What is your study question?").fill("Does blood pressure differ by sex?");
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await expect(page.getByRole("heading", { name: /^20 patients/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "3 rows were read as headings" })).toBeVisible();
    await page.getByRole("checkbox", { name: /^Row 2/ }).check();
    await page.getByRole("checkbox", { name: /^Row 3/ }).check();
    await page.getByRole("button", { name: "These rows are patients" }).click();
    await expect(page.getByRole("heading", { name: /^22 patients/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Rows 2 and 3 are counted as patients")).toBeVisible();
    await expect(page.getByRole("heading", { name: /rows were read as headings/ })).toHaveCount(0);
    await page.getByRole("button", { name: "These rows are not patients" }).click();
    await expect(page.getByRole("heading", { name: /^20 patients/ })).toBeVisible({ timeout: 30_000 });
  });

  test("rows left out that look like patients are shown, named in the Word file, and can be put back", async ({ page }) => {
    const rows = ["Case,Age,Sex,Hb,SBP", ...Array.from({ length: 30 }, (_, i) => `P${101 + i},${30 + i},${i % 2 ? "M" : "F"},${10 + (i % 4)},${110 + i}`)];
    // Two patients with a word in place of their number, and a real line of sums.
    rows.push("Mean,44,F,11,128", "Total,51,M,12,131", "Total,,,345,3735");
    await page.getByTestId("results-file").setInputFiles({ name: "left.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await page.getByLabel("What is your study question?").fill("Does haemoglobin differ by sex?");
    await page.route("**/api/results-chapter/plan", (route) => route.fulfill({ status: 503, json: { error: "No planner in tests" } }));
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await expect(page.getByRole("heading", { name: "2 rows that look like patients were left out" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Choose the tests" }).click();
    await page.getByRole("button", { name: "Go on with the simple plan" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click();
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const mark = "2 rows of the sheet look like patients and were left out of this chapter: rows 32 and 33.";
    const chapter = page.getByRole("article", { name: "Results chapter" });
    await expect(chapter.getByText(mark)).toBeVisible({ timeout: 45_000 });
    expect((await takeWordFile(page)).text).toContain(mark);

    await page.getByRole("button", { name: /^Clean/ }).click();
    await page.getByRole("button", { name: "Put these back" }).click();
    await expect(page.getByRole("heading", { name: /^32 patients/ })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Go to the plan" }).click();
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    await expect(chapter.getByText(/records of 32 patients/).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/left out of this chapter/)).toHaveCount(0);
  });

  test("everything that is wrong with a chapter is said first, in one order, and never reworded", async ({ page }) => {
    // Arms in codes nobody has explained, an index that cannot be worked out, and two patients that look like sums.
    const rows = ["Case,Age,Sex,Arm,Hb,SBP", ...Array.from({ length: 30 }, (_, i) => `P${101 + i},${30 + i},${i % 3 ? "M" : "F"},${1 + (i % 2)},${10 + (i % 4)},${110 + i}`), "Mean,44,F,1,11,128", "Total,51,M,2,12,131"];
    await page.route("**/api/results-chapter/plan", async (route) => {
      const input = route.request().postDataJSON() as PlannerInput;
      const id = (label: string) => input.profile.columns.find((c) => c.label === label)?.id ?? "";
      const compare = (title: string, variable: string) => ({ id: variable, type: "compare_groups", title, group: id("Arm"), variables: [variable], rationale: "" });
      const reply = { question: QUESTION, design: "cohort", questions: [], derivations: [{ id: "shock", label: "Shock index", kind: "continuous", expression: `${id("SBP")} / (${id("Age")} - ${id("Age")})` }], leftOut: [], analyses: [compare("Haemoglobin by arm", id("Hb")), compare("Shock index by arm", "shock")] };
      await route.fulfill({ json: await makePlan(input, async () => JSON.stringify(reply)) });
    });
    const reworded: string[] = [];
    await page.route("**/api/results-chapter/polish", async (route) => {
      const { paragraphs } = route.request().postDataJSON() as { paragraphs: string[] };
      reworded.push(...paragraphs);
      await route.fulfill({ json: { paragraphs: paragraphs.map((text) => ({ text: `Reworded. ${text}`, changed: true })) } });
    });
    await page.getByTestId("results-file").setInputFiles({ name: "left.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    await page.getByLabel("What is your study question?").fill("Does haemoglobin differ between the arms?");
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await page.getByRole("button", { name: "Choose the tests" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Run the tests/ }).click();
    const chapter = page.getByRole("article", { name: "Results chapter" });
    await expect(chapter.getByText("This chapter is not complete.")).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: "Smooth the wording" }).click();
    await expect(chapter.getByText(/^Reworded\./).first()).toBeVisible();
    expect(reworded.join("\n")).not.toMatch(/not complete|could not be run|Provisional|Rows left out/);

    await page.getByRole("button", { name: "Get the files" }).click();
    await page.getByLabel("Open with the statistical methods paragraph").check();
    await page.getByRole("button", { name: /^Chapter/ }).click();
    const { text } = await takeWordFile(page);
    const order = ["This chapter is not complete.", "Shock index by arm: ", "Provisional: please confirm the codes.", "Rows left out.", "Statistical analysis", "Study participants", "Reworded."].map((words) => text.indexOf(words));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // Once the resident has said that they are no patients, the note goes and nothing has to be run again.
    await page.getByRole("button", { name: /^Clean/ }).click();
    await page.getByRole("button", { name: "These are not patients" }).click();
    await expect(page.getByRole("heading", { name: /look like patients were left out/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /^30 patients/ })).toBeVisible();
    await page.getByRole("button", { name: /^Chapter/ }).click();
    await expect(chapter.getByText("This chapter is not complete.")).toBeVisible();
    await expect(chapter.getByText(/^Reworded\./).first()).toBeVisible();
    await expect(page.getByText(/Rows left out|has changed since/)).toHaveCount(0);
  });
});
