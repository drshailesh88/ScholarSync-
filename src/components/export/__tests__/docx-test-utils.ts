import JSZip from "jszip";
import { XMLValidator } from "fast-xml-parser";

export interface OpenedDocx {
  /** word/document.xml */
  xml: string;
  files: Record<string, string>;
  names: string[];
  /** Paragraph texts in document order, table cells included. */
  paragraphs: string[];
}

/** Unzip a .docx, check every XML part is well formed and every link resolves. */
export async function openDocx(
  data: Uint8Array | ArrayBuffer
): Promise<OpenedDocx> {
  const zip = await JSZip.loadAsync(data);
  const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  const files: Record<string, string> = {};

  for (const name of names) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    const text = await zip.files[name].async("string");
    const valid = XMLValidator.validate(text);
    if (valid !== true) {
      throw new Error(`${name} is not well formed: ${JSON.stringify(valid)}`);
    }
    files[name] = text;
  }

  const rels = files["word/_rels/document.xml.rels"] ?? "";
  for (const [, target] of rels.matchAll(/Target="(media\/[^"]+)"/g)) {
    if (!names.includes(`word/${target}`)) {
      throw new Error(`Missing picture ${target}`);
    }
  }
  const xml = files["word/document.xml"];
  for (const [, id] of xml.matchAll(/r:(?:embed|id|link)="([^"]+)"/g)) {
    if (!rels.includes(`Id="${id}"`)) throw new Error(`Dangling link ${id}`);
  }

  return {
    xml,
    files,
    names,
    paragraphs: Array.from(
      xml.matchAll(/<w:p[ >](?:(?!<w:p[ >])[^])*?<\/w:p>/g),
      ([paragraph]) => textOf(paragraph)
    ),
  };
}

export function textOf(xml: string): string {
  return Array.from(xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g), (m) => m[1])
    .join("")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** The run (w:r) whose text is exactly `text`. */
export function runWith(xml: string, text: string): string | undefined {
  return Array.from(
    xml.matchAll(/<w:r[ >](?:(?!<w:r[ >])[^])*?<\/w:r>/g),
    (m) => m[0]
  ).find((run) => textOf(run) === text);
}

/** The paragraph (w:p) whose text is exactly `text`. */
export function paragraphWith(xml: string, text: string): string | undefined {
  return Array.from(
    xml.matchAll(/<w:p[ >](?:(?!<w:p[ >])[^])*?<\/w:p>/g),
    (m) => m[0]
  ).find((paragraph) => textOf(paragraph) === text);
}

/** 1x1 PNG. */
export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const PNG_DATA_URI = `data:image/png;base64,${PNG_BASE64}`;
export const PNG_BYTES = Uint8Array.from(Buffer.from(PNG_BASE64, "base64"));
