/** Groups made from the sample itself: at the median, tertiles, quartiles, or some SDs from the mean. */
import { quantile, summarise } from "../stats/descriptive";
import type { CutUsed, Level, SampleCut } from "../types";
import { formatNumber, listText } from "../write/format";

export interface Grouping {
  kind: "binary" | "ordinal";
  levels: Level[];
  /** 0 for the lowest group; null where the value is missing. */
  group: (number | null)[];
  cut: Omit<CutUsed, "from">;
}

const SHARES: Record<string, number[]> = { median: [1 / 2], tertiles: [1 / 3, 2 / 3], quartiles: [1 / 4, 2 / 4, 3 / 4] };
const MOST_CUTS = 5;

/** Two numbers closer than this share of the largest value are the same number stored with noise. */
export const CUT_NOISE = 1e-9;

/**
 * Throws a sentence for the reader when the groups cannot be made. `own` holds
 * the values that set the cut-offs, `values` those of every patient.
 */
export function cutSample(values: readonly (number | null)[], own: readonly number[], rule: SampleCut, label: string, levels?: readonly Level[], unit?: string, decimals = 0, whose = "all patients"): Grouping {
  const s = summarise(own);
  if (!s || own.length < 2) throw new Error("fewer than 2 patients have a value to set the cut-off");
  if (!s.sd) throw new Error("every patient has the same value, so there is nothing to divide");
  const sds = rule.at === "mean_sd" ? [...new Set(rule.sd ?? [])].sort((a, b) => a - b) : [];
  if (rule.at === "mean_sd" && (!sds.length || sds.length > MOST_CUTS || !sds.every(Number.isFinite))) throw new Error(`the number of SDs from the mean is missing or not usable (give one to ${MOST_CUTS} numbers, such as 2)`);
  const { mean, sd } = s;
  const cuts = rule.at === "mean_sd" ? sds.map((k) => mean + k * sd) : (SHARES[rule.at] ?? []).map((p) => quantile(own, p));
  if (!cuts.length) throw new Error(`"${String(rule.at)}" is not a cut-off the program knows`);
  const upper = rule.equal === "upper";
  const seen = values.filter((v): v is number => v !== null);
  const tiny = CUT_NOISE * Math.max(...seen.map(Math.abs));
  const place = (v: number, at: readonly number[], noise: number): number => at.filter((c) => (upper ? v >= c - noise : v > c + noise)).length;
  if (cuts.some((c, i) => i > 0 && c - cuts[i - 1] <= tiny))
    throw new Error(`many patients share the same value, so two of the cut-offs are both ${show(cuts.find((c, i) => i > 0 && c - cuts[i - 1] <= tiny) ?? 0, 4)}. Use the median, or cut-offs that you name`);
  const group = values.map((v) => (v === null ? null : place(v, cuts, tiny)));
  const sizes = Array.from({ length: cuts.length + 1 }, (_, i) => group.filter((g) => g === i).length);
  if (sizes.filter((n) => n > 0).length < 2) throw new Error("every patient falls on the same side of the cut-off");
  if (rule.at !== "mean_sd" && !rule.among?.length && sizes.some((n) => n === 0))
    throw new Error(`many patients share the same value, so nobody is left ${upper ? "below" : "above"} one of the cut-offs. Put values equal to the cut-off in the ${upper ? "lower" : "upper"} group instead, or name a cut-off`);
  if (levels?.length && levels.length !== sizes.length) throw new Error(`${levels.length} names were given for ${sizes.length} groups`);

  // Printed as short as possible while the printed number still sorts every patient the same way.
  const start = Math.min(decimals + 1, Math.max(1, 2 - Math.floor(Math.log10(sd))));
  const text = cuts.map((c, i) => {
    for (let d = start; d <= 10; d++) {
      const short = Number(c.toFixed(d));
      if (seen.every((v) => (place(v, [short], tiny) === 1) === (place(v, [cuts[i]], tiny) === 1))) return show(short, d);
    }
    return show(c, 10);
  });
  const names = sizes.map((_, i) => i === 0 ? `${upper ? "<" : "≤"} ${text[0]}`
    : i === cuts.length ? `${upper ? "≥" : ">"} ${text[i - 1]}`
      : `${upper ? "≥" : ">"} ${text[i - 1]} to ${upper ? "<" : "≤"} ${text[i]}`);
  const made: Level[] = names.map((name, i) => levels?.[i] ?? { value: i + 1, label: `${name}${unit ? ` ${unit}` : ""}` });
  const where = rule.at === "median" ? "median" : rule.at === "mean_sd" ? listText(sds.map(fromMean)) : `cut-offs that divide them into ${rule.at === "tertiles" ? "three" : "four"} equal parts (${rule.at})`;
  const several = cuts.length > 1;
  const units = unit ? ` ${unit}` : "";
  const own_ = levels?.length ? `: ${made.map((l, i) => `${l.label} ${names[i]}`).join("; ")}` : "";
  const side = `A value equal to ${several ? "a" : "the"} cut-off is in the ${upper ? "upper" : "lower"} group.`;
  return {
    kind: cuts.length === 1 ? "binary" : "ordinal", levels: made, group,
    cut: {
      at: cuts, n: own.length,
      text: `${label} was made from the values of ${whose} (n = ${own.length}), at the ${where}: ${listText(text)}${units}${own_}. ${side}`,
      method: `${label} was made at the ${where} of ${whose}; a value equal to ${several ? "a" : "the"} cut-off was put in the ${upper ? "upper" : "lower"} group.`,
    },
  };
}

const fromMean = (k: number): string => (k === 0 ? "mean" : `mean ${k > 0 ? "plus" : "minus"} ${Math.abs(k)} SD`);
/** Without zeros at the end: 54.5, 54, −3.25. */
function show(v: number, digits: number): string {
  const s = formatNumber(v, "decimal", digits);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}
