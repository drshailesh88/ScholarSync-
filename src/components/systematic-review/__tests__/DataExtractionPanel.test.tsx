// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataExtractionPanel } from "../DataExtractionPanel";

vi.mock("@/components/ui/glass-panel", () => ({
  GlassPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const paper = {
  paperId: 3,
  title: "DAPA-HF",
  abstract: "",
  screeningDecision: "include",
};

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe("DataExtractionPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function extractAll(answer: Response) {
    vi.spyOn(global, "fetch").mockImplementation(async (url, init) => {
      if (init?.method === "POST") return answer;
      if (String(url).includes("/import")) return json({ papers: [paper] });
      if (String(url).includes("paperId=")) return json({ chunks: [{ chunkId: 1 }] });
      return json({}, 404);
    });
    await act(async () => root.render(<DataExtractionPanel projectId={1} />));
    const button = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Extract All")
    );
    await act(async () => button!.click());
  }

  it("says which papers were not read when the whole request fails", async () => {
    await extractAll(json({ error: "Data extraction failed" }, 500));
    expect(container.textContent).toContain('"DAPA-HF" was not read (Data extraction failed)');
  });

  it("copes with a timeout page that is not JSON", async () => {
    const timeout = { ok: false, status: 504, json: async () => JSON.parse("<html>") };
    await extractAll(timeout as unknown as Response);
    expect(container.textContent).toContain('"DAPA-HF" was not read');
  });

  it("shows how much of a paper was read, and conflicting values", async () => {
    await extractAll(
      json({
        papers: [
          {
            ...paper,
            extractions: [
              {
                field: "sample_size",
                value: "4744",
                sourceQuote: "q",
                confidence: 0.9,
                alternatives: [{ value: "4774" }],
              },
            ],
            coverage: { complete: false, totalChars: 100, readChars: 60 },
          },
        ],
      })
    );
    expect(container.textContent).toContain('only 60% of "DAPA-HF" was read');
    expect(container.textContent).toContain("Also found: 4774");
  });
});
