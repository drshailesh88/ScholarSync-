/**
 * Whole-paper data extraction.
 *
 * The pipeline used to stop at 60,000 characters (15,000 for plain text) and
 * drop the rest without telling anyone. These tests use a fake model that can
 * only answer from the text it is shown, so anything that is not sent to the
 * model shows up as a missing value.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const generateObject = vi.fn();
let dbChunks: ChunkInfo[] = [];

vi.mock("ai", () => ({
  generateObject: (args: { prompt: string }) => generateObject(args),
}));
vi.mock("@/lib/ai/models", () => ({ getModel: () => "fake-model" }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => {
          const rows = Promise.resolve([]);
          return Object.assign(rows, {
            orderBy: () => Promise.resolve(dbChunks),
            limit: () => Promise.resolve([{ id: 1 }]),
          });
        },
      }),
    }),
  },
}));

import {
  batchExtractData,
  batchExtractDataWithChunks,
  extractDataFromPaper,
  extractDataFromPaperWithChunks,
  extractDataFromPaperWithCoverage,
  planExtractionWindows,
  type ChunkInfo,
  type ExtractionField,
} from "../data-extraction";

const SCHEMA: ExtractionField[] = [
  { field: "Sample Size", description: "Patients randomised", type: "number" },
  { field: "Deaths", description: "Deaths, treatment arm", type: "number" },
];

/** Filler made of short words, so windows can always end between words. */
function filler(length: number): string {
  return "lorem ipsum ".repeat(Math.ceil(length / 12)).slice(0, length);
}

function chunk(id: number, text: string): ChunkInfo {
  return { chunkId: id, chunkIndex: id - 1, text, sectionType: null, pageNumber: null };
}

/** The part of the prompt that holds paper text. */
function paperText(prompt: string): string {
  return prompt.split(/\nText:\n|FULL TEXT \(chunked\):\n/)[1].split("\n\nEXTRACTION SCHEMA")[0];
}

/** Answers "<field>=<value>" facts found in the text it was sent, null otherwise. */
function answerFromPrompt({ prompt }: { prompt: string }) {
  const text = paperText(prompt);
  const extractions = SCHEMA.map(({ field }) => {
    const hit = text.match(new RegExp(`${field}=(\\d+)(?:@(0\\.\\d+))?`));
    const before = hit ? text.slice(0, hit.index) : text;
    const ids = [...before.matchAll(/CHUNK_ID:(\d+)/g)].map((m) => Number(m[1]));
    return {
      field,
      value: hit ? hit[1] : null,
      sourceQuote: hit ? hit[0] : "not found",
      confidence: hit ? Number(hit[2] ?? 0.9) : 0.95,
      sourceChunkId: ids[ids.length - 1] ?? 0,
    };
  });
  return Promise.resolve({ object: { extractions } });
}

beforeEach(() => {
  generateObject.mockReset();
  generateObject.mockImplementation(answerFromPrompt);
  dbChunks = [];
});

