import { describe, expect, it } from "vitest";
import * as d from "../distributions";
import fixture from "./fixtures/distributions.json";

type Arg = number | boolean | string;
interface Ref {
  fn: string;
  args: Arg[];
  value: number;
}
const fns: Record<string, (...a: never[]) => number> = {
  pnorm: d.pnorm,
  qnorm: d.qnorm,
  lgamma: d.lgamma,
  lbeta: d.lbeta,
  pt: d.pt,
  qt: d.qt,
  pchisq: d.pchisq,
  qchisq: d.qchisq,
  pf: d.pf,
  qf: d.qf,
  pbeta: d.pbeta,
  qbeta: d.qbeta,
  ptukey: d.ptukey,
  qtukey: d.qtukey,
  pnct: d.pnct,
};
/** R's qtukey itself is only good to about 5e-8 (see distributions.R). */
const TOL: Record<string, number> = { qtukey: 1e-6 };

describe("distributions against R", () => {
  const refs = fixture as Ref[];
  for (const name of Object.keys(fns)) {
    it(`${name} matches`, () => {
      const rows = refs.filter((r) => r.fn === name);
      expect(rows.length).toBeGreaterThan(3);
      let worst = 0;
      let at = "";
      for (const r of rows) {
        const args = r.args.map((a) => (a === "Inf" ? Infinity : a)) as never[];
        const got = fns[name](...args);
        const err = Object.is(got, r.value) ? 0 : r.value === 0 ? Math.abs(got) : Math.abs(got - r.value) / Math.abs(r.value);
        if (!(err <= worst)) {
          worst = err;
          at = `${JSON.stringify(r.args)} got ${got} want ${r.value}`;
        }
      }
      if (process.env.STATS_REPORT) console.log(`${name}: worst ${worst.toExponential(2)} ${at}`);
      expect(worst, at).toBeLessThan(TOL[name] ?? 1e-10);
    }, 60000);
  }

  it("qtukey inverts ptukey to full precision", () => {
    for (const p of [1e-6, 0.01, 0.05, 0.5, 0.95]) {
      const q = d.qtukey(p, 4, 17, false);
      expect(Math.abs(d.ptukey(q, 4, 17, false) / p - 1)).toBeLessThan(1e-11);
    }
  });

  it("returns NaN for impossible parameters and never throws", () => {
    expect(d.pt(1, 0)).toBeNaN();
    expect(d.pchisq(1, -1)).toBeNaN();
    expect(d.qbeta(1.5, 1, 1)).toBeNaN();
    expect(d.ptukey(3, 1, 10)).toBeNaN();
  });
});
