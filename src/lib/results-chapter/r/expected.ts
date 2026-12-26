/**
 * Every number the R script must reproduce, each under the same id that the
 * script prints. The round-trip check compares the two lists line by line.
 */
import type { AnalysisSpec, StatResult } from "../types";
import { summaryDetails, type CategoryGroup, type NumericGroup } from "../run/summaries";
import { alternativesOf } from "../run/alternatives";
import { mixedDetails, type MixedContrast } from "../write/measureTables";
import { regressionDetails } from "../write/modelTables";
import { cutsOf, type Backward, type KeyedResult } from "../run/context";

export interface ExpectedValue {
  id: string;
  value: number;
  /** Relative difference to allow, when more than the usual one is needed. */
  tolerance?: number;
}

/** `endless` keeps confidence limits that are infinite, as for a ratio with an empty cell. */
export function expectedValues(output: { spec: AnalysisSpec; results: readonly KeyedResult[] }, endless = false): ExpectedValue[] {
  const out: ExpectedValue[] = [];
  const [first] = output.results;
  if (first && !(first.key === "analysis" && first.result.status === "refused"))
    for (const c of cutsOf(output.results)) c.at.forEach((value, i) => out.push({ id: `${output.spec.id}.cut.${c.id}.${i + 1}`, value }));
  for (const { key, result } of output.results) {
    if (result.status !== "ok") continue;
    const id = `${output.spec.id}.${key}`;
    const add = (name: string, value: number | null | undefined): void => {
      if (typeof value === "number" && (Number.isFinite(value) || (endless && !Number.isNaN(value)))) out.push({ id: `${id}.${name}`, value, ...tolerate(result, name, value) });
    };
    core(result, add);
    extras(result, add);
  }
  return out;
}

/** Two results that no two programs give to the last digit. */
function tolerate(r: StatResult, name: string, value: number): { tolerance?: number } {
  // A P value found by simulation moves by a few standard errors between runs.
  if (r.method === "fisher" && r.details.exact === false && name === "p") return { tolerance: 0.2 };
  if (/^pairwise_/.test(r.method) && r.details.simulated === true) return { tolerance: 0.2 };
  // R stops its search for these limits early (fisher.test calls uniroot with its loose default).
  if (r.method === "fisher" && name.startsWith("e1")) return { tolerance: Math.max(1e-3, 1.3e-4 * Math.max(value, 1 / value)) };   // it searches between 0 and 1 to about 1e-4
  // ptukey() is exact to about 1e-11, which shows in very small P values.
  // With few, fractional degrees of freedom R's ptukey() is itself off by up to about 2e-6 (its
  // integration grid is coarse there; a direct numerical integral sides with ours, see expected.test.ts).
  if (r.method === "games_howell" && /^e\d+\.(p|low|high)$/.test(name)) {
    const df = (r.details.comparisons as { df?: number }[] | undefined)?.[Number(/\d+/.exec(name)?.[0]) - 1]?.df;
    if (df !== undefined && df < 5 && !Number.isInteger(df)) return { tolerance: 5e-4 };
  }
  if (/^(tukey|games_howell)$/.test(r.method) && name.endsWith(".p")) return { tolerance: 1e-5 };
  // glm() takes its standard errors from the step before the last.
  if (/^(logistic|poisson|robust_poisson)/.test(r.method)) return { tolerance: 1e-5 };
  // Degrees of freedom from numerical derivatives of the likelihood.
  if (r.method === "linear_mixed_model") return { tolerance: 1e-4 };
  return {};
}

type Add = (name: string, value: number | null | undefined) => void;

function core(r: StatResult, add: Add): void {
  const summary = summaryDetails(r);
  if (summary) {
    if (summary.groups.length > 1) summary.groups.forEach((g, i) => group(`g${i + 1}`, g, add));
    group("g_all", summary.overall, add);
    return;
  }
  add("n", r.n);
  if (r.statistic) {
    add("statistic", r.statistic.value);
    const { df } = r.statistic;
    if (Array.isArray(df)) { add("df", df[0]); add("df2", df[1]); } else add("df", df);
  }
  add("p", r.p);
  r.estimates.forEach((e, i) => {
    const at = `e${i + 1}`;
    add(at, e.value);
    add(`${at}.se`, e.se);
    add(`${at}.low`, e.ci?.low);
    add(`${at}.high`, e.ci?.high);
    add(`${at}.p`, e.p);
  });
}

function group(at: string, g: NumericGroup | CategoryGroup, add: Add): void {
  if ("summary" in g) {
    const s = g.summary;
    if (!s) return;
    for (const k of ["n", "mean", "sd", "median", "q1", "q3", "min", "max"] as const) add(`${at}.${k}`, s[k]);
    return;
  }
  add(`${at}.n`, g.n);
  g.counts.forEach((c, i) => { add(`${at}.count${i + 1}`, c.count); add(`${at}.percent${i + 1}`, c.percent); });
}