describe("chunked full text", () => {
  it("finds a value that sits beyond the first 60,000 characters", async () => {
    dbChunks = Array.from({ length: 60 }, (_, i) => chunk(i + 1, filler(3000)));
    dbChunks[1].text += " Sample Size=4744";
    dbChunks[55].text += " Deaths=276";

    const { extractions, coverage } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);

    expect(extractions).toEqual([
      expect.objectContaining({ field: "Sample Size", value: "4744", sourceChunkId: 2 }),
      expect.objectContaining({ field: "Deaths", value: "276", sourceChunkId: 56 }),
    ]);
    expect(coverage.complete).toBe(true);
    expect(coverage.unread).toEqual([]);
    expect(coverage.readChars).toBe(coverage.totalChars);
  });

  it("still makes one call, with every chunk intact, for a paper that fits", async () => {
    dbChunks = [chunk(1, filler(30000)), chunk(2, filler(30000))];
    const { coverage } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(generateObject).toHaveBeenCalledTimes(1);
    const prompt = generateObject.mock.calls[0][0].prompt as string;
    expect(prompt).toContain(dbChunks[0].text);
    expect(prompt).toContain(dbChunks[1].text);
    expect(coverage).toMatchObject({ complete: true, windows: 1, failedWindows: 0 });
  });

  it("reads a single chunk that is longer than one window", async () => {
    dbChunks = [chunk(9, `${filler(130000)} Deaths=12`)];
    const { extractions, coverage } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(extractions.find((e) => e.field === "Deaths")).toMatchObject({
      value: "12",
      sourceChunkId: 9,
    });
    expect(coverage.complete).toBe(true);
  });

  it("tells the caller exactly which part was not read when a call fails", async () => {
    dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
    dbChunks[0].text += " Sample Size=100";
    dbChunks[39].text += " BROKEN";
    generateObject.mockImplementation((args: { prompt: string }) =>
      args.prompt.includes("BROKEN")
        ? Promise.reject(new Error("model timeout"))
        : answerFromPrompt(args)
    );

    const { extractions, coverage } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);

    expect(extractions.find((e) => e.field === "Sample Size")?.value).toBe("100");
    expect(coverage.complete).toBe(false);
    expect(coverage.failedWindows).toBe(1);
    expect(coverage.readChars).toBeLessThan(coverage.totalChars);
    const last = coverage.unread[coverage.unread.length - 1];
    expect(last).toMatchObject({ chunkId: 40, end: dbChunks[39].text.length });
    expect(last.reason).toContain("model timeout");
    const missing = coverage.unread.reduce((n, u) => n + u.end - u.start, 0);
    expect(missing).toBe(coverage.totalChars - coverage.readChars);
  });

  it("throws when no part of the paper could be read", async () => {
    dbChunks = [chunk(1, filler(100000))];
    generateObject.mockRejectedValue(new Error("no credit"));
    await expect(extractDataFromPaperWithChunks(SCHEMA, "T", 7)).rejects.toThrow("no credit");
  });

  it("retries a failed window once", async () => {
    dbChunks = [chunk(1, "Deaths=5")];
    generateObject.mockRejectedValueOnce(new Error("blip"));
    const { extractions, coverage } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(extractions.find((e) => e.field === "Deaths")?.value).toBe("5");
    expect(coverage.complete).toBe(true);
  });
});

describe("merging answers from several windows", () => {
  it("keeps the most confident value and reports the other as a conflict", async () => {
    dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
    dbChunks[0].text += " Deaths=30@0.6";
    dbChunks[39].text += " Deaths=31@0.8";
    const { extractions } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    const deaths = extractions.find((e) => e.field === "Deaths");
    expect(deaths).toMatchObject({ value: "31", sourceChunkId: 40 });
    expect(deaths?.alternatives).toEqual([
      expect.objectContaining({ value: "30", sourceChunkId: 1, confidence: 0.6 }),
    ]);
  });

  it.each(["Not reported", "N/A", "not found in this section.", "null", " "])(
    "does not let the words %j from one part hide a value found in another",
    async (placeholder) => {
      dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
      dbChunks[39].text += " Deaths=31@0.8";
      generateObject.mockImplementation(async (args: { prompt: string }) => {
        const { object } = await answerFromPrompt(args);
        return {
          object: {
            extractions: object.extractions.map((e) => ({ ...e, value: e.value ?? placeholder })),
          },
        };
      });
      const { extractions } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
      const deaths = extractions.find((e) => e.field === "Deaths");
      expect(deaths?.value).toBe("31");
      expect(deaths?.alternatives).toBeUndefined();
    }
  );

  it("keeps an answer that says more than 'not reported'", async () => {
    dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
    dbChunks[39].text += " Deaths=31@0.8";
    const partial = "Not reported by arm; 31 in total";
    generateObject.mockImplementation(async (args: { prompt: string }) => {
      const { object } = await answerFromPrompt(args);
      return { object: { extractions: object.extractions.map((e) => ({ ...e, value: e.value ?? partial })) } };
    });
    const { extractions } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(extractions.find((e) => e.field === "Sample Size")?.value).toBe(partial);
    expect(extractions.find((e) => e.field === "Deaths")?.alternatives?.[0].value).toBe("31");
  });

  it("does not report a conflict when windows agree", async () => {
    dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
    dbChunks[0].text += " Deaths=30";
    dbChunks[39].text += " Deaths=30";
    const { extractions } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(extractions.find((e) => e.field === "Deaths")?.alternatives).toBeUndefined();
  });

  it("returns one null row when a field is nowhere in the paper", async () => {
    dbChunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, filler(3000)));
    const { extractions } = await extractDataFromPaperWithChunks(SCHEMA, "T", 7);
    expect(extractions.map((e) => [e.field, e.value])).toEqual([
      ["Sample Size", null],
      ["Deaths", null],
    ]);
  });
});

