/**
 * Picture handling shared by every Word exporter. Runs in the browser and in
 * Node; anything that needs a real renderer is passed in by the caller.
 */
import { ImageRun } from "docx";

export interface ImageBytes {
  bytes: Uint8Array;
  mimeType: string;
}

export interface PixelSize {
  width: number;
  height: number;
}

/** Draw any picture as a PNG of exactly `size` pixels. */
export type ImageRasterizer = (
  image: ImageBytes,
  size: PixelSize
) => Promise<Uint8Array>;

/** Draw an SVG as a PNG of exactly `size` pixels. */
export type SvgRasterizer = (
  svg: string,
  size: PixelSize
) => Promise<Uint8Array>;

export type EmbeddableImage = PixelSize &
  (
    | { type: "png" | "jpg" | "gif" | "bmp"; data: Uint8Array }
    | { type: "svg"; data: Uint8Array; fallback: Uint8Array }
  );

const SCREEN_DPI = 96;
const PRINT_DPI = 300;
const MAX_RASTER_SIDE = 4000;

const NATIVE_TYPES: Record<string, "png" | "jpg" | "gif" | "bmp"> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
};

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

export function decodeDataUri(uri: string): ImageBytes | null {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),/i.exec(uri);
  if (!match) return null;
  const mimeType = match[1].trim().toLowerCase() || "text/plain";
  const body = uri.slice(match[0].length);
  try {
    if (/;\s*base64/i.test(match[2])) {
      const binary = atob(decodeURIComponent(body).replace(/\s+/g, ""));
      return { mimeType, bytes: Uint8Array.from(binary, (c) => c.charCodeAt(0)) };
    }
    return { mimeType, bytes: new TextEncoder().encode(decodeURIComponent(body)) };
  } catch {
    return null;
  }
}

export function encodeDataUri({ bytes, mimeType }: ImageBytes): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** Trust the bytes over the label: a mislabelled picture breaks the Word file. */
function sniffMimeType({ bytes, mimeType }: ImageBytes): string {
  const starts = (...signature: number[]) =>
    signature.every((byte, i) => bytes[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x42, 0x4d)) return "image/bmp";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57) return "image/webp";
  if (/svg/i.test(mimeType)) return "image/svg+xml";
  const head = new TextDecoder().decode(bytes.subarray(0, 512));
  if (/<svg[\s>]/i.test(head)) return "image/svg+xml";
  return mimeType in NATIVE_TYPES ? "application/octet-stream" : mimeType;
}

// ---------------------------------------------------------------------------
// Size
// ---------------------------------------------------------------------------

function svgLength(value: string | undefined): number | null {
  const match = /^\s*([\d.]+)\s*(px|pt|in|cm|mm)?\s*$/.exec(value ?? "");
  if (!match) return null;
  const perUnit = { px: 1, pt: 96 / 72, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
  const unit = (match[2] ?? "px") as keyof typeof perUnit;
  const size = Number(match[1]) * perUnit[unit];
  return size > 0 && Number.isFinite(size) ? size : null;
}

function svgRoot(svg: string): { tag: string; attr: (name: string) => string | undefined } | null {
  const tag = /<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(svg)?.[0];
  if (!tag) return null;
  return {
    tag,
    attr: (name) => {
      const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
      return match ? (match[1] ?? match[2]) : undefined;
    },
  };
}

function svgSize(svg: string): PixelSize | null {
  const root = svgRoot(svg);
  if (!root) return null;
  const box = (root.attr("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box[2] > 0 && box[3] > 0;
  const width = svgLength(root.attr("width"));
  const height = svgLength(root.attr("height"));
  if (width && height) return { width, height };
  if (!hasBox) return null;
  if (width) return { width, height: (width * box[3]) / box[2] };
  if (height) return { width: (height * box[2]) / box[3], height };
  return { width: box[2], height: box[3] };
}

/**
 * Word needs a namespace, a viewBox and a plain pixel size on the root element
 * to draw an SVG at the right size.
 */
export function normalizeSvg(svg: string, size: PixelSize): string {
  const root = svgRoot(svg);
  if (!root) return svg;
  let tag = root.tag.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
  let extra = ` width="${size.width}" height="${size.height}"`;
  if (!root.attr("viewBox")) extra += ` viewBox="0 0 ${size.width} ${size.height}"`;
  if (!root.attr("xmlns")) extra += ' xmlns="http://www.w3.org/2000/svg"';
  tag = tag.replace(/^<svg/i, `<svg${extra}`);
  return svg.replace(root.tag, () => tag);
}

function rasterSize(bytes: Uint8Array, mimeType: string): PixelSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    switch (mimeType) {
      case "image/png":
        return { width: view.getUint32(16), height: view.getUint32(20) };
      case "image/gif":
        return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
      case "image/bmp":
        return {
          width: Math.abs(view.getInt32(18, true)),
          height: Math.abs(view.getInt32(22, true)),
        };
      case "image/jpeg":
        return jpegSize(view);
      case "image/webp":
        return webpSize(view);
      default:
        return null;
    }
  } catch {
    return null; // truncated file
  }
}

function jpegSize(view: DataView): PixelSize | null {
  let rotated = false;
  for (let at = 2; at + 9 < view.byteLength; ) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xe1) rotated = isExifRotated(view, at + 4) || rotated;
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      const height = view.getUint16(at + 5);
      const width = view.getUint16(at + 7);
      return rotated ? { width: height, height: width } : { width, height };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/** Phone photographs are often stored sideways with a "turn me" flag. */
function isExifRotated(view: DataView, at: number): boolean {
  if (view.getUint32(at) !== 0x45786966) return false; // "Exif"
  const tiff = at + 6;
  const little = view.getUint16(tiff) === 0x4949;
  const directory = tiff + view.getUint32(tiff + 4, little);
  const entries = view.getUint16(directory, little);
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12;
    if (view.getUint16(entry, little) === 0x0112) {
      return view.getUint16(entry + 8, little) >= 5;
    }
  }
  return false;
}

