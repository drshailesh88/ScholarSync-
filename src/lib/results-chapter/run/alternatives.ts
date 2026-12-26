/**
 * "The answer depends on the test": when the test that the rule chose and its usual
 * alternatives fall on opposite sides of 0.05, both are shown. The test is never
 * changed because of the result.
 */
import type { StatResult } from "../types";
import { testName, theTest } from "../write/cells";
import { isSignificant, listText, pText } from "../write/format";

export interface Alternative {
  method: string;
  label: string;
  p: number;
  /** For rank tests: what the R script needs to get the same P value. */
  exact?: boolean;
  places?: number;
}

/** A rank test is exact in small groups without ties and approximate otherwise, so its label says which. */
export function withExactness(r: StatResult): StatResult {
  return r.status === "ok" && typeof r.details.exact === "boolean" ? { ...r, label: `${r.label} (${r.details.exact ? "exact" : "approximate"} P)` } : r;
}

export const alternativesOf = (r: StatResult | undefined): Alternative[] => (r?.status === "ok" && Array.isArray(r.details.alternatives) ? (r.details.alternatives as Alternative[]) : []);

/** Adds the alternatives, all of them, when at least one contradicts the test used. */
export function withAlternatives(r: StatResult, others: () => StatResult[]): StatResult {
  if (r.status !== "ok" || r.p === undefined) return r;
  const list = others().flatMap((o): Alternative[] => (o.status === "ok" && o.p !== undefined
    ? [{
        method: o.method, label: o.label, p: o.p,
        ...(typeof o.details.exact === "boolean" ? { exact: o.details.exact } : {}),
        ...(typeof o.details.differenceDecimals === "number" ? { places: o.details.differenceDecimals } : {}),
      }]
    : []));
  if (!list.some((a) => isSignificant(a.p) !== isSignificant(r.p))) return r;
  const byName = r.choices.some((c) => /named in the plan$/.test(c));
  const warning = `The answer depends on the test: ${theTest(r.label)} gave ${pText(r.p)}, but ${listText(list.map((a) => `${theTest(a.label)} gives ${pText(a.p)}`))}. ${byName ? "The test named in the plan" : "The test that the rule chose"} was kept, because a test must never be chosen by its result. Call this finding borderline, and ask your guide or a statistician.`;
  return { ...r, details: { ...r.details, alternatives: list }, warnings: [...r.warnings, warning] };
}

/** "Age: Welch's ANOVA, P = 0.053 (used here); one-way ANOVA, P = 0.014." */
export function alternativesNote(name: string, r: StatResult | undefined): string | null {
  const list = alternativesOf(r);
  if (!r || r.p === undefined || !list.length) return null;
  return `The result for ${name} depends on the test: ${testName(r.label)}, ${pText(r.p)} (used here); ${list.map((a) => `${testName(a.label)}, ${pText(a.p)}`).join("; ")}.`;
}
