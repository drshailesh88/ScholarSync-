/**
 * One teaching note for each analysis: what the method is, why it was used here,
 * how to read the numbers on the page, and questions an examiner may ask. The
 * general lessons are in lessons.ts; this file adds the resident's own results.
 */
import type { AnalysisOutput, Dataset, Estimate, StatResult, TeachingNote } from "../types";
import type { CoefficientRow } from "../stats/regression";
import { backwardOf, cutsOf, normKey, predictorsOf } from "../run/context";
import { rocModel } from "../run/rocModels";
import { trendOf } from "../run/trend";
import { ciName, ciText, effectDigits, formatNumber, inSentence, intervalDigits, isSignificant, listText, pText } from "./format";
import { groupPhrase, sampleOf } from "./narrative";
import { personTime, rateDigits } from "./survivalTables";
import { alternativesOf } from "../run/alternatives";
import { theTest } from "./cells";
import { APPARENT, BACKWARD, BORDERLINE, lessonFor, SAMPLE_CUT, SCREENING, TREND, type Lesson } from "./lessons";

type Keyed = AnalysisOutput["results"][number];
const SUPPORT = /_(summary|posthoc|risk)$|__trend$|^posthoc$|^g\d+_posthoc$|__in_g\d+$/;

/** `data` holds the column labels, new columns included. */
export function teachingNote(output: AnalysisOutput, data?: Dataset): TeachingNote | null {
  const ok = output.results.filter((r) => r.result.status === "ok");
  const main = ok.filter((r) => !SUPPORT.test(r.key));
  if (!main.length) return null;
  const lessons: Lesson[] = [];
  const users = new Map<Lesson, Keyed[]>();
  for (const r of main) {
    const lesson = lessonFor(r.result.method);
    if (!lesson) continue;
    if (!users.has(lesson)) { users.set(lesson, []); lessons.push(lesson); }
    users.get(lesson)?.push(r);
  }
  if (!lessons.length) return null;
  const several = lessons.length > 1;
  const extra = [
    ...(ok.some((r) => trendOf(r.result)) ? [TREND] : []),
    ...(ok.some((r) => r.result.details.selection) ? [SCREENING] : []),
    ...(backwardOf(ok) ? [BACKWARD] : []),
    ...(cutsOf(ok).length ? [SAMPLE_CUT] : []),
    ...(ok.some((r) => rocModel(r.result)) ? [APPARENT] : []),
  ];
  return {
    analysisId: output.spec.id,
    what: lessons.map((l) => `${several ? `${l.name}: ` : ""}${l.what} What it assumes: ${l.assumes.charAt(0).toLowerCase()}${l.assumes.slice(1)}`).join(" "),
    why: whyText(output, lessons, users, data),
    howToRead: [readText(output, lessons, users, data), dependsText(output, main, data), ...extra.map((e) => e.caution), missingText(output)].filter(Boolean).join(" "),
    viva: [...(main.some((r) => alternativesOf(r.result).length) ? BORDERLINE.viva : []), ...extra.flatMap((e) => e.viva), ...vivaFor(lessons)].slice(0, 5),
  };
}

export function teachingNotes(outputs: readonly AnalysisOutput[], data?: Dataset): TeachingNote[] {
  return outputs.flatMap((o) => teachingNote(o, data) ?? []);
}

/** The questions of each method in turn, so that every method used is represented; never more than five. */
function vivaFor(lessons: Lesson[]): TeachingNote["viva"] {
  const out: TeachingNote["viva"] = [];
  for (let i = 0; out.length < 5 && lessons.some((l) => i < l.viva.length); i++)
    for (const l of lessons)
      if (l.viva[i] && out.length < 5 && !out.some((q) => q.question === l.viva[i].question)) out.push(l.viva[i]);
  return out;
}

