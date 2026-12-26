/** The one place where R, not the engine, is the less exact of the two. */
import { describe, expect, it } from "vitest";
import { ptukey } from "../../stats/distributions";

describe("Games-Howell with few degrees of freedom", () => {
  it("agrees with a direct numerical integral, where R's ptukey() does not", () => {
    // integrate() over the range of 3 normals and the chi density: 0.0416079665896; R's ptukey(): 0.0416100084474.
    const p = ptukey(4.5848102996680264 * Math.SQRT2, 3, 2.90744725332337, false);
    expect(p).toBeCloseTo(0.0416079665896, 11);
  });
});
