import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { calculateCost, getProvider } from "../cost-tracker";
import { resultsChapterModelId } from "@/lib/results-chapter/plan/model";

describe("cost tracker", () => {
  it("prices the results-chapter default model at $4 in and $20 out per million tokens", () => {
    vi.stubEnv("RESULTS_CHAPTER_MODEL", "");
    const model = resultsChapterModelId();
    vi.unstubAllEnvs();
    expect(model).toBe("claude-opus-5-6");
    expect(getProvider(model)).toBe("anthropic");
    expect(calculateCost(model, 1_000_000, 1_000_000)).toBe(24);
    expect(calculateCost(model, 20_000, 12_000)).toBeCloseTo(0.32, 10);
  });

  it("costs an unknown model at nothing instead of failing", () => {
    expect(calculateCost("no-such-model", 1_000, 1_000)).toBe(0);
    expect(getProvider("no-such-model")).toBe("unknown");
  });
});
