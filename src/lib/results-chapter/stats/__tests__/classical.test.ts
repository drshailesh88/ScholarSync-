import { describe, expect, it } from "vitest";
import * as agreement from "../agreement";
import * as categorical from "../categorical";
import * as compare from "../compare";
import * as correlation from "../correlation";
import * as descriptive from "../descriptive";
import * as paired from "../paired";
import type { StatResult } from "../../types";
import fixture from "./fixtures/classical.json";

interface Case {
  id: string | number;
  fn: string;
  args: unknown[];
  expect: Record<string, number>;
}

const library: Record<string, unknown> = {
  ...descriptive,
  ...compare,
  ...categorical,
  ...paired,
  ...correlation,
  ...agreement,
};

/** "p", "statistic.value", "est.<name>.ci.low", "details.a.0.b", or an array index. */
function read(result: unknown, path: string): number {
  let at: unknown = result;
  for (const key of path.split(".")) {
    if (key === "est" && at === result) {
      at = Object.fromEntries((result as StatResult).estimates.map((e) => [e.name, e]));
    } else if (at !== null && typeof at === "object") {
      at = (at as Record<string, unknown>)[key];
    } else return NaN;
  }
  return typeof at === "number" ? at : NaN;
}

/** Relative error, or absolute when the true value is zero to rounding. */
function errorOf(got: number, want: number): number {
  if (Object.is(got, want)) return 0;
  if (Math.abs(want) < 1e-13) return Math.abs(got - want);
  return Math.abs(got - want) / Math.abs(want);
}

describe("classical tests against R", () => {
  const cases = fixture as unknown as Case[];
  const names = [...new Set(cases.map((c) => c.fn))];
  for (const name of names) {
    it(`${name} matches R to 1e-6`, () => {
      const run = library[name] as (...a: unknown[]) => unknown;
      let worst = 0;
      let at = "";
      let checked = 0;
      const failures: string[] = [];
      for (const c of cases.filter((k) => k.fn === name)) {
        const result = run(...c.args);
        for (const [path, want] of Object.entries(c.expect)) {
          const got = read(result, path);
          const err = errorOf(got, want);
          checked++;
          if (!(err <= 1e-6)) failures.push(`${c.id} ${path}: got ${got}, R ${want}`);
          if (err > worst) {
            worst = err;
            at = `${c.id} ${path}`;
          }
        }
      }
      if (process.env.STATS_REPORT) {
        console.log(`${name}: ${checked} numbers, worst ${worst.toExponential(1)} at ${at}, ${failures.length} over 1e-6`);
      }
      expect(checked).toBeGreaterThan(0);
      expect(failures.slice(0, 12)).toEqual([]);
    }, 60000);
  }
});
