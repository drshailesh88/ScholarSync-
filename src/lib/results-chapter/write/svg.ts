/** Small SVG kit shared by the figures: scales, axes, text width, legend. */

export const INK = "#1a1a1a";
export const MUTED = "#4d4d4d";
export const GRID = "#e4e4e4";
export const SURFACE = "#ffffff";
export const FONT = "Arial, Helvetica, sans-serif";
/** Fixed order, checked for colour blindness and 3:1 contrast on white. */
export const SERIES = ["#174f96", "#e0611f", "#00a17f", "#8a63d2", "#6b6b6b", "#1a1a1a"];
/** Every series also has its own dash and marker, so greyscale prints work. */
export const DASHES = ["", "7 4", "2 3", "9 3 2 3", "12 4", "4 2"];
const SHAPES = ["circle", "square", "triangle", "diamond", "circle", "square"] as const;
export const SIZE = { text: 12.5, small: 11.5 };

export const pick = <T>(list: readonly T[], i: number): T => list[i % list.length];
export const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
/** Coordinates to 2 decimals: small files, no visible loss. */
export const c = (x: number): string => {
  const s = (Math.round(x * 100) / 100).toString();
  return s === "-0" ? "0" : s;
};

const NARROW = new Set([..."iljtfrI.,:;|!'()[] -"]);
const WIDE = new Set([..."mwMWGOQ%@±≥≤"]);
/** Approximate Arial width; errs slightly wide so labels never collide. */
export function textWidth(s: string, size = SIZE.text): number {
  let w = 0;
  for (const ch of s) w += NARROW.has(ch) ? 0.34 : WIDE.has(ch) ? 0.86 : /[A-Z]/.test(ch) ? 0.7 : 0.56;
  return w * size;
}

/** Break a label into at most `lines` lines that fit `max` pixels. */
export function wrap(s: string, max: number, size = SIZE.text, lines = 3): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of s.split(/[ \t\n]+/)) {
    const tryLine = line ? `${line} ${word}` : word;
    if (line && textWidth(tryLine, size) > max) { out.push(line); line = word; } else line = tryLine;
  }
  if (line) out.push(line);
  if (out.length > lines) return [...out.slice(0, lines - 1), clip(out.slice(lines - 1).join(" "), max, size)];
  return out.map((l) => clip(l, max, size));
}

