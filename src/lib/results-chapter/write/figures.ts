/**
 * Print figures as self-contained SVG. Pure drawing: every number arrives in
 * the input, nothing is estimated here except pixel positions.
 *
 * Series are told apart by colour, dash and marker together, so a photocopy
 * still reads.
 */
import type { Interval, ResultFigure } from "../types";
import {
  area, categoryAxis, categoryAxisHeight, clip, DASHES, INK, jitter, legend, line, linear, logScale, marker,
  multiline, MUTED, niceTicks, path, pick, rect, SERIES, SIZE, svgDocument, text, textWidth, tickLabel, wrap,
  xAxis, yAxis, yAxisWidth, type Frame,
} from "./svg";

export interface FigureMeta {
  id: string;
  title: string;
  legend: string;
}
const WIDTH = 640;

function figure(meta: FigureMeta, height: number, body: string, width = WIDTH): ResultFigure {
  return { ...meta, width, height: Math.ceil(height), svg: svgDocument(width, Math.ceil(height), meta.title, meta.legend, body) };
}

/** Text in a corner of the plot, right aligned, on a white plate. */
function note(x: number, y: number, s: string, anchor: "start" | "end" = "end"): string {
  const w = textWidth(s) + 8;
  return rect(anchor === "end" ? x - w + 4 : x - 4, y - 13, w, 18, "#ffffff", 'fill-opacity="0.85"') + text(x, y, s, { anchor });
}

// ── Kaplan-Meier ───────────────────────────────────────────────────────────
export interface KmSeries {
  name: string;
  /** Survival just after each time, in time order; starts at 1 without being told. */
  points: { time: number; survival: number; low?: number; high?: number }[];
  censorTimes: number[];
  /** Patients still at risk just before a time. */
  atRisk: (time: number) => number;
  maxTime: number;
}
export function kaplanMeier(meta: FigureMeta, input: { series: KmSeries[]; legendTitle?: string; xLabel: string; yLabel: string; note?: string }): ResultFigure {
  const { series } = input;
  const tMax = Math.max(...series.map((s) => s.maxTime), 0) || 1;
  const xt = niceTicks(0, tMax, 7);
  const yt = niceTicks(0, 1, 6);
  const nameW = Math.min(150, Math.max(...series.map((s) => textWidth(s.name, SIZE.small)), 40));
  const left = Math.max(yAxisWidth(yt, input.yLabel, 300), nameW + 48);
  const heading = input.legendTitle ? `${input.legendTitle}:` : "";
  const key = series.length > 1 ? legend(series.map((s) => s.name), left + (heading ? textWidth(heading) + 14 : 0), WIDTH - 20, 20, "line") : { svg: "", height: 0 };
  if (heading && key.svg) key.svg += text(left, 20, heading);
  const f: Frame = { left, right: WIDTH - 24, top: 14 + key.height, bottom: 14 + key.height + 300 };
  const end = Math.max(tMax, xt.values[xt.values.length - 1] <= tMax * 1.12 ? xt.domain[1] : tMax * 1.03);
  const ticks = { ...xt, values: xt.values.filter((v) => v <= end), domain: [0, end] as [number, number] };
  ticks.labels = xt.labels.slice(0, ticks.values.length);
  const x = linear([0, end], [f.left, f.right]);
  const y = linear([0, 1], [f.bottom, f.top]);
  const body: string[] = [key.svg, yAxis(f, y, yt, input.yLabel), xAxis(f, x, ticks, input.xLabel)];

  series.forEach((s, i) => {
    const color = pick(SERIES, i);
    const step = (value: (p: KmSeries["points"][number]) => number | undefined): [number, number][] => {
      const out: [number, number][] = [[x(0), y(1)]];
      let last = 1;
      for (const p of s.points) {
        const v = value(p);
        if (v === undefined || !Number.isFinite(v)) continue;
        out.push([x(p.time), y(last)], [x(p.time), y(v)]);
        last = v;
      }
      out.push([x(s.maxTime), y(last)]);
      return out;
    };
    if (series.length <= 2 && s.points.some((p) => p.low !== undefined))
      body.push(area(step((p) => p.high), step((p) => p.low), color, 0.1));
    body.push(path(step((p) => p.survival), color, 2, pick(DASHES, i)));
    const at = (t: number): number => {
      let v = 1;
      for (const p of s.points) { if (p.time > t) break; v = p.survival; }
      return v;
    };
    for (const t of new Set(s.censorTimes)) body.push(line(x(t), y(at(t)) - 5, x(t), y(at(t)) + 5, color, 1.3));
  });
  if (input.note) body.push(note(f.left + 12, f.bottom - 12, input.note, "start"));

  const top = f.bottom + 66;
  body.push(text(10, top, "Number at risk", { size: SIZE.small, weight: "bold" }));
  series.forEach((s, i) => {
    const row = top + 18 * (i + 1);
    if (series.length > 1) body.push(line(10, row - 4, 22, row - 4, pick(SERIES, i), 2.5));
    body.push(text(series.length > 1 ? 27 : 10, row, clip(s.name, nameW, SIZE.small), { size: SIZE.small }));
    ticks.values.forEach((t) => body.push(text(x(t), row, String(s.atRisk(t)), { size: SIZE.small, anchor: "middle" })));
  });
  return figure(meta, top + 18 * series.length + 14, body.join(""));
}