/** What a result is about: the variable for a table of many, nothing for a single test. */
function about(output: AnalysisOutput, key: string, data?: Dataset): string {
  const { spec } = output;
  if (spec.type !== "compare_groups" && spec.type !== "describe" && spec.type !== "correlation") return "";
  if (spec.type === "describe" && key.endsWith("__norm")) {
    const id = Object.keys(spec.norms ?? {}).find((x) => normKey(x) === key);
    const label = data?.columns.find((c) => c.id === id)?.label;
    if (label) return inSentence(label);
  }
  const summary = output.results.find((r) => r.key === `${key}_summary`)?.result.label ?? output.results.find((r) => r.key === key)?.result.label ?? "";
  if (/^Summary of /.test(summary)) return inSentence(summary.replace(/^Summary of /, ""));
  const row = output.results.findIndex((r) => r.key === key);
  const cell = spec.type === "correlation" ? output.tables[0]?.rows[row]?.[0]?.text : undefined;
  return cell ?? "";
}

/**
 * The reason starts from the question, the kind of outcome and the design. What the
 * data then showed (normal, skewed, small counts) decides between tests of one family.
 */
function whyText(output: AnalysisOutput, lessons: Lesson[], users: Map<Lesson, Keyed[]>, data?: Dataset): string {
  const out: string[] = [];
  const designs = new Set<string>();
  if (output.spec.rationale) out.push(output.spec.rationale.trim().replace(/([^.!?])$/, "$1."));
  for (const lesson of lessons) {
    const list = users.get(lesson) ?? [];
    if (output.spec.type === "describe" && lesson === lessonFor("describe")) { out.push("Every results chapter starts by describing who was studied, so that readers can judge whether the findings apply to their own patients."); continue; }
    const why = design(output, list, data);
    const verb = /\band the\b/.test(lesson.name) ? "were" : "was";
    // Tests that share a design differ only in what the data showed, so the design is given once.
    const told = designs.has(why);
    designs.add(why);
    if (!told) out.push(`${lesson.name} ${verb} used because ${why}.`);
    const reasons = new Map<string, string[]>();
    for (const { key, result } of list) {
      const named = result.choices.find((c) => /named in the plan$|^the plan named/.test(c));
      const chosen = result.choices.find((c) => /\bchosen because\b/.test(c));
      const said = named ?? chosen;
      if (!said) continue;
      const reason = named && !named.startsWith("the plan") ? "your plan asked for it" : [named, chosen?.replace(/^.*?\bchosen because /, "").replace(/ \(smallest [^)]*\)/, "")].filter(Boolean).join(", but ");
      reasons.set(reason, [...(reasons.get(reason) ?? []), about(output, key, data)].filter(Boolean));
    }
    if (told && !reasons.size) out.push(`${lesson.name} ${verb} used for the same reason.`);
    for (const [reason, names] of reasons) {
      if (told) { out.push(`${lesson.name} ${verb} used${names.length ? ` for ${listText([...new Set(names)])}` : ""} because ${reason}.`); continue; }
      const s = names.length ? `for ${listText([...new Set(names)])}, ${reason}` : reason;
      out.push(`${s.charAt(0).toUpperCase()}${s.slice(1)}.`);
    }
  }
  return [...new Set(out)].join(" ");
}

