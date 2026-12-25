// @vitest-environment jsdom

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import type { Reference } from "@/types/citation";

const DOCUMENT: JSONContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "As shown" },
        { type: "citation", attrs: { referenceIds: ["r1"] } },
      ],
    },
    { type: "bibliography" },
  ],
};

const studioDocument = vi.hoisted(() => ({
  document: { id: 7, project_id: null },
  initialContent: null,
  docTitle: "MD Thesis: Results",
  setDocTitle: () => {},
  markUnsaved: () => {},
  saveStatus: "saved",
  lastSavedAt: null,
  isLoading: false,
  error: null,
  handleEditorUpdate: () => {},
  projects: [],
  selectedProjectId: null,
  selectProject: () => {},
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-studio-document", () => ({
  useStudioDocument: () => studioDocument,
}));
vi.mock("@/lib/actions/papers", () => ({
  getProjectPapersForCitation: vi.fn(async () => []),
}));
vi.mock("@/lib/actions/documents", () => ({
  toggleDocumentMark: vi.fn(),
  updateDocumentBlockMarks: vi.fn(async () => {}),
}));
vi.mock("@/lib/actions/user", () => ({
  getUserUsageStats: vi.fn(async () => null),
}));
vi.mock("@/lib/editor/word-counter", () => ({
  countSectionWords: () => ({}),
  getDocumentWordCount: () => 2,
}));
vi.mock("@/components/studio/Workbench", () => ({ Workbench: () => null }));
vi.mock("@/components/studio/SaveIndicator", () => ({
  SaveIndicator: () => null,
}));
vi.mock("@/components/citations/citation-dialog", () => ({
  CitationDialog: () => null,
}));
vi.mock("@/components/editor/KeyboardShortcutsDialog", () => ({
  KeyboardShortcutsDialog: () => null,
}));
vi.mock("@/components/editor/BottomFormattingBar", () => ({
  BottomFormattingBar: () => null,
}));
vi.mock("@/components/editor/tiptap-editor", () => ({
  TiptapEditor: function FakeEditor({
    onEditorReady,
  }: {
    onEditorReady?: (editor: unknown) => void;
  }) {
    useEffect(() => {
      onEditorReady?.({
        isDestroyed: false,
        state: { doc: {} },
        getJSON: () => DOCUMENT,
      });
    }, [onEditorReady]);
    return (
      <div className="ProseMirror">
        <p>As shown</p>
      </div>
    );
  },
}));

import StudioPage from "../page";
import { useReferenceStore } from "@/stores/reference-store";

const reference = (id: string, title: string): Reference => ({
  id,
  documentId: "7",
  type: "article",
  title,
  authors: [{ family: "Rao", given: "Asha" }],
  year: 2024,
  dateAdded: "2026-01-01",
  cslData: { type: "article-journal", title },
});

describe("Studio: Export as Word", () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();
  let downloads: string[];

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(new Uint8Array([1])));
    downloads = [];
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      }
    );

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<StudioPage />));
    act(() =>
      useReferenceStore
        .getState()
        .addReferences([reference("r1", "Cited"), reference("r2", "Uncited")])
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function exportAsWord() {
    const click = async (find: (b: HTMLButtonElement) => boolean) => {
      const button = Array.from(document.querySelectorAll("button")).find(find);
      expect(button).toBeDefined();
      await act(async () => button?.click());
    };
    await click((b) => b.getAttribute("aria-label") === "More actions");
    await click((b) => b.textContent === "Export as Word");
    await act(async () => {
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  it("downloads a file named .docx", async () => {
    await exportAsWord();
    expect(downloads).toEqual(["MD_Thesis__Results.docx"]);
  });

  it("sends the document and the references it cites", async () => {
    await exportAsWord();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/export/docx");
    const body = JSON.parse(String(init.body)) as {
      title: string;
      document: JSONContent;
      references: Reference[];
      citationStyle: string;
    };
    expect(body.title).toBe("MD Thesis: Results");
    expect(body.document).toEqual(DOCUMENT);
    expect(body.references.map((r) => r.title)).toEqual(["Cited"]);
    expect(body.citationStyle).toBe("vancouver");
  });

  it("downloads nothing when the server refuses", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
    await exportAsWord();
    expect(downloads).toEqual([]);
  });
});
