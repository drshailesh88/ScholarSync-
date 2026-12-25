/** Shared by the model tests: rebuild a Dataset from an R fixture and track the worst error seen. */
import { expect } from "vitest";
import type { ColumnKind, Dataset, Interval, Level, StatResult } from "../../types";
import { datasetFromColumns } from "../design";

export interface FixtureData {
  columns: Record<string, { kind: string; levels?: { value: string; label: string }[] }>;
  data: Record<string, (string | number | null)[]>;
}

export function toDataset(f: FixtureData): Dataset {
  return datasetFromColumns(
    f.data,
    Object.fromEntries(
      Object.entries(f.columns).map(([id, c]) => [id, { kind: c.kind as ColumnKind, ...(c.levels ? { levels: c.levels as Level[] } : {}) }]),
    ),
  );
}

/** R writes interactions "a:b"; a string is one column, an array an interaction. */
export function terms(v: unknown): (string | string[])[] {
  return v as (string | string[])[];
}

export class Errors {
  private readonly worst = new Map<string, { error: number; where: string }>();

  /** Relative error; absolute when the reference is (numerically) zero. */
  check(kind: string, where: string, got: number | null | undefined, want: number | null | undefined, tolerance: number, scale?: number): void {
    if (want === null || want === undefined) {
      expect(got ?? null, `${where} ${kind} should be absent`).toBeNull();
      return;
    }
    if (got === null || got === undefined) throw new Error(`${where} ${kind}: engine gave nothing, R gave ${want}`);
    const size = Math.max(Math.abs(want), scale ?? 0);
    const error = size < 1e-12 ? Math.abs(got - want) : Math.abs(got - want) / size;
    const seen = this.worst.get(kind);
    if (!seen || error > seen.error) this.worst.set(kind, { error, where });
    if (process.env.SHOW_ERRORS && !(error < tolerance)) console.log(`FAIL ${where} ${kind}: got ${got}, want ${want}, error ${error.toExponential(2)}`);
    else expect(error, `${where} ${kind}: got ${got}, want ${want}`).toBeLessThan(tolerance);
  }

  checkAll(kind: string, where: string, got: ArrayLike<number | null | undefined>, want: ArrayLike<number | null>, tolerance: number): void {
    expect(got.length, `${where} ${kind} length`).toBe(want.length);
    for (let i = 0; i < want.length; i++) this.check(kind, `${where}[${i}]`, got[i], want[i], tolerance);
  }

  report(title: string): void {
    if (!process.env.SHOW_ERRORS) return;
    console.log(`${title}\n${[...this.worst].map(([k, v]) => `  ${k.padEnd(28)} ${v.error.toExponential(1)}  ${v.where}`).join("\n")}`);
  }
}

export interface Coef {
  name: string;
  estimate: number;
  se: number;
  statistic: number;
  df?: number;
  p: number;
  ci: Interval;
  ratio?: number;
  profileCi?: Interval;
  beta?: number;
}
export interface Term {
  id: string;
  statistic: number | null;
  p: number | null;
  vif: number | null;
}

export function ok(r: StatResult): Record<string, unknown> {
  expect(r.refusal).toBeUndefined();
  expect(r.status).toBe("ok");
  expectNoNaN(r);
  expect(r.choices.length).toBeGreaterThan(0);
  return r.details;
}

export function coefs(r: StatResult): Coef[] {
  return ok(r).coefficients as Coef[];
}

/** No NaN or infinity anywhere in a result. */
export function expectNoNaN(v: unknown, path = "result"): void {
  if (typeof v === "number") expect(Number.isFinite(v), `${path} is ${v}`).toBe(true);
  else if (Array.isArray(v)) v.forEach((x, i) => expectNoNaN(x, `${path}[${i}]`));
  else if (v !== null && typeof v === "object") for (const [k, x] of Object.entries(v)) expectNoNaN(x, `${path}.${k}`);
}