// ── ROC ────────────────────────────────────────────────────────────────────
export interface RocSeries {
  name: string;
  /** False positive rate and sensitivity, both 0 to 1, from (0,0) to (1,1). */
  points: { fpr: number; tpr: number }[];
  /** Shown beside the name, e.g. "AUC 0.81 (95% CI 0.74 to 0.88)". */
  summary: string;
  cutoff?: { fpr: number; tpr: number; label: string };
}
export function rocCurve(meta: FigureMeta, input: { series: RocSeries[] }): ResultFigure {
  const t = niceTicks(0, 1, 6);
  const left = 62;
  const key = legend(input.series.map((s) => `${s.name}: ${s.summary}`), left, WIDTH - 110, 20, "line");
  const side = 380;
  const f: Frame = { left, right: left + side, top: 16 + key.height, bottom: 16 + key.height + side };
  const x = linear([0, 1], [f.left, f.right]);
  const y = linear([0, 1], [f.bottom, f.top]);
  const body = [key.svg, yAxis(f, y, t, "Sensitivity"), xAxis(f, x, t, "1 − specificity"), line(x(0), y(0), x(1), y(1), MUTED, 1.2, "6 4")];
  input.series.forEach((s, i) => {
    body.push(path(s.points.map((p): [number, number] => [x(p.fpr), y(p.tpr)]), pick(SERIES, i), 2.2, pick(DASHES, i)));
  });
  let lastY = -100;
  [...input.series.entries()].filter(([, s]) => s.cutoff).sort(([, a], [, b]) => (b.cutoff?.tpr ?? 0) - (a.cutoff?.tpr ?? 0)).forEach(([i, s]) => {
    const cut = s.cutoff;
    if (!cut) return;
    body.push(marker(i, x(cut.fpr), y(cut.tpr), 5.5));
    if (input.series.length > 1) return;
    const ly = Math.max(y(cut.tpr) + 18, lastY + 19);
    lastY = ly;
    body.push(note(Math.min(x(cut.fpr) + 12, f.right - 6 - Math.min(textWidth(cut.label), side - 20)), ly, cut.label, "start"));
  });
  return figure(meta, f.bottom + 52, body.join(""), left + side + 30);
}