/** What about the question and the design calls for this method. */
function design(output: AnalysisOutput, list: Keyed[], data?: Dataset): string {
  const { spec } = output;
  const called = (id: string | undefined): string => { const c = data?.columns.find((x) => x.id === id); return c && !/^(outcome|event)$/i.test(c.label) ? `, ${inSentence(c.label)},` : ""; };
  const method = list[0]?.result.method ?? "";
  switch (spec.type) {
    case "describe": return "the patients were compared with a value that the resident took from the literature, and only that value was available, not the patients behind it";
    case "compare_groups": return separateGroups(method);
    case "paired":
      if (/^(student_t|welch_t|mann_whitney|anova|welch_anova|kruskal)$/.test(method)) return "the change in each patient was compared between separate groups";
      if (method === "linear_mixed_model") return "the same patients were measured several times, and this model allows for that and keeps patients who missed a measurement";
      return `the same patients were measured ${spec.measures.length > 2 ? "more than twice" : "twice"}, so the values are not independent`;
    case "correlation": return "the question is how closely two measurements move together in the same patients";
    case "regression": {
      const outcome = called(spec.outcome);
      const together = list.some((r) => r.key === "multi" || r.key === "full") && predictorsOf(spec).length > 1
        ? "several factors were studied together, each allowing for the others"
        : predictorsOf(spec).length > 1 ? "several factors were studied, one at a time" : "the question is how one factor relates to it";
      if (method === "linear_regression") return `the outcome${outcome} is a measurement and ${together}`;
      if (method === "cox") return `the outcome${outcome} is an event that takes time to happen, patients were followed for different lengths of time, and ${together}`;
      if (method === "robust_poisson") return `the outcome${outcome} has two possible values, a risk ratio was wanted instead of an odds ratio, and ${together}`;
      if (method === "poisson_regression" || method === "negative_binomial") return `the outcome${outcome} is a count and ${together}`;
      return `the outcome${outcome} has two possible values and ${together}${method === "firth_logistic" ? ", and Firth's correction was asked for, which protects the odds ratios when events are few" : ""}`;
    }
    case "survival":
      if (method === "incidence_rate") return "patients were followed for different lengths of time, and a rate allows for that and can be compared with other studies";
      if (method === "cox") return "the log-rank test says whether the curves differ but not by how much, and the hazard ratio gives the size of the difference";
      return `the question is how long patients went without the event${called(spec.event).replace(/,$/, "")}, and some had not had it when their follow-up ended`;
    case "roc": return `the marker is a measurement and the outcome${called(spec.outcome)} has two categories, and the curve shows how well every possible cut-off separates them`;
    case "diagnostic": return `a test was compared with a reference standard${called(spec.reference)} in the same patients`.replace(",,", ",");
    case "agreement":
      if (/kappa/.test(method)) return "the same patients were each placed in a category more than once, and some agreement is expected by chance";
      if (method === "cronbach") return "several items are meant to measure one thing, and the question is whether they hang together";
      if (method === "bland_altman") return "the same patients were measured in two ways, and the question is how far apart two readings can be";
      return "the same patients were measured more than once, and the question is how closely the readings agree";
  }
}
function separateGroups(method: string): string {
  if (/^(chi_square|chi_square_yates|fisher)$/.test(method)) return "separate groups of patients were compared on how often each category occurred";
  const groups = /^(student_t|welch_t|mann_whitney)$/.test(method) ? "two separate groups" : "three or more separate groups";
  return `${groups} of patients were compared on a measurement or score`;
}

/** The other tests that would have led to the other conclusion. */
function dependsText(output: AnalysisOutput, main: Keyed[], data?: Dataset): string {
  const list = main.filter((r) => alternativesOf(r.result).length);
  if (!list.length) return "";
  const each = list.slice(0, 3).map(({ key, result }) => {
    const name = about(output, key, data);
    return `${name ? `for ${name}, ` : ""}${theTest(result.label)} gave ${pText(result.p ?? 1)}, but ${listText(alternativesOf(result).map((a) => `${theTest(a.label)} gives ${pText(a.p)}`))}`;
  });
  return `The answer depends on the test: ${each.join("; ")}. Keep the test that was chosen before the result was seen, show the others, and call the finding borderline.`;
}

/** Said once for the whole analysis: missing values are never the reason for a method. */
function missingText(output: AnalysisOutput): string {
  const missing = sampleOf(output)?.missing ?? [];
  if (!missing.length) return "";
  const shown = missing.slice(0, 6).map((m) => `${inSentence(m.label)} (${formatNumber(m.count, "count")})`);
  const kept = output.results.some((r) => r.result.method === "linear_mixed_model" && r.result.status === "ok");
  return `Missing values: some patients had no value for ${listText(missing.length > shown.length ? [...shown, "some other variables"] : shown)}. ${kept ? "The mixed model used whatever measurements each patient had." : "They were left out only where the missing value was needed, so the number of patients can differ from one result to the next."}`;
}