function extras(r: StatResult, add: Add): void {
  if (Array.isArray(r.details.terms) && Array.isArray(r.details.coefficients)) {
    regressionDetails(r).terms.forEach((t, i) => {
      if (t.df > 0) add(`term${i + 1}.p`, t.p);
      t.levels?.forEach((l, k) => { add(`term${i + 1}.level${k + 1}.n`, l.n); add(`term${i + 1}.level${k + 1}.events`, l.events); });
    });
    const d = r.details as {
      r2?: number; adjustedR2?: number; nagelkerkeR2?: number; auc?: number;
      hosmerLemeshow?: { statistic: number; df: number; p: number } | null;
      proportionalHazards?: { term: string; chiSquare: number; p: number }[]; concordance?: { c: number } | null;
    };
    add("r2", d.r2);
    add("adjusted_r2", d.adjustedR2);
    add("nagelkerke_r2", d.nagelkerkeR2);
    add("model_auc", d.auc);
    add("hosmer_lemeshow", d.hosmerLemeshow?.statistic);
    add("hosmer_lemeshow.p", d.hosmerLemeshow?.p);
    add("proportional_hazards.p", d.proportionalHazards?.find((t) => t.term === "GLOBAL")?.p);
    add("concordance", d.concordance?.c);
  }
  const back = r.details.backward as Backward | undefined;
  if (back) {
    add("backward.aic", back.aicStart);
    back.steps.forEach((s) => {
      const at = `backward.step${s.step}`;
      add(`${at}.variable`, back.start.indexOf(s.id) + 1);
      add(`${at}.df`, s.df);
      add(`${at}.statistic`, s.statistic);
      add(`${at}.p`, s.p);
      add(`${at}.aic`, s.aic);
    });
    add("backward.left", back.final.length);
  }
  if (r.method === "kaplan_meier")
    (r.details.groups as { n: number; events: number; medianFollowUp: { value: number | null } }[]).forEach((g, i) => {
      add(`g${i + 1}.n`, g.n);
      add(`g${i + 1}.events`, g.events);
      add(`g${i + 1}.follow_up`, g.medianFollowUp.value);
    });
  for (const a of alternativesOf(r)) add(`alt.${a.method}.p`, a.p);
  if (r.method === "jonckheere_terpstra") add("J", r.details.J as number);
  if (r.method === "incidence_rate")
    (r.details.groups as { events: number; time: number }[]).forEach((g, i) => { add(`g${i + 1}.events`, g.events); add(`g${i + 1}.time`, g.time); });
  if (/^pairwise_(chi_square|chi_square_yates|fisher)$/.test(r.method))
    (r.details.comparisons as { statistic: number | null; p: number; pAdjusted: number }[]).forEach((p, i) => {
      add(`pair${i + 1}.statistic`, p.statistic);
      add(`pair${i + 1}.raw`, p.p);
      add(`pair${i + 1}.p`, p.pAdjusted);
    });
  if (r.method === "logrank")
    (r.details.pairwise as { chiSquare: number; p: number; pBonferroni: number }[]).forEach((p, i) => {
      add(`pair${i + 1}.statistic`, p.chiSquare);
      add(`pair${i + 1}.p`, p.p);
    });
  if (r.method === "rm_anova") {
    add("mauchly.p", (r.details.mauchly as { p: number } | null)?.p);
    if (r.details.mauchly) add("epsilon", r.details.epsilonGG as number);
    (r.details.effects as { F: number; dfUsed: number; dfErrorUsed: number }[]).forEach((e, i) => {
      add(`effect${i + 1}.F`, e.F);
      add(`effect${i + 1}.df`, e.dfUsed);
      add(`effect${i + 1}.df2`, e.dfErrorUsed);
    });
  }
  if (r.method === "linear_mixed_model") {
    const d = mixedDetails(r);
    d.terms.forEach((t, i) => { add(`effect${i + 1}.F`, t.f); add(`effect${i + 1}.df2`, t.denDf); add(`effect${i + 1}.p`, t.p); });
    const contrast = (at: string, c: MixedContrast): void => { add(at, c.estimate); add(`${at}.se`, c.se); add(`${at}.low`, c.ci.low); add(`${at}.high`, c.ci.high); add(`${at}.p`, c.p); };
    d.changesFromFirst.forEach((c, i) => contrast(`change${i + 1}`, c));
    d.groupDifferences.forEach((c, i) => contrast(`gap${i + 1}`, c));
  }
  if (r.method === "kappa" || r.method === "weighted_kappa") add("agreement", r.details.agreement as number);
  if (r.method === "cronbach")
    (r.details.items as { mean: number; sd: number; correctedItemTotal: number | null; alphaIfDeleted: number | null }[]).forEach((t, i) => {
      add(`item${i + 1}.mean`, t.mean);
      add(`item${i + 1}.sd`, t.sd);
      add(`item${i + 1}.r`, t.correctedItemTotal);
      add(`item${i + 1}.alpha`, t.alphaIfDeleted);
    });
  if (r.method === "roc") {
    const cut = r.details.cutoff as { observed: number; accuracy: { value: number } | null } | null;
    add("cutoff", cut?.observed);
    add("accuracy", cut?.accuracy?.value);
  }
}