// ── Box plot ───────────────────────────────────────────────────────────────
export interface BoxGroup {
  name: string;
  values: number[];
  q1: number;
  median: number;
  q3: number;
}
export function boxPlot(meta: FigureMeta, input: { groups: BoxGroup[]; xLabel: string; yLabel: string; note?: string }): ResultFigure {
  const all = input.groups.flatMap((g) => g.values);
  const yt = niceTicks(Math.min(...all), Math.max(...all), 7);
  const f: Frame = { left: yAxisWidth(yt, input.yLabel, 320), right: WIDTH - 20, top: input.note ? 34 : 18, bottom: 0 };
  f.bottom = f.top + 320;
  const y = linear(yt.domain, [f.bottom - 6, f.top]);
  const names = input.groups.map((g) => `${g.name} (n\u00a0=\u00a0${g.values.length})`);
  const slot = (f.right - f.left) / input.groups.length;
  const centres = input.groups.map((_, i) => f.left + slot * (i + 0.5));
  const body = [yAxis(f, y, yt, input.yLabel), categoryAxis(f, centres, names, slot, input.xLabel)];
  const half = Math.min(42, slot * 0.28);
  input.groups.forEach((g, i) => {
    const cx = centres[i];
    const iqr = g.q3 - g.q1;
    const inside = g.values.filter((v) => v >= g.q1 - 1.5 * iqr && v <= g.q3 + 1.5 * iqr);
    const lo = Math.min(...inside, g.q1);
    const hi = Math.max(...inside, g.q3);
    body.push(rect(cx - half, y(g.q3), half * 2, y(g.q1) - y(g.q3), "#dfe8f3", `stroke="${INK}" stroke-width="1.2"`));
    const r = g.values.length > 150 ? 1.8 : g.values.length > 60 ? 2.4 : 3;
    g.values.forEach((v, k) => body.push(
      `<circle cx="${(cx + jitter(k + i * 997) * half * 1.3).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${r}" fill="${SERIES[0]}" fill-opacity="0.45"/>`));
    body.push(line(cx, y(g.q3), cx, y(hi), INK, 1.2), line(cx, y(g.q1), cx, y(lo), INK, 1.2));
    body.push(line(cx - half / 2, y(hi), cx + half / 2, y(hi), INK, 1.2), line(cx - half / 2, y(lo), cx + half / 2, y(lo), INK, 1.2));
    body.push(line(cx - half, y(g.median), cx + half, y(g.median), INK, 3));
  });
  if (input.note) body.push(text(f.right, 18, input.note, { anchor: "end" }));
  return figure(meta, f.bottom + categoryAxisHeight(names, slot, input.xLabel) + 10, body.join(""));
}

// ── Bars with 95% CI ───────────────────────────────────────────────────────
export interface BarSeries {
  name: string;
  /** One per category; null leaves a gap. */
  values: ({ value: number; low?: number; high?: number } | null)[];
}
/** The legend shares its line with the test result, so it wraps before it reaches it. */
const legendEnd = (said: string | undefined, left: number): number => Math.max(left + 180, WIDTH - 20 - (said ? textWidth(said) + 18 : 0));

