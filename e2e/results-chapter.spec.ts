import { test, expect, type Page } from "@playwright/test";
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
    // Without a planner the page makes a basic plan itself.
    await page.route("**/api/results-chapter/plan", (route) => route.fulfill({ status: 503, json: { error: "No planner in tests" } }));

    await openWithSheet(page);
    await page.getByRole("button", { name: "Clean the sheet" }).click();
    await expect(page.getByRole("heading", { name: "48 patients" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Removed to protect your patients")).toBeVisible();

    await page.getByRole("button", { name: "Choose the tests" }).click();
    await expect(page.getByRole("heading", { name: "Before the tests are run" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use these" }).click();
    await expect(page.getByText("A basic plan, made from the column names")).toBeVisible({ timeout: 30_000 });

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
  });
});
