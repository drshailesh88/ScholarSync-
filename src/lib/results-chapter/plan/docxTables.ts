/**
 * Reads the tables of a Word file in the browser, as text with a tab between
 * cells. The result still holds names and numbers: pass it to tableHeadings()
 * and send only what that returns.
 */
import { ByteReader, inflate } from "../ingest/binary";
import { IngestError, LIMITS } from "../ingest/meta";
import { isTableTitle } from "./tableHeadings";

const DOCUMENT = "word/document.xml";
const MAX_XML = 80 * 1024 * 1024;

export async function docxTables(file: ArrayBuffer): Promise<string> {
  if (file.byteLength > LIMITS.fileBytes) throw new IngestError("too_large", "This Word file is too large. Copy only its tables and paste them instead.");
  const text = tablesOf(new TextDecoder().decode(await part(file, DOCUMENT)));
  if (text === "") throw new IngestError("empty", "No tables were found in this Word file.");
  return text;
}

/** One part of a zip file, unpacked with a limit on its size. */
async function part(file: ArrayBuffer, wanted: string): Promise<Uint8Array> {
  const r = new ByteReader(file);
  const notWord = new IngestError("unsupported", "This is not a Word file of the .docx kind. Open it in Word, save it as .docx and try again, or paste the tables.");
  let end = file.byteLength - 22;
  const stop = Math.max(0, end - 65_536);
  while (end >= stop && r.view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < stop || end < 0) throw notWord;
  r.pos = end + 10;
  const entries = r.u16();
  r.skip(4);
  r.seek(r.u32());
  for (let i = 0; i < entries; i += 1) {
    if (r.u32() !== 0x02014b50) throw notWord;
    r.skip(6);
    const method = r.u16();
    r.skip(8);
    const packed = r.u32();
    r.skip(4);
    const nameLength = r.u16();
    const more = r.u16() + r.u16();
    r.skip(8);
    const at = r.u32();
    const name = new TextDecoder().decode(r.raw(nameLength));
    r.skip(more);
    if (name !== wanted) continue;
    r.seek(at + 26);
    r.skip(r.u16() + r.u16());
    const bytes = r.raw(packed);
    if (method === 0) return bytes;
    if (method !== 8) throw notWord;
    try {
      return (await inflate(bytes, "deflate-raw", MAX_XML, true)).bytes;
    } catch (error) {
      if (error instanceof IngestError) throw new IngestError("too_large", "This Word file is too large. Copy only its tables and paste them instead.");
      throw new IngestError("damaged", "This Word file is damaged. Open it in Word, save it again and try once more, or paste the tables.");
    }
  }
  throw notWord;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decoded = (text: string): string =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex?: string, dec?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name] ?? whole;
    const code = hex === undefined ? Number(dec) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
const flat = (text: string): string => decoded(text).replace(/\s+/g, " ").trim();

/** Tables with their titles above and the two paragraphs below each; the rest of the text is passed over. */
function tablesOf(xml: string): string {
  const out: string[] = [];
  let depth = 0;
  let skip = 0;
  let row: string[] = [];
  let cell = "";
  let span = 1;
  let paragraph = "";
  let below = 0;
  let inText = false;
  for (const [, close, tag, attributes, alone, text] of xml.matchAll(/<(\/?)(?:\w+:)?(\w+)([^<>]*?)(\/?)>|([^<]+)/g)) {
    if (text !== undefined) {
      if (!inText || skip > 0) continue;
      if (depth > 0) cell += text;
      else paragraph += text;
      continue;
    }
    const opens = close === "" && alone === "";
    // The copy of a text box for old versions of Word.
    if (tag === "Fallback") skip += opens ? 1 : close ? -1 : 0;
    else if (tag === "t") inText = opens;
    else if (tag === "tab" || tag === "br" || tag === "cr") {
      if (depth > 0) cell += " ";
      else paragraph += " ";
    } else if (tag === "tbl") {
      if (opens) depth += 1;
      else if (close) {
        depth -= 1;
        if (depth === 0) {
          out.push("");
          below = 2;
        }
      }
    } else if (tag === "p" && (close !== "" || alone !== "")) {
      if (depth > 0) cell += " ";
      else {
        const line = flat(paragraph);
        paragraph = "";
        if (line === "") continue;
        if (isTableTitle(line)) {
          out.push("", line);
          below = 0;
        } else if (below > 0) {
          out.push(line);
          below -= 1;
        }
      }
    } else if (depth === 1) {
      // A table inside a cell counts as text of that cell.
      if (tag === "tr" && opens) row = [];
      else if (tag === "tr" && close) out.push(row.length > 1 ? row.join("\t") : `${row[0] ?? ""}\t`);
      else if (tag === "tc" && opens) {
        cell = "";
        span = 1;
      } else if (tag === "gridSpan") span = Math.min(60, Math.max(1, Number(/val="(\d+)"/.exec(attributes)?.[1] ?? 1)));
      else if (tag === "tc" && close) row.push(flat(cell), ...Array.from({ length: span - 1 }, () => ""));
    }
  }
  return out.some((line) => line.includes("\t")) ? out.join("\n").trim() : "";
}