export function barChart(meta: FigureMeta, input: { categories: string[]; series: BarSeries[]; xLabel: string; yLabel: string; percent?: boolean; note?: string }): ResultFigure {
  const { series, categories } = input;
  const cells = series.flatMap((s) => s.values).filter((v) => v !== null);
  const top = Math.max(...cells.map((v) => v.high ?? v.value), 0);
  const low = Math.min(...cells.map((v) => v.low ?? v.value), 0);
  const yt = niceTicks(low, input.percent && top > 80 ? 100 : top || 1, 6);
  const fills = BAR_FILLS;
  const left = yAxisWidth(yt, input.yLabel, 300);
  const key = series.length > 1 ? legend(series.map((s) => s.name), left, legendEnd(input.note, left), 20, "swatch", fills) : { svg: "", height: 0 };
  const f: Frame = { left, right: WIDTH - 20, top: (input.note ? 34 : 16) + key.height, bottom: 0 };
  f.bottom = f.top + 300;
  const y = linear(yt.domain, [f.bottom, f.top]);
  const slot = (f.right - f.left) / categories.length;
  const centres = categories.map((_, i) => f.left + slot * (i + 0.5));
  const bar = Math.min(series.length === 1 ? 44 : 30, (slot * 0.76) / series.length - 2);
  const body = [key.svg, yAxis(f, y, yt, input.yLabel)];
  series.forEach((s, k) => s.values.forEach((v, i) => {
    if (!v) return;
    const cx = centres[i] + (k - (series.length - 1) / 2) * (bar + 2);
    const [a, b] = [y(Math.max(v.value, 0)), y(Math.min(v.value, 0))];
    const r = Math.min(3, bar / 4, b - a);
    body.push(v.value >= 0
      ? `<path d="M${(cx - bar / 2).toFixed(1)} ${b.toFixed(1)}V${(a + r).toFixed(1)}q0 ${-r} ${r} ${-r}H${(cx + bar / 2 - r).toFixed(1)}q${r} 0 ${r} ${r}V${b.toFixed(1)}Z" fill="${pick(fills, k)}"/>`
      : rect(cx - bar / 2, a, bar, b - a, pick(fills, k)));
    if (v.low !== undefined && v.high !== undefined) {
      const w = Math.min(6, bar / 3);
      body.push(line(cx, y(v.low), cx, y(v.high), INK, 1.3), line(cx - w, y(v.low), cx + w, y(v.low), INK, 1.3), line(cx - w, y(v.high), cx + w, y(v.high), INK, 1.3));
    }
  }));
  body.push(categoryAxis(f, centres, categories, slot, input.xLabel));
  if (input.note) body.push(text(f.right, 18, input.note, { anchor: "end" }));
  return figure(meta, f.bottom + categoryAxisHeight(categories, slot, input.xLabel) + 10, body.join(""));
}
/** Mid tones that alternate dark and light: a photocopy still separates them and error bars show on top. */
const BAR_FILLS = ["#7199cc", "#f5cdb0", "#8c8c8c", "#c5d8ee", "#d9d9d9", "#b79fe0"];

// ── Scatter with fitted line ───────────────────────────────────────────────
export interface ScatterInput {
  points: { x: number; y: number }[];
  xLabel: string;
  yLabel: string;
  fit?: { intercept: number; slope: number };
  /** Confidence band of the fitted mean. */
  band?: { x: number; low: number; high: number }[];
  note?: string;
}
export function scatter(meta: FigureMeta, input: ScatterInput): ResultFigure {
  const xs = input.points.map((p) => p.x);
  const ys = input.points.map((p) => p.y);
  const xt = niceTicks(Math.min(...xs), Math.max(...xs), 7);
  const yt = niceTicks(Math.min(...ys), Math.max(...ys), 6);
  const f: Frame = { left: yAxisWidth(yt, input.yLabel, 340), right: WIDTH - 24, top: input.note ? 34 : 18, bottom: 0 };
  f.bottom = f.top + 340;
  const x = linear(xt.domain, [f.left, f.right]);
  const y = linear(yt.domain, [f.bottom, f.top]);
  const clampY = (v: number) => y(Math.min(yt.domain[1], Math.max(yt.domain[0], v)));
  const body = [yAxis(f, y, yt, input.yLabel), xAxis(f, x, xt, input.xLabel)];
  if (input.band) body.push(area(input.band.map((b) => [x(b.x), clampY(b.high)]), input.band.map((b) => [x(b.x), clampY(b.low)]), MUTED, 0.16));
  const r = input.points.length > 400 ? 2.2 : input.points.length > 120 ? 3 : 4;
  input.points.forEach((p) => body.push(`<circle cx="${x(p.x).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="${r}" fill="${SERIES[0]}" fill-opacity="0.5"/>`));
  if (input.fit) {
    const { slope, intercept } = input.fit;
    const inside: [number, number][] = [];
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    for (let k = 0; k <= 100; k++) {
      const v = x0 + ((x1 - x0) * k) / 100;
      const fit = intercept + slope * v;
      if (fit >= yt.domain[0] && fit <= yt.domain[1]) inside.push([x(v), y(fit)]);
    }
    body.push(path(inside, INK, 2));
  }
  if (input.note) body.push(text(f.right, 18, input.note, { anchor: "end" }));
  return figure(meta, f.bottom + 52, body.join(""));
}

