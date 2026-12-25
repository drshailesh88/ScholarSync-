import { NextResponse } from "next/server";
import type { JSONContent } from "@tiptap/core";
import { z } from "zod";
import type { ImageRasterizer } from "@/components/export/docx-images";
import { htmlToTiptap } from "@/components/export/html-to-tiptap";
import { readReference } from "@/components/export/reference-text";
import { docxFileName, studioLayout } from "@/components/export/studio-docx";
import { tiptapToDocx } from "@/components/export/tiptap-to-docx";
import { getCurrentUserId } from "@/lib/auth";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

// ---------------------------------------------------------------------------
// Zod validation schema
// ---------------------------------------------------------------------------

const documentSchema = z.custom<JSONContent>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    (value as JSONContent).type === "doc" &&
    Array.isArray((value as JSONContent).content)
);

const exportDocxSchema = z.object({
  title: z.string().max(500).optional(),
  /** The editor's own document. Preferred: nothing is lost on the way. */
  document: documentSchema.optional(),
  /** The same document as HTML, for callers that have no editor. */
  content: z.string().max(500000).optional(),
  references: z.array(z.unknown()).max(2000).optional(),
  citationStyle: z.string().max(50).optional(),
  /** Ready-formatted reference list, printed as it is. */
  citations: z.array(z.string()).max(1000).optional(),
});

/** Draws SVG, WebP and AVIF pictures as PNG, for versions of Word without them. */
const rasterizeImage: ImageRasterizer = async ({ bytes, mimeType }, size) => {
  const { default: sharp } = await import("sharp");
  const isSvg = mimeType === "image/svg+xml";
  return sharp(bytes, isSvg ? { density: 225 } : {})
    .rotate()
    .resize(size.width, size.height, { fit: "fill" })
    .flatten({ background: "#ffffff" })
    .png()
    .toBuffer();
};

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  const log = logger.withRequestId();

  try {
    // Authentication
    let userId: string;
    try {
      userId = await getCurrentUserId();
    } catch {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    // Rate limiting
    const rateLimitResponse = await checkRateLimit(userId, "export", RATE_LIMITS.export);
    if (rateLimitResponse) return rateLimitResponse;

    // Validate request body
    const rawBody = await req.json();
    const parseResult = exportDocxSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid request data" },
        { status: 400 }
      );
    }

    const { title, document, content, references, citationStyle, citations } =
      parseResult.data;

    if (!document && !content) {
      return NextResponse.json(
        { error: "Content is required" },
        { status: 400 }
      );
    }

    const docTitle = title || "Untitled Document";
    const source = document
      ? { content: document, bibliography: [] }
      : htmlToTiptap(content ?? "");

    const bytes = await tiptapToDocx(source.content, {
      ...studioLayout(docTitle),
      citationStyle,
      references: new Map(
        (references ?? []).flatMap((value) => {
          const reference = readReference(value);
          return reference ? [[reference.id, reference] as const] : [];
        })
      ),
      referenceList: citations?.length
        ? citations.map((entry) => entry.replace(/<[^>]*>/g, ""))
        : source.bibliography,
      // Never fetch an address a document names: it could point inside our network.
      loadImage: async () => null,
      rasterizeImage,
    });

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${docxFileName(docTitle)}"`,
      },
    });
  } catch (error) {
    log.error("DOCX export error", error);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