describe("plain text", () => {
  it("reads past 15,000 characters", async () => {
    const text = `${filler(90000)} Deaths=88 ${filler(500)}`;
    const { extractions, coverage } = await extractDataFromPaperWithCoverage(SCHEMA, "T", text);
    expect(extractions.find((e) => e.field === "Deaths")?.value).toBe("88");
    expect(coverage).toMatchObject({ complete: true, totalChars: text.length });
  });

  it("the array-only function refuses to return a partly read paper", async () => {
    const text = `${filler(30000)} BROKEN`;
    generateObject.mockImplementation((args: { prompt: string }) =>
      args.prompt.includes("BROKEN") ? Promise.reject(new Error("x")) : answerFromPrompt(args)
    );
    await expect(extractDataFromPaper(SCHEMA, "T", text)).rejects.toThrow(/not read/);
  });
});

describe("window planning", () => {
  it("covers every character, overlaps neighbours and respects the limit", () => {
    const chunks = [1, 2, 3, 4, 5, 6, 7].map((id) => chunk(id, filler(id * 701)));
    const max = 3000;
    const windows = planExtractionWindows(chunks, max, 400);
    for (const c of chunks) {
      const seen = new Array(c.text.length).fill(false);
      for (const s of windows.flat().filter((s) => s.chunkId === c.chunkId)) {
        expect(s.text).toBe(c.text.slice(s.start, s.end));
        seen.fill(true, s.start, s.end);
      }
      expect(seen.every(Boolean)).toBe(true);
    }
    for (const w of windows) {
      expect(w.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(max);
    }
  });

  it("keeps a fact whole in at least one window wherever the cut falls", () => {
    const fact = "HR 0.74 (95% CI 0.65 to 0.85)";
    for (let offset = 700; offset < 1100; offset += 7) {
      const text = `${filler(offset)} ${fact} ${filler(2000)}`;
      const windows = planExtractionWindows([chunk(1, text)], 1000, 200);
      expect(windows.some((w) => w.some((s) => s.text.includes(fact)))).toBe(true);
    }
  });

  it("handles text without spaces, and empty input", () => {
    const text = "x".repeat(2500);
    const windows = planExtractionWindows([chunk(1, text)], 1000, 100);
    expect(windows[0][0].start).toBe(0);
    expect(windows[windows.length - 1][0].end).toBe(2500);
    expect(planExtractionWindows([], 1000, 100)).toEqual([]);
  });
});

describe("batches", () => {
  it("says why a paper came back empty and carries coverage for the others", async () => {
    dbChunks = [];
    const [failed] = await batchExtractDataWithChunks(1, "M", SCHEMA, [{ paperId: 3, title: "A" }]);
    expect(failed.extractions).toEqual([]);
    expect(failed.error).toMatch(/No full-text chunks/);

    dbChunks = [chunk(1, "Deaths=4")];
    const [ok] = await batchExtractDataWithChunks(1, "M", SCHEMA, [{ paperId: 3, title: "A" }]);
    expect(ok.error).toBeUndefined();
    expect(ok.coverage?.complete).toBe(true);

    const [plain] = await batchExtractData(1, "M", SCHEMA, [
      { paperId: 3, title: "A", textContent: `${filler(20000)} Deaths=9` },
    ]);
    expect(plain.extractions.find((e) => e.field === "Deaths")?.value).toBe("9");
    expect(plain.coverage?.complete).toBe(true);
  });
});
