/**
 * Section and table headings. The writer prints "objective" as a section
 * heading and "title" over each table, so both must read like a thesis: they
 * name the variables, they are not instructions, and they do not claim causes.
 */
import type { AnalysisPlan, AnalysisSpec } from "../types";
import type { PlanContext } from "./context";

export interface HeadingNames {
  label(id: string): string;
  /** Labels of the categories, in order; empty for measurements. */
  levels(id: string): string[];
}

export function headingNames(context: PlanContext, derivations: AnalysisPlan["derivations"]): HeadingNames {
  const known = new Map<string, { label: string; levels: string[] }>();
  for (const c of [...context.columns, ...derivations]) {
    known.set(c.id, { label: c.label.trim() || c.id, levels: (c.levels ?? []).map((level) => String(level.label)) });
  }
  return { label: (id) => midSentence(known.get(id)?.label ?? id), levels: (id) => known.get(id)?.levels ?? [] };
}

/** A neutral heading built from the analysis itself. */
export function headingFor(spec: AnalysisSpec, names: HeadingNames): string {
  const list = (ids: string[], many: string): string => (ids.length > 3 ? many : joined(ids.map(names.label)));
  const by = (id: string | undefined): string => (id === undefined ? "" : ` ${groupsOf(id, names)}`);
  switch (spec.type) {
    case "describe":
      return spec.variables.length > 3 ? "Characteristics of the study population" : `${capital(list(spec.variables, ""))} in the study population`;
    case "compare_groups":
      return `Comparison of ${list(spec.variables, "patient characteristics")} ${groupsOf(spec.group, names)}`;
    case "paired":
      return `Change in ${commonLabel(spec.measures.map(names.label))} over time${by(spec.group)}`;
    case "correlation": {
      const within = spec.by === undefined ? "" : `, overall and by ${names.label(spec.by)}`;
      return spec.with
        ? `Correlation of ${list(spec.variables, "the study variables")} with ${list(spec.with, "the other measurements")}${within}`
        : `Correlation between ${list(spec.variables, "the study variables")}${within}`;
    }
    case "regression":
      return spec.predictors.length === 1
        ? `Association of ${names.label(spec.predictors[0])} with ${names.label(spec.outcome)}`
        : `Factors associated with ${names.label(spec.outcome)}`;
    case "survival":
      return `Time to ${names.label(spec.event)}${by(spec.group)}`;
    case "roc":
      return `Discrimination of ${names.label(spec.outcome)} by ${list(spec.markers, "the study markers")}${spec.models?.length ? ", singly and combined" : ""}`;
    case "diagnostic":
      return `Diagnostic accuracy of ${list(spec.tests, "the study tests")} against ${names.label(spec.reference)}`;
    case "agreement":
      return `Agreement between ${list(spec.raters, "the ratings")}`;
  }
}

const INSTRUCTION =
  /^(to\s+)?(describe|compare|check|adjust|identify|estimate|evaluate|assess|examine|determine|show|explore|investigate|analy[sz]e|build|predict|quantify|report|summari[sz]e|find|see|look|allow|control for|answer|confirm|repeat|measure (the|how|whether)|test (whether|if|the|for|each)|screen (the|for|each|candidate))\b/i;
const QUESTION = /\?|^(how|whether|what|which|does|do|did|is|are|can)\b/i;
const CAUSAL =
  /\b(?<!side |adverse |random |fixed )(effects?|impact|influence|benefits?) (of|on)\b|\b(caus(es(?! (of|and|or)\b|[,;:.]|$)|ed by|ing)|leads? to|led to|results? in|resulted in|due to|improves?|improved by|reduces|increases|decreases|prevents|protects|worsens|affects|affecting|influences|influencing)\b(?! of (death|failure|fever|infertility|mortality|admission|bleeding))/i;

export function isThesisHeading(text: string): boolean {
  const heading = text.trim();
  return heading.length > 0 && !INSTRUCTION.test(heading) && !QUESTION.test(heading) && !CAUSAL.test(heading);
}