function readText(output: AnalysisOutput, lessons: Lesson[], users: Map<Lesson, Keyed[]>, data?: Dataset): string {
  const out: string[] = [];
  const group = output.spec.type === "compare_groups" ? data?.columns.find((c) => c.id === (output.spec as { group: string }).group) : undefined;
  // "Yes − No" says little; "patients with asthma minus patients without asthma" does.
  const direction = (label: string): string => {
    const ends = label.split(" − ");
    return data && group && ends.length === 2 ? ends.map((end) => groupPhrase(data, group, end)).join(" minus ") : label;
  };
  for (const lesson of lessons.slice(0, 3)) {
    const list = users.get(lesson) ?? [];
    // One worked example for each method: the clearest result. A model left by backward selection is never the example.
    const rank = (r: Keyed): number => (r.key === "full" ? 2 : r.key === "multi" ? 1 : 0);
    const example = [...list].sort((a, b) => rank(b) - rank(a) || (a.result.p ?? 2) - (b.result.p ?? 2))[0];
    // The meaning of a P value is explained once, then only the verdict is given.
    if (example) out.push(explain(example.result, about(output, example.key, data), direction).replace(LONG, (said) => (out.some((t) => LONG.test(t)) ? (said.startsWith("If") ? "It is statistically significant." : "It is not statistically significant.") : said)));
    out.push(output.figures.length ? lesson.caution : lesson.caution.replace(" Look at the scatter plot.", ""));
  }
  return [...new Set(out)].filter(Boolean).join(" ");
}

const plain = (e: Estimate, digits: number): string => {
  const d = intervalDigits(e.value, e.ci, Math.abs(e.value) >= 100 ? 0 : digits);
  return `${formatNumber(e.value, "decimal", d)}${e.ci ? ` (${ciName(e.ci)} ${ciText(e.ci, d)})` : ""}`;
};
const percent = (v: number): string => `${formatNumber(v, "proportion")}%`;
const find = (r: StatResult, name: string): Estimate | undefined => r.estimates.find((e) => e.name === name);

