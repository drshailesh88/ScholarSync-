import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  openDocx,
  paragraphWith,
  PNG_DATA_URI,
  runWith,
  textOf,
} from "@/components/export/__tests__/docx-test-utils";

const mockGetCurrentUserId = vi.hoisted(() => vi.fn());
const mockCheckRateLimit = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({ getCurrentUserId: mockGetCurrentUserId }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockCheckRateLimit,
  RATE_LIMITS: { export: { limit: 30, windowSeconds: 3600 } },
}));
vi.mock("@/lib/logger", () => ({
  logger: {
    withRequestId: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }),
  },
}));

import { POST } from "../route";

async function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/export/docx", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

async function exported(body: unknown) {
  const res = await post(body);
  expect(res.status).toBe(200);
  return openDocx(await res.arrayBuffer());
}

describe("POST /api/export/docx", () => {
  beforeEach(() => {
    mockGetCurrentUserId.mockResolvedValue("user-1");
    mockCheckRateLimit.mockResolvedValue(null);
  });

  it("keeps tables as real Word tables", async () => {
    const { xml } = await exported({
      title: "T",
      content:
        '<p>Before</p><div class="tableWrapper"><table class="academic-table"><colgroup><col></colgroup><tbody><tr><th colspan="1" rowspan="1"><p>Variable</p></th><th><p>P</p></th></tr><tr><td><p>Age</p></td><td><p>0.03</p></td></tr></tbody></table></div><p>After</p>',
    });
    expect(xml.match(/<w:tbl>/g)).toHaveLength(1);
    expect(xml.match(/<w:tr>|<w:tr /g)).toHaveLength(2);
    expect(xml.match(/<w:tc>/g)).toHaveLength(4);
    expect(xml).toContain("<w:tblHeader/>");
    expect(xml.indexOf("Before")).toBeLessThan(xml.indexOf("<w:tbl>"));
    expect(xml.indexOf("After")).toBeGreaterThan(xml.indexOf("</w:tbl>"));
  });

  it("embeds images", async () => {
    const { xml, names } = await exported({
      title: "T",
      content: `<p>See figure</p><img src="${PNG_DATA_URI}" alt="Dot">`,
    });
    expect(xml).toContain("<w:drawing>");
    expect(names.some((n) => /^word\/media\/.+\.png$/.test(n))).toBe(true);
  });

  it("numbers ordered lists and bullets unordered ones, restarting each list", async () => {
    const { xml, files } = await exported({
      title: "T",
      content:
        "<ol><li><p>One</p><ul><li><p>Nested</p></li></ul></li><li><p>Two</p></li></ol><p>Gap</p><ol start=\"4\"><li><p>Four</p></li></ol><ul><li><p>Dot</p></li></ul>",
    });
    const format = (text: string) => {
      const p = paragraphWith(xml, text) ?? "";
      const id = p.match(/<w:numId w:val="(\d+)"/)?.[1];
      const level = p.match(/<w:ilvl w:val="(\d+)"/)?.[1];
      const numbering = files["word/numbering.xml"];
      const abstractId = numbering
        .match(new RegExp(`<w:num w:numId="${id}"[^]*?</w:num>`))?.[0]
        .match(/<w:abstractNumId w:val="(\d+)"/)?.[1];
      const lvl = numbering
        .match(new RegExp(`<w:abstractNum w:abstractNumId="${abstractId}"[^]*?</w:abstractNum>`))?.[0]
        .match(new RegExp(`<w:lvl w:ilvl="${level}"[^]*?</w:lvl>`))?.[0];
      return {
        id,
        kind: lvl?.match(/<w:numFmt w:val="(\w+)"/)?.[1],
        start: lvl?.match(/<w:start w:val="(\d+)"/)?.[1],
      };
    };
    expect(format("One").kind).toBe("decimal");
    expect(format("Two")).toEqual(format("One"));
    expect(format("Nested").kind).toBe("bullet");
    expect(format("Four")).toMatchObject({ kind: "decimal", start: "4" });
    expect(format("Four").id).not.toBe(format("One").id);
    expect(format("Dot").kind).toBe("bullet");
  });

  it("keeps superscripts and subscripts, without merging or losing text", async () => {
    const { xml, paragraphs } = await exported({
      title: "T",
      content:
        "<p>BMI 24.1 kg/m<sup>2</sup> and CO<sub>2</sub>, <em>P</em> &lt; 0.001 &plusmn; x&#8315;</p>",
    });
    expect(paragraphs).toContain("BMI 24.1 kg/m2 and CO2, P < 0.001 ± x⁻");
    const runs = Array.from(xml.matchAll(/<w:r>[^]*?<\/w:r>/g), (m) => m[0]);
    const twos = runs.filter((run) => textOf(run) === "2");
    expect(twos).toHaveLength(2);
    expect(twos[0]).toContain('<w:vertAlign w:val="superscript"/>');
    expect(twos[1]).toContain('<w:vertAlign w:val="subscript"/>');
    expect(runWith(xml, "P")).toContain("<w:i/>");
  });

  it("names the file .docx", async () => {
    const res = await post({ title: "My thesis", content: "<p>x</p>" });
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="My_thesis.docx"'
    );
  });

  it("writes the reference list for the citations in an editor document", async () => {
    const reference = (id: string, title: string, family: string) => ({
      id,
      title,
      authors: [{ family, given: "Asha" }],
      year: 2024,
      journal: "Indian Heart J",
      volume: "76",
      pages: "1-9",
    });
    const { xml, paragraphs } = await exported({
      title: "T",
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "As shown" },
              { type: "citation", attrs: { referenceIds: ["b"] } },
              { type: "text", text: " and" },
              { type: "citation", attrs: { referenceIds: ["a", "b"] } },
            ],
          },
          { type: "bibliography" },
        ],
      },
      references: [
        reference("a", "Second cited", "Rao"),
        reference("b", "First cited", "Iyer"),
        reference("c", "Never cited", "Das"),
      ],
    });
    expect(paragraphs).toContain("As shown[1] and[1-2]");
    expect(runWith(xml, "[1-2]")).toContain('w:val="superscript"');
    expect(paragraphs).toContain("References");
    expect(paragraphs).toContain(
      "1. Iyer A. First cited. Indian Heart J. 2024;76:1-9."
    );
    expect(paragraphs).toContain(
      "2. Rao A. Second cited. Indian Heart J. 2024;76:1-9."
    );
    expect(paragraphs.join()).not.toContain("Never cited");
  });

  it("reads citations and the reference list from the editor's live HTML", async () => {
    const { paragraphs, xml } = await exported({
      title: "T",
      content:
        '<p>Shown <span class="react-renderer node-citation" contenteditable="false"><span data-node-view-wrapper="" style="white-space: normal;" class="inline"><span class="inline-flex" data-citation="true">[1]</span><span class="absolute z-50">Iyer (2024)First cited</span></span></span> before.<br class="ProseMirror-trailingBreak"></p><div class="react-renderer node-bibliography" contenteditable="false"><div data-node-view-wrapper=""><div><h2>References</h2><ol class="list-none"><li>1. Iyer A. First cited. 2024.</li></ol></div></div></div>',
    });
    expect(paragraphs).toContain("Shown [1] before.");
    expect(runWith(xml, "[1]")).toContain('w:val="superscript"');
    expect(paragraphs.filter((p) => p === "References")).toHaveLength(1);
    expect(paragraphs).toContain("1. Iyer A. First cited. 2024.");
  });

  it("still accepts plain HTML with a list of citation strings", async () => {
    const { paragraphs } = await exported({
      title: "T",
      content: "Just text\nSecond line",
      citations: ["<i>Rao A.</i> A paper. 2020."],
    });
    expect(paragraphs).toEqual(
      expect.arrayContaining([
        "T",
        "Just text",
        "Second line",
        "References",
        "Rao A. A paper. 2020.",
      ])
    );
  });

  it("does not fetch remote pictures from the server, and says so in the file", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { paragraphs } = await exported({
      title: "T",
      content: '<img src="http://169.254.169.254/latest/meta-data" alt="Scan">',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(paragraphs.join()).toContain("Scan");
    fetchSpy.mockRestore();
  });

  it("rejects signed-out and invalid requests", async () => {
    expect((await post({ title: "T" })).status).toBe(400);
    expect((await post({ title: "T", content: 5 })).status).toBe(400);
    expect((await post({ title: "T", document: { type: "p" } })).status).toBe(400);
    mockGetCurrentUserId.mockRejectedValue(new Error("no"));
    expect((await post({ title: "T", content: "<p>x</p>" })).status).toBe(401);
  });
});