// ── Forest plot ────────────────────────────────────────────────────────────
export interface ForestRow {
  label: string;
  indent?: boolean;
  /** Absent for a heading or the reference category. */
  estimate?: { value: number; low: number; high: number };
  text?: string;
  p?: string;
}
export function forestPlot(meta: FigureMeta, input: { rows: ForestRow[]; xLabel: string; estimateHeader: string; log?: boolean; reference?: number; pHeader?: string }): ResultFigure {
  const log = input.log !== false;
  const ref = input.reference ?? (log ? 1 : 0);
  const width = 720;
  const est = input.rows.flatMap((r) => (r.estimate ? [r.estimate] : []));
  const texts = [input.estimateHeader, ...input.rows.map((r) => r.text ?? "")];
  const ps = [input.pHeader ?? "P value", ...input.rows.map((r) => r.p ?? "")];
  const pW = Math.max(...ps.map((s) => textWidth(s)));
  const eW = Math.max(...texts.map((s) => textWidth(s)));
  const labelW = Math.min(230, Math.max(...input.rows.map((r) => textWidth(r.label) + (r.indent ? 14 : 0)), 60));
  const x0 = 10 + labelW + 18;
  const x1 = width - 10 - pW - 16 - eW - 18;
  const h = 24;
  const top = 34;

  let lo = Math.min(ref, ...est.map((e) => e.low));
  let hi = Math.max(ref, ...est.map((e) => e.high));
  if (log) {
    // Very wide intervals get an arrow instead of squeezing every other row.
    lo = Math.max(lo, Math.min(ref, ...est.map((e) => e.value)) / 6, 1e-3);
    hi = Math.min(hi, Math.max(ref, ...est.map((e) => e.value)) * 6, 1e3);
  }
  const linearTicks = niceTicks(lo, hi, 5);
  const domain: [number, number] = log ? [lo / 1.15, hi * 1.15] : linearTicks.domain;
  const candidates = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const wide = candidates.filter((v) => v >= domain[0] && v <= domain[1]);
  const fine = [0.25, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4].filter((v) => v >= domain[0] && v <= domain[1]);
  const spread = (list: number[], max: number) => {
    let out = list;
    while (out.length > max) out = out.filter((v, i) => v === 1 || i % 2 === out.indexOf(1) % 2);
    return out;
  };
  const logTicks = wide.length >= 3 ? spread(wide, 7) : spread(fine, 6);
  const x = log ? logScale(domain, [x0, x1]) : linear(domain, [x0, x1]);
  const bottom = top + h * input.rows.length + 4;
  const body = [
    text(x1 + 18, 20, input.estimateHeader, { weight: "bold" }),
    text(width - 10, 20, input.pHeader ?? "P value", { weight: "bold", anchor: "end" }),
    line(10, 28, width - 10, 28, INK, 0.8),
    line(x(ref), top - 2, x(ref), bottom, MUTED, 1.2, "6 4"),
  ];
  input.rows.forEach((r, i) => {
    const cy = top + h * (i + 0.5);
    const inset = r.indent ? 14 : 0;
    body.push(text(10 + inset, cy + 4, clip(r.label, labelW - inset + 6), {}));
    if (r.text) body.push(text(x1 + 18, cy + 4, r.text));
    if (r.p) body.push(text(width - 10, cy + 4, r.p, { anchor: "end" }));
    if (!r.estimate) return;
    const { value, low, high } = r.estimate;
    const a = Math.max(low, domain[0]);
    const b = Math.min(high, domain[1]);
    body.push(line(x(a), cy, x(b), cy, INK, 1.5));
    const cap = (v: number) => line(x(v), cy - 4, x(v), cy + 4, INK, 1.5);
    const arrow = (v: number, dir: number) => `<path d="M${(x(v) + dir * 2).toFixed(1)} ${cy}l${-dir * 7} -4v8Z" fill="${INK}"/>`;
    body.push(low < domain[0] ? arrow(domain[0], -1) : cap(a), high > domain[1] ? arrow(domain[1], 1) : cap(b));
    if (value >= domain[0] && value <= domain[1]) body.push(rect(x(value) - 5, cy - 5, 10, 10, SERIES[0]));
  });
  const ticks = log
    ? { values: logTicks, labels: logTicks.map((v) => String(v)), domain }
    : { ...linearTicks };
  body.push(xAxis({ left: x0, right: x1, top, bottom }, x, ticks, input.xLabel));
  return figure(meta, bottom + 62, body.join(""), width);
}

