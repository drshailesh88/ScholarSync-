// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeNMA } from "@/lib/systematic-review/network-meta-analysis";
import { NMAPanel } from "../NMAPanel";

vi.mock("@/components/ui/glass-panel", () => ({
  GlassPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const studies = [
  { studyId: "S1", treatment1: "A", treatment2: "B", effect: 0.2, se: 0.1 },
  { studyId: "S2", treatment1: "B", treatment2: "C", effect: 0.3, se: 0.1 },
];

function json(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response;
}

describe("NMAPanel", () => {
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

  it("shows why studies were refused, and not the result of an earlier run", async () => {
    const message = 'Study "S1" has 3 arms, so all 3 comparisons between them are needed.';
    vi.spyOn(global, "fetch").mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? json({ error: message }, 400)
        : json({ result: computeNMA(studies), studies })
    );
    await act(async () => root.render(<NMAPanel projectId={1} />));
    expect(container.textContent).toContain("NMA League Table");

    const run = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Run NMA")
    );
    await act(async () => run!.click());
    expect(container.textContent).toContain(message);
    expect(container.textContent).not.toContain("NMA League Table");
  });
});
