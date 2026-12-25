import { Packer, type Document } from "docx";
import JSZip from "jszip";

/**
 * Write the file without the ZIP folder entries the docx package adds: Word
 * has refused such files when they are opened from OneDrive or SharePoint.
 */
export async function packDocx(doc: Document): Promise<Uint8Array> {
  // A browser has no Node buffers, and Packer.toBuffer fails without them.
  const packed =
    typeof window === "undefined" ? await Packer.toBuffer(doc) : await Packer.toArrayBuffer(doc);
  try {
    const source = await JSZip.loadAsync(packed);
    const target = new JSZip();
    const names = Object.keys(source.files).filter((name) => !source.files[name].dir);
    // The content types come first, so the file is recognised as Word.
    names.sort((a, b) => Number(b === CONTENT_TYPES) - Number(a === CONTENT_TYPES));
    for (const name of names) {
      target.file(name, await source.files[name].async("uint8array"), {
        createFolders: false,
      });
    }
    return await target.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  } catch {
    return new Uint8Array(packed); // a valid file, only less tidy
  }
}

const CONTENT_TYPES = "[Content_Types].xml";