// ── Histogram ──────────────────────────────────────────────────────────────
export function histogram(meta: FigureMeta, input: { values: number[]; xLabel: string; yLabel?: string; mean?: number; sd?: number }): ResultFigure {
  const { values } = input;
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const target = Math.min(20, Math.max(7, Math.ceil(Math.sqrt(values.length)) + 2));
  const bins = niceTicks(lo, hi === lo ? lo + 1 : hi, target);
  const edges = [...bins.values];
  const w = edges[1] - edges[0];
  if (hi >= edges[edges.length - 1]) edges.push(Number((edges[edges.length - 1] + w).toPrecision(12)));
  const counts = edges.slice(0, -1).map((e, i) => values.filter((v) => v >= e && v < edges[i + 1]).length);
  const yt = niceTicks(0, Math.max(...counts), 6);
  const whole = yt.values.every(Number.isInteger) ? yt : niceTicks(0, Math.max(...counts), 3);
  const f: Frame = { left: yAxisWidth(whole, input.yLabel ?? "Number of patients", 300), right: WIDTH - 24, top: 18, bottom: 318 };
  const x = linear([edges[0], edges[edges.length - 1]], [f.left, f.right]);
  const curveTop = input.mean !== undefined && input.sd ? (values.length * w) / (input.sd * Math.sqrt(2 * Math.PI)) : 0;
  const y = linear([0, Math.max(whole.domain[1], curveTop * 1.02)], [f.bottom, f.top]);
  const body = [yAxis(f, y, whole, input.yLabel ?? "Number of patients")];
  counts.forEach((n, i) => { if (n > 0) body.push(rect(x(edges[i]) + 1, y(n), x(edges[i + 1]) - x(edges[i]) - 2, y(0) - y(n), "#6f9bd1")); });
  if (input.mean !== undefined && input.sd) {
    const { mean, sd } = input;
    const pts: [number, number][] = [];
    for (let k = 0; k <= 120; k++) {
      const v = edges[0] + ((edges[edges.length - 1] - edges[0]) * k) / 120;
      pts.push([x(v), y(curveTop * Math.exp(-0.5 * ((v - mean) / sd) ** 2))]);
    }
    body.push(path(pts, INK, 1.6, "6 4"));
  }
  const xt = niceTicks(edges[0], edges[edges.length - 1], 8);
  const ticks = { ...xt, values: xt.values.filter((v) => v <= edges[edges.length - 1] + 1e-9 && v >= edges[0] - 1e-9) };
  ticks.labels = ticks.values.map((v) => xt.labels[xt.values.indexOf(v)]);
  body.push(xAxis(f, x, ticks, input.xLabel));
  return figure(meta, f.bottom + 52, body.join(""));
}