function webpSize(view: DataView): PixelSize | null {
  const u24 = (at: number) =>
    view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
  switch (view.getUint8(15)) {
    case 0x58: // "VP8X"
      return { width: u24(24) + 1, height: u24(27) + 1 };
    case 0x4c: {
      const bits = view.getUint32(21, true); // "VP8L"
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    default: // "VP8 "
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
  }
}

export function fitWithin(size: PixelSize, max: PixelSize): PixelSize {
  const scale = Math.min(1, max.width / size.width, max.height / size.height);
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

/** Pixels needed to print `shown` (at 96 per inch) sharply. */
export function printSize(shown: PixelSize): PixelSize {
  const scale = Math.min(
    PRINT_DPI / SCREEN_DPI,
    MAX_RASTER_SIDE / Math.max(shown.width, shown.height)
  );
  return {
    width: Math.max(1, Math.round(shown.width * scale)),
    height: Math.max(1, Math.round(shown.height * scale)),
  };
}

// ---------------------------------------------------------------------------
// Embedding
// ---------------------------------------------------------------------------

export interface EmbedOptions {
  /** Size the author chose, if any. */
  width?: number;
  height?: number;
  max: PixelSize;
  /** A PNG already drawn from this picture, used in place of `rasterize`. */
  pngFallback?: Uint8Array;
  rasterize?: ImageRasterizer;
}

/** Make a picture Word can show, or null when it cannot be read. */
export async function toEmbeddable(
  image: ImageBytes,
  options: EmbedOptions
): Promise<EmbeddableImage | null> {
  const mimeType = sniffMimeType(image);
  const isSvg = mimeType === "image/svg+xml";
  const svg = isSvg ? new TextDecoder().decode(image.bytes) : "";
  const natural = isSvg ? svgSize(svg) : rasterSize(image.bytes, mimeType);
  const fallbackPng = options.pngFallback;

  const size = chosenSize(natural, options.width, options.height);
  if (!size) return null;
  const shown = fitWithin(size, options.max);

  const native = NATIVE_TYPES[mimeType];
  if (native) return { type: native, data: image.bytes, ...shown };

  const pixels = printSize(shown);
  if (isSvg) {
    const normalized = new TextEncoder().encode(normalizeSvg(svg, natural ?? size));
    const fallback =
      fallbackPng ??
      (await options.rasterize?.({ bytes: normalized, mimeType }, pixels));
    if (!fallback) return null;
    return { type: "svg", data: normalized, fallback, ...shown };
  }

  const png =
    fallbackPng ?? (await options.rasterize?.({ bytes: image.bytes, mimeType }, pixels));
  return png ? { type: "png", data: png, ...shown } : null;
}

function chosenSize(
  natural: PixelSize | null,
  width?: number,
  height?: number
): PixelSize | null {
  const w = width && width > 0 ? width : undefined;
  const h = height && height > 0 ? height : undefined;
  if (w && h) return { width: w, height: h };
  if (!natural || !(natural.width > 0) || !(natural.height > 0)) return null;
  if (w) return { width: w, height: (w * natural.height) / natural.width };
  if (h) return { width: (h * natural.width) / natural.height, height: h };
  return natural;
}

export function createImageRun(image: EmbeddableImage, description: string): ImageRun {
  const common = {
    transformation: { width: image.width, height: image.height },
    altText: { name: "Picture", title: "", description },
  };
  return image.type === "svg"
    ? new ImageRun({
        type: "svg",
        data: image.data,
        fallback: { type: "png", data: image.fallback },
        ...common,
      })
    : new ImageRun({ type: image.type, data: image.data, ...common });
}

// ---------------------------------------------------------------------------
// Browser renderer
// ---------------------------------------------------------------------------

/** `ImageRasterizer` for the browser, using a canvas. */
export const rasterizeImageInBrowser: ImageRasterizer = async (image, size) => {
  const url = URL.createObjectURL(
    new Blob([image.bytes as BlobPart], { type: image.mimeType })
  );
  try {
    const picture = new Image();
    await new Promise<void>((resolve, reject) => {
      picture.onload = () => resolve();
      picture.onerror = () => reject(new Error("The picture could not be drawn"));
      picture.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot draw pictures");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(picture, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png")
    );
    if (!blob) throw new Error("The picture could not be saved as PNG");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** `SvgRasterizer` for the browser: pass this to `chapterToDocx`. */
export const rasterizeSvgInBrowser: SvgRasterizer = (svg, size) =>
  rasterizeImageInBrowser(
    { bytes: new TextEncoder().encode(svg), mimeType: "image/svg+xml" },
    size
  );
