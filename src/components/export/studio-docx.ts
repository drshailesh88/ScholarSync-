/**
 * The browser half of the Studio's "Export as Word": gather everything the
 * file needs, then have the server build it.
 */
import type { JSONContent } from "@tiptap/core";
import type { CitationStyleId, Reference } from "@/types/citation";
import {
  decodeDataUri,
  encodeDataUri,
  rasterizeImageInBrowser,
  toEmbeddable,
} from "./docx-images";
import type { ReferenceDetails } from "./reference-text";
import { readReference } from "./reference-text";
import { collectNodes, loadImageInBrowser, type ExportOptions } from "./tiptap-to-docx";

export interface StudioDocxRequest {
  title: string;
  document: JSONContent;
  /** Only the papers the text cites. */
  references: ReferenceDetails[];
  citationStyle: string;
}

/** Hosts refuse larger uploads (4.5 MB on Vercel); those are built here. */
const MAX_POST_BYTES = 4_000_000;

/** How a Studio document is laid out in Word, on the server or here. */
export function studioLayout(title: string): ExportOptions {
  return {
    title,
    showTitle: true,
    runningTitle: title,
    paragraphGap: 10,
    includePageNumbers: true,
    pageSize: "a4",
    headingSizes: [16, 14, 13, 12],
  };
}

export function docxFileName(title: string): string {
  return `${(title.trim() || "Untitled Document").replace(/[^a-zA-Z0-9]/g, "_")}.docx`;
}

export async function buildStudioDocxRequest(input: {
  title: string;
  document: JSONContent;
  references: ReadonlyMap<string, Reference>;
  citationStyle: CitationStyleId;
}): Promise<StudioDocxRequest> {
  const cited = new Set(
    collectNodes(input.document, "citation").flatMap((node) => {
      const ids: unknown = node.attrs?.referenceIds;
      return Array.isArray(ids) ? ids : [];
    })
  );
  return {
    title: input.title,
    document: await withPortableImages(input.document),
    references: [...input.references]
      .filter(([id]) => cited.has(id))
      .flatMap(([, reference]) => readReference(reference) ?? []),
    citationStyle: input.citationStyle,
  };
}

/** Send the request to `url`. Null when the server turns it down. */
export async function fetchStudioDocx(
  url: string,
  request: StudioDocxRequest
): Promise<Blob | null> {
  const body = JSON.stringify(request);
  if (new Blob([body]).size > MAX_POST_BYTES) {
    const { tiptapToDocx } = await import("./tiptap-to-docx");
    const bytes = await tiptapToDocx(request.document, {
      ...studioLayout(request.title),
      citationStyle: request.citationStyle,
      references: new Map(request.references.map((ref) => [ref.id, ref])),
    });
    return new Blob([bytes as BlobPart], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return response.ok ? response.blob() : null;
}

/**
 * The server does not fetch pictures from other sites and has few fonts, so
 * put linked pictures in the document and draw each SVG as a PNG here.
 */
async function withPortableImages(node: JSONContent): Promise<JSONContent> {
  if (node.type === "image") {
    try {
      return { ...node, attrs: { ...node.attrs, ...(await portableImage(node)) } };
    } catch {
      return node; // the Word file will say the picture is missing
    }
  }
  if (!node.content) return node;
  return { ...node, content: await Promise.all(node.content.map(withPortableImages)) };
}

async function portableImage(node: JSONContent): Promise<Record<string, string>> {
  const src: unknown = node.attrs?.src;
  if (typeof src !== "string" || !src) return {};
  const linked = !src.startsWith("data:");
  const picture = linked ? await loadImageInBrowser(src) : decodeDataUri(src);
  if (!picture) return {};

  const image = await toEmbeddable(picture, {
    max: { width: 624, height: 720 },
    rasterize: rasterizeImageInBrowser,
  });
  return {
    ...(linked ? { src: encodeDataUri(picture) } : {}),
    ...(image?.type === "svg"
      ? { pngFallback: encodeDataUri({ bytes: image.fallback, mimeType: "image/png" }) }
      : {}),
  };
}