// ── Bland-Altman ───────────────────────────────────────────────────────────
export function blandAltman(meta: FigureMeta, input: {
  points: { mean: number; difference: number }[];
  bias: number; lower: number; upper: number;
  biasCi?: Interval; lowerCi?: Interval; upperCi?: Interval;
  xLabel: string; yLabel: string; format: (v: number) => string;
}): ResultFigure {
  const xs = input.points.map((p) => p.mean);
  const all = [...input.points.map((p) => p.difference), input.lower, input.upper, 0, ...(input.lowerCi ? [input.lowerCi.low] : []), ...(input.upperCi ? [input.upperCi.high] : [])];
  const xt = niceTicks(Math.min(...xs), Math.max(...xs), 6);
  const yt = niceTicks(Math.min(...all), Math.max(...all), 7);
  const labels: [number, string][] = [[input.upper, "Upper limit"], [input.bias, "Mean difference"], [input.lower, "Lower limit"]];
  const labelW = Math.max(...labels.map(([v, s]) => Math.max(textWidth(s, SIZE.small), textWidth(input.format(v), SIZE.small))));
  const f: Frame = { left: yAxisWidth(yt, input.yLabel, 340), right: WIDTH - 20 - labelW, top: 18, bottom: 358 };
  const x = linear(xt.domain, [f.left, f.right]);
  const y = linear(yt.domain, [f.bottom, f.top]);
  const body = [yAxis(f, y, yt, input.yLabel, false), xAxis(f, x, xt, input.xLabel)];
  for (const ci of [input.lowerCi, input.biasCi, input.upperCi])
    if (ci) body.push(rect(f.left, y(ci.high), f.right - f.left, y(ci.low) - y(ci.high), MUTED, 'fill-opacity="0.1"'));
  if (Math.abs(y(0) - y(input.bias)) > 2) body.push(line(f.left, y(0), f.right, y(0), "#b5b5b5", 1));
  input.points.forEach((p) => body.push(marker(0, x(p.mean), y(p.difference), 3.8, SERIES[0], 0.7)));
  body.push(line(f.left, y(input.bias), f.right, y(input.bias), INK, 2));
  body.push(line(f.left, y(input.lower), f.right, y(input.lower), INK, 1.5, "6 4"), line(f.left, y(input.upper), f.right, y(input.upper), INK, 1.5, "6 4"));
  for (const [v, s] of labels) body.push(multiline(f.right + 8, y(v) - 2, [s, input.format(v)], { size: SIZE.small }));
  return figure(meta, f.bottom + 52, body.join(""));
}

// ── Mean over time ─────────────────────────────────────────────────────────
export interface TimeSeries {
  name: string;
  values: ({ value: number; low?: number; high?: number } | null)[];
}
export function lineOverTime(meta: FigureMeta, input: { times: string[]; series: TimeSeries[]; xLabel: string; yLabel: string; note?: string }): ResultFigure {
  const { series, times } = input;
  const cells = series.flatMap((s) => s.values).filter((v) => v !== null);
  const yt = niceTicks(Math.min(...cells.map((v) => v.low ?? v.value)), Math.max(...cells.map((v) => v.high ?? v.value)), 6);
  const left = yAxisWidth(yt, input.yLabel, 300);
  const key = series.length > 1 ? legend(series.map((s) => s.name), left, legendEnd(input.note, left), 20, "line-marker") : { svg: "", height: 0 };
  const f: Frame = { left, right: WIDTH - 20, top: (input.note ? 34 : 16) + key.height, bottom: 0 };
  f.bottom = f.top + 300;
  const y = linear(yt.domain, [f.bottom - 6, f.top]);
  const slot = (f.right - f.left) / times.length;
  const centres = times.map((_, i) => f.left + slot * (i + 0.5));
  const body = [key.svg, yAxis(f, y, yt, input.yLabel), categoryAxis(f, centres, times, slot, input.xLabel)];
  series.forEach((s, k) => {
    const dx = (k - (series.length - 1) / 2) * 7;
    const pts = s.values.flatMap((v, i): [number, number][] => (v ? [[centres[i] + dx, y(v.value)]] : []));
    body.push(path(pts, pick(SERIES, k), 2, pick(DASHES, k)));
    s.values.forEach((v, i) => {
      if (!v) return;
      const cx = centres[i] + dx;
      if (v.low !== undefined && v.high !== undefined)
        body.push(line(cx, y(v.low), cx, y(v.high), INK, 1.2), line(cx - 4, y(v.low), cx + 4, y(v.low), INK, 1.2), line(cx - 4, y(v.high), cx + 4, y(v.high), INK, 1.2));
      body.push(marker(k, cx, y(v.value), 5));
    });
  });
  if (input.note) body.push(text(f.right, 18, input.note, { anchor: "end" }));
  return figure(meta, f.bottom + categoryAxisHeight(times, slot, input.xLabel) + 10, body.join(""));
}

export { tickLabel, wrap };