/** "For age, …": the result in words a tired resident can repeat. */
function explain(r: StatResult, name: string, direction: (label: string) => string): string {
  const lead = name ? `Take ${name}: ` : "";
  const say = (s: string): string => (lead ? `${lead}${s}` : s.charAt(0).toUpperCase() + s.slice(1));
  switch (lessonKind(r.method)) {
    case "ratio": {
      const rows = (r.details.coefficients ?? []) as CoefficientRow[];
      const row = rows.filter((c) => c.term && c.ratio && c.ratioCi).sort((a, b) => a.p - b.p)[0];
      if (!row?.ratio || !row.ratioCi) return pMeaning(r.p);
      const ci = row.ratioCi;
      const d = effectDigits(row.ratio, ci);
      const kind = r.method === "cox" ? "hazard ratio" : /logistic/.test(r.method) ? "odds ratio" : r.method === "robust_poisson" ? "risk ratio" : "rate ratio";
      const inside = row.ratioCi.low <= 1 && row.ratioCi.high >= 1;
      return `Take ${row.label}: the ${kind} was ${formatNumber(row.ratio, "decimal", d)} (95% CI ${ciText(ci, d)}). A ratio of 1 means no effect, above 1 more of the outcome, below 1 less. ${inside ? "The interval includes 1, so an effect in either direction is possible." : "The interval does not include 1, so the finding is statistically significant."}`;
    }
    case "slope": {
      const rows = (r.details.coefficients ?? []) as CoefficientRow[];
      const row = rows.filter((c) => c.term).sort((a, b) => a.p - b.p)[0];
      if (!row) return pMeaning(r.p);
      return `Take ${row.label}: the coefficient was ${plain({ name: "", label: "", value: row.estimate, ci: row.ci }, 2)}. It is the average change in the outcome for one more unit of the factor, or against the baseline category, with the other factors held fixed. Zero means no effect.`;
    }
    case "auc": {
      const e = find(r, "auc") ?? r.estimates[0];
      return say(`the AUC was ${plain(e, 3)}. If you pick one patient with the outcome and one without, this is the chance that the marker ranks them correctly. A value of 0.5 is a coin toss and 1 is perfect.`);
    }
    case "accuracy": {
      const [a, b, c] = ["sensitivity", "specificity", "ppv"].map((n) => find(r, n)?.value);
      if (a === undefined || b === undefined) return "";
      return say(`the test was positive in ${percent(a)} of patients with the disease (sensitivity) and negative in ${percent(b)} of those without it (specificity).${c === undefined || !Number.isFinite(c) ? "" : ` Of the patients with a positive test, ${percent(c)} really had the disease (positive predictive value).`}`);
    }
    case "correlation": {
      const e = r.estimates[0];
      return say(`the coefficient was ${plain(e, 2)}. It runs from −1 to 1, and 0 means that the two do not move together.${r.method === "pearson" ? ` Its square, ${percent(e.value ** 2)}, is the share of the variation in one that goes with the other.` : ""} ${pMeaning(r.p)}`);
    }
    case "agreement": {
      const e = r.estimates[0];
      return say(`${r.method === "bland_altman" ? "the mean difference" : r.method === "icc" ? "the ICC" : r.method === "cronbach" ? "alpha" : "kappa"} was ${plain(e, r.method === "icc" || r.method === "cronbach" ? 3 : 2)}.${r.method === "bland_altman" && r.estimates[2] ? ` For a new patient, the two readings would be expected to differ by between ${formatNumber(r.estimates[1].value, "decimal")} and ${formatNumber(r.estimates[2].value, "decimal")} in 95 of 100 cases. Ask whether that is small enough for clinical use.` : ""}`);
    }
    case "survival": {
      if (r.method === "incidence_rate") {
        const e = r.estimates[r.estimates.length - 1];
        const { per, timeUnit } = r.details as { per: number; timeUnit: string };
        const d = rateDigits(e.value);
        return `The rate was ${formatNumber(e.value, "decimal", d)}${e.ci ? ` (95% CI ${ciText(e.ci, d)})` : ""}. That is the number of events you would expect if you followed patients for ${formatNumber(per, "count")} ${personTime(timeUnit)} in all.`;
      }
      if (r.p === undefined) return "Each step down in the curve is an event, and each small tick is a patient whose follow-up ended without one. The median is the time at which the curve crosses 50%. If it never does, the median is \"not reached\", which is a finding and not a fault.";
      return `The log-rank test gave ${pText(r.p)}. ${pMeaning(r.p, false)}`;
    }
    case "describe": return "Read the mean and SD together: in a bell-shaped variable about two thirds of patients lie within one SD of the mean and about 95% within two. For a median, half of the patients lie inside the interquartile range.";
    default: {
      const e = r.estimates.find((x) => /^(mean_difference|hodges_lehmann|odds_ratio|proportion_change)$/.test(x.name));
      const size = e && e.name !== "proportion_change" ? ` The estimated ${/ratio/.test(e.name) ? "odds ratio" : "difference"} ${/ratio/.test(e.name) ? "" : `(${direction(e.label.replace(/^[^(]*\((.*)\)$/, "$1"))}) `}was ${plain(e, 2)}.` : "";
      return `${say(r.p === undefined ? "see the table." : `the test gave ${pText(r.p)}.`)} ${pMeaning(r.p, false)}${size}`;
    }
  }
}

function pMeaning(p: number | undefined, print = true): string {
  if (p === undefined) return "";
  const head = print ? `Here ${pText(p)}. ` : "";
  return isSignificant(p)
    ? `${head}If there were truly nothing going on, a result this extreme would be rare (less than 1 in 20), so it is called statistically significant.`
    : `${head}A result like this could easily arise by chance, so it is not statistically significant. That does not prove that there is no effect: the study may have been too small to show it.`;
}

const LONG = /If there were truly nothing going on.*?called statistically significant\.|A result like this could easily.*?too small to show it\./;

type Kind = "ratio" | "slope" | "auc" | "accuracy" | "correlation" | "agreement" | "survival" | "describe" | "test";
function lessonKind(method: string): Kind {
  if (/^(logistic_regression|firth_logistic|cox|poisson_regression|robust_poisson|negative_binomial)$/.test(method)) return "ratio";
  if (method === "linear_regression") return "slope";
  if (method === "roc") return "auc";
  if (method === "diagnostic_accuracy") return "accuracy";
  if (/^(pearson|spearman|kendall)$/.test(method)) return "correlation";
  if (/^(kappa|weighted_kappa|fleiss_kappa|icc|bland_altman|cronbach)$/.test(method)) return "agreement";
  if (/^(kaplan_meier|logrank|incidence_rate)$/.test(method)) return "survival";
  return method === "describe" ? "describe" : "test";
}