export function clip(s: string, max: number, size = SIZE.text): string {
  if (textWidth(s, size) <= max) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}…`, size) > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

interface TextOptions {
  size?: number;
  anchor?: "start" | "middle" | "end";
  fill?: string;
  weight?: "bold";
  italic?: boolean;
  rotate?: number;
}
export function text(x: number, y: number, s: string, o: TextOptions = {}): string {
  const extra = [
    o.anchor && o.anchor !== "start" ? ` text-anchor="${o.anchor}"` : "",
    o.weight ? ` font-weight="bold"` : "",
    o.italic ? ` font-style="italic"` : "",
    o.rotate !== undefined ? ` transform="rotate(${c(o.rotate)} ${c(x)} ${c(y)})"` : "",
  ].join("");
  return `<text x="${c(x)}" y="${c(y)}" font-size="${o.size ?? SIZE.text}" fill="${o.fill ?? INK}"${extra}>${esc(s)}</text>`;
}
export function multiline(x: number, y: number, lines: string[], o: TextOptions = {}): string {
  const lead = (o.size ?? SIZE.text) * 1.2;
  return lines.map((l, i) => text(x, y + i * lead, l, o)).join("");
}
export function line(x1: number, y1: number, x2: number, y2: number, stroke = INK, width = 1, dash = ""): string {
  return `<line x1="${c(x1)}" y1="${c(y1)}" x2="${c(x2)}" y2="${c(y2)}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
}
export function rect(x: number, y: number, w: number, h: number, fill: string, extra = ""): string {
  return `<rect x="${c(x)}" y="${c(y)}" width="${c(Math.max(0, w))}" height="${c(Math.max(0, h))}" fill="${fill}"${extra ? ` ${extra}` : ""}/>`;
}
export function path(points: [number, number][], stroke: string, width = 2, dash = ""): string {
  if (points.length === 0) return "";
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${c(x)} ${c(y)}`).join("");
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="butt"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
}
export function area(upper: [number, number][], lower: [number, number][], fill: string, opacity = 0.14): string {
  if (upper.length < 2) return "";
  const d = [...upper, ...[...lower].reverse()].map(([x, y], i) => `${i ? "L" : "M"}${c(x)} ${c(y)}`).join("");
  return `<path d="${d}Z" fill="${fill}" fill-opacity="${opacity}"/>`;
}
export function marker(i: number, x: number, y: number, r = 4, fill = pick(SERIES, i), opacity = 1): string {
  const ring = `stroke="${SURFACE}" stroke-width="1"${opacity < 1 ? ` fill-opacity="${opacity}"` : ""}`;
  const [X, Y] = [x, y];
  switch (pick(SHAPES, i)) {
    case "circle": return `<circle cx="${c(X)}" cy="${c(Y)}" r="${c(r)}" fill="${fill}" ${ring}/>`;
    case "square": return `<rect x="${c(X - r * 0.9)}" y="${c(Y - r * 0.9)}" width="${c(r * 1.8)}" height="${c(r * 1.8)}" fill="${fill}" ${ring}/>`;
    case "triangle": return `<path d="M${c(X)} ${c(Y - r * 1.15)}L${c(X + r * 1.1)} ${c(Y + r * 0.85)}L${c(X - r * 1.1)} ${c(Y + r * 0.85)}Z" fill="${fill}" ${ring}/>`;
    case "diamond": return `<path d="M${c(X)} ${c(Y - r * 1.25)}L${c(X + r * 1.25)} ${c(Y)}L${c(X)} ${c(Y + r * 1.25)}L${c(X - r * 1.25)} ${c(Y)}Z" fill="${fill}" ${ring}/>`;
  }
}

export interface Scale {
  (v: number): number;
  domain: [number, number];
}
export function linear(domain: [number, number], range: [number, number]): Scale {
  const span = domain[1] - domain[0] || 1;
  const f = ((v: number) => range[0] + ((v - domain[0]) / span) * (range[1] - range[0])) as Scale;
  f.domain = domain;
  return f;
}
export function logScale(domain: [number, number], range: [number, number]): Scale {
  const g = linear([Math.log(domain[0]), Math.log(domain[1])], range);
  const f = ((v: number) => g(Math.log(v))) as Scale;
  f.domain = domain;
  return f;
}

export interface Ticks { values: number[]; labels: string[]; domain: [number, number] }
/** Round tick values covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, target = 6): Ticks {
  let [a, b] = [lo, hi];
  if (!(b > a)) { const pad = Math.abs(a) * 0.1 || 1; a -= pad; b += pad; }
  const raw = (b - a) / Math.max(1, target - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw * 0.999) ?? 10) * mag;
  const start = Math.floor(a / step + 1e-9);
  const end = Math.ceil(b / step - 1e-9);
  const values: number[] = [];
  for (let i = start; i <= end; i++) values.push(Number((i * step).toPrecision(12)));
  const decimals = Math.max(0, ...values.map((v) => (String(v).includes("e") ? 0 : (String(v).split(".")[1] ?? "").length)));
  return { values, labels: values.map((v) => tickLabel(v, decimals)), domain: [values[0], values[values.length - 1]] };
}
export function tickLabel(v: number, decimals: number): string {
  if (v !== 0 && (Math.abs(v) >= 1e7 || Math.abs(v) < 1e-5)) return v.toExponential(1).replace("-", "−");
  const s = Math.abs(v).toFixed(decimals);
  const [whole, frac] = s.split(".");
  const grouped = whole.length > 4 ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole;
  return `${v < 0 ? "−" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}

export interface Frame { left: number; right: number; top: number; bottom: number }

/** Left axis with light grid and a rotated title. Returns SVG. */
export function yAxis(f: Frame, y: Scale, ticks: Ticks, title: string, grid = true): string {
  const w = Math.max(...ticks.labels.map((l) => textWidth(l, SIZE.small)));
  const out = ticks.values.map((v, i) =>
    (grid && y(v) < f.bottom - 0.5 ? line(f.left, y(v), f.right, y(v), GRID) : "") +
    line(f.left - 5, y(v), f.left, y(v), INK) +
    text(f.left - 8, y(v) + 4, ticks.labels[i], { size: SIZE.small, anchor: "end" }));
  out.push(line(f.left, f.top, f.left, f.bottom, INK));
  const mid = (f.top + f.bottom) / 2;
  const lines = wrap(title, f.bottom - f.top + 20, SIZE.text, 2);
  lines.forEach((l, i) => out.push(text(f.left - 16 - w - (lines.length - 1 - i) * 15, mid, l, { anchor: "middle", rotate: -90 })));
  return out.join("");
}
/** Space the left axis needs. */
export function yAxisWidth(ticks: Ticks, title: string, height: number): number {
  const w = Math.max(...ticks.labels.map((l) => textWidth(l, SIZE.small)));
  return 30 + w + (wrap(title, height + 20, SIZE.text, 2).length - 1) * 15;
}
export function xAxis(f: Frame, x: Scale, ticks: Ticks, title: string): string {
  const out = ticks.values.map((v, i) =>
    line(x(v), f.bottom, x(v), f.bottom + 5, INK) +
    text(x(v), f.bottom + 18, ticks.labels[i], { size: SIZE.small, anchor: "middle" }));
  out.push(line(f.left, f.bottom, f.right, f.bottom, INK));
  out.push(multiline((f.left + f.right) / 2, f.bottom + 37, wrap(title, f.right - f.left + 40, SIZE.text, 2), { anchor: "middle" }));
  return out.join("");
}
/** Category labels under a baseline; returns the SVG and the height it used. */
export function categoryAxis(f: Frame, centres: number[], labels: string[], slot: number, title: string): string {
  const wrapped = labels.map((l) => wrap(l, slot - 6, SIZE.small, 3));
  const rows = Math.max(1, ...wrapped.map((w) => w.length));
  return (
    wrapped.map((w, i) => multiline(centres[i], f.bottom + 18, w, { size: SIZE.small, anchor: "middle" })).join("") +
    line(f.left, f.bottom, f.right, f.bottom, INK) +
    text((f.left + f.right) / 2, f.bottom + 18 + rows * 14 + 8, title, { anchor: "middle" })
  );
}
export function categoryAxisHeight(labels: string[], slot: number, title: string): number {
  const rows = Math.max(1, ...labels.map((l) => wrap(l, slot - 6, SIZE.small, 3).length));
  return 18 + rows * 14 + (title ? 16 : 0);
}

export type KeyStyle = "line" | "marker" | "line-marker" | "swatch";
/** Legend above the plot, wrapping as needed. */
export function legend(names: string[], x0: number, x1: number, y0: number, style: KeyStyle, fills?: string[]): { svg: string; height: number } {
  const keyW = style === "line" || style === "line-marker" ? 30 : 12;
  let x = x0;
  let y = y0;
  const out: string[] = [];
  names.forEach((name, i) => {
    const label = clip(name, x1 - x0 - keyW - 10, SIZE.text);
    const w = keyW + 7 + textWidth(label);
    if (x > x0 && x + w > x1) { x = x0; y += 19; }
    const color = fills ? pick(fills, i) : pick(SERIES, i);
    const cy = y - 4;
    if (style === "line" || style === "line-marker") out.push(line(x, cy, x + keyW, cy, color, 2, pick(DASHES, i)));
    if (style === "line-marker") out.push(marker(i, x + keyW / 2, cy, 4, color));
    if (style === "marker") out.push(marker(i, x + 6, cy, 4.5, color));
    if (style === "swatch") out.push(rect(x, cy - 6, 12, 12, color));
    out.push(text(x + keyW + 7, y, label));
    x += w + 22;
  });
  return { svg: out.join(""), height: y - y0 + 19 };
}

export function svgDocument(width: number, height: number, title: string, desc: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${c(width)} ${c(height)}" width="${c(width)}" height="${c(height)}" role="img" font-family="${FONT}">` +
    `<title>${esc(title)}</title><desc>${esc(desc)}</desc>${rect(0, 0, width, height, SURFACE)}${body}</svg>`;
}

/** Same jitter every time for the same seed, so a figure never changes between runs. */
export function jitter(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}