/** Keeps the plan's own headings where they are fit to print, and mends or replaces the rest. */
export function withHeadings(plan: AnalysisPlan, context: PlanContext): AnalysisPlan {
  const names = headingNames(context, plan.derivations);
  return {
    ...plan,
    analyses: plan.analyses.map((spec) => {
      const own = mended(spec.title);
      const title = isThesisHeading(own) ? own : headingFor(spec, names);
      const asked = spec.objective === undefined ? undefined : mended(spec.objective);
      return { ...spec, title, ...(asked === undefined ? {} : { objective: isThesisHeading(asked) ? asked : title }) };
    }),
  };
}

/** Drops "Primary:" and turns "effect of A on B" into "association of A with B". */
function mended(text: string): string {
  const plain = text
    .trim()
    .replace(/^(co-)?(primary|secondary|main|exploratory|further|other|subgroup|sensitivity)( and secondary)?( (objectives?|outcomes?|analys[ie]s|aims?|end ?points?))?\s*:\s*/i, "")
    .replace(/\b(prognostic|predictive|diagnostic) (effects?|impact|influence)\b/gi, "$1 value")
    .replace(/\b(?<!side |adverse |random |fixed )(effects?|impact|influence) of (.+?) on\b/gi, "association of $2 with")
    .replace(/\.$/, "");
  return capital(plain);
}

/** Things a patient can be said to have. */
const CONDITION = /\b(infection|sepsis|death|complications?|recurrence|relapse|diabetes|hypertension|an(a)?emia|disease|bleeding|leak|failure|readmission|syndrome|cancer|carcinoma|tumou?r|metastas[ie]s|fever|pain|delirium|thrombosis|embolism|stroke|h(a)?emorrhage|injury|fracture|pneumonia|delivery|abortion|miscarriage|pre-?eclampsia|\p{L}{4,}(itis|osis|emia|uria|pathy))\b/iu;

/** "between drug A and drug B", "between patients with and without sepsis", or "by site". */
function groupsOf(id: string, names: HeadingNames): string {
  const levels = names.levels(id);
  const label = names.label(id);
  const plain = levels.map((level) => level.trim().toLowerCase());
  if (plain.length === 2 && plain.includes("yes") && plain.includes("no") && CONDITION.test(label)) return `between patients with and without ${label}`;
  const readable = plain.length >= 2 && plain.length <= 3 && plain.every((level) => /^\p{L}{2}/u.test(level) && !/^(code|yes|no)\b/.test(level));
  return readable ? `between ${joined(levels.map((level) => midSentence(level.trim())))}` : `by ${label}`;
}

/** Headings of repeated columns share most words: "Hb pre", "Hb post" is "Hb". */
function commonLabel(labels: string[]): string {
  const split = labels.map((label) => label.split(/[\s_/,()-]+/).filter(Boolean));
  const common = split[0].filter((word) => split.every((other) => other.some((w) => w.toLowerCase() === word.toLowerCase())));
  return common.length > 0 ? common.join(" ") : labels[0];
}

/** Ordinary words lose their capital inside a sentence; names and abbreviations keep it. */
const ORDINARY =
  /^(Age|Sex|Gender|Group|Arm|Treatment|Death|Died|Mortality|Infection|Complications?|Recurrence|Relapse|Length|Duration|Time|Hospital|Outcome|Response|Pain|Weight|Height|Severity|Stage|Grade|Smoking|Smoker|Diabetes|Diabetic|Hypertension|Male|Female|Control|Cases?|Surgery|Surgical|Wound|Blood|Serum|Plasma|Total|Any|Baseline|Survival|Disease|Status|Vital|Operative|Change|Early|Late|Patients?|Readmission|Bleeding|Sepsis|Anaemia|Anemia|Satisfaction|Score|Study|Type|Site|Intervention|Placebo|Standard)\b/;
function midSentence(text: string): string {
  return ORDINARY.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
}
function capital(text: string): string {
  // eGFR and hs-CRP keep their own spelling.
  return /^\p{Ll}[^\s\p{Lu}]*(\s|$)/u.test(text) ? text[0].toUpperCase() + text.slice(1) : text;
}
function joined(items: string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
