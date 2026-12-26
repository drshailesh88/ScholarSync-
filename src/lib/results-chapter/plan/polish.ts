/**
 * Improves the chapter's sentences without letting a model touch a number.
 * Every number is swapped for a numbered {{placeholder}} before the text leaves,
 * and a paragraph is accepted only if the placeholders come back complete and in
 * order, no new digit appears, and the filled-in text passes checkProse.
 */
import { z } from "zod";
import type { AnalysisOutput, CleaningChange, CleanResult } from "../types";
import { checkProse, fillPlaceholders } from "../write/prose";
import type { CallModel } from "./planLoop";
import { analysisSchema } from "./schema";

export interface PolishedParagraph {
  text: string;
  changed: boolean;
  /** Why the original wording was kept. */
  reason?: string;
}

const NUMBER = /\{\{[^{}]*\}\}|\d[\d,]*(?:\.\d+)?/g;
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;

export function maskNumbers(text: string): { masked: string; numbers: string[] } {
  const numbers: string[] = [];
  const masked = text.replace(NUMBER, (found) => {
    // A comma or full stop that ends the clause is not part of the number.
    const trailing = /,+$/.exec(found)?.[0] ?? "";
    numbers.push(trailing ? found.slice(0, -trailing.length) : found);
    return `{{${numbers.length}}}${trailing}`;
  });
  return { masked, numbers };
}

const SYSTEM = `You edit the results chapter of a medical thesis. You receive numbered paragraphs written by a program: correct, but stiff and repetitive. Rewrite each one so that it reads like a careful clinician wrote it.

Every number has been replaced by a placeholder such as {{1}}. The program puts the numbers back afterwards and rejects any paragraph where they moved, so in each paragraph:
- Use every placeholder exactly once and in the same order, and write no other digits or numbers in words.
- Keep every group, variable, unit and test name with the placeholder it belongs to.
- Keep every claim as it is: the direction (higher, lower), whether it was significant, and which group is which.

Write in the past tense and plain British medical English. Join choppy sentences, vary their openings, and cut filler. Report only: add no interpretation, cause, clinical meaning, reference or new claim. Leave a paragraph as it is when it already reads well.

Reply with one JSON object and nothing else: {"paragraphs": [{"id": number, "text": string}, ...]}, one entry for each paragraph received.`;

export function buildPolishPrompt(masked: string[]): { system: string; user: string } {
  return {
    system: SYSTEM,
    user: JSON.stringify({ paragraphs: masked.map((text, i) => ({ id: i + 1, text })) }, null, 1),
  };
}

const cellSchema = z.object({
  text: z.string(),
  values: z.array(z.number()).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  bold: z.boolean().optional(),
  indent: z.number().optional(),
  colSpan: z.number().optional(),
});
const intervalSchema = z.object({ low: z.number(), high: z.number(), level: z.number() });

/** What the browser sends back so that the rewritten numbers can be checked. */
export const analysisOutputSchema = z.object({
  spec: analysisSchema,
  results: z.array(
    z.object({
      key: z.string(),
      result: z.object({
        method: z.string(),
        label: z.string(),
        n: z.number(),
        statistic: z
          .object({ name: z.string(), value: z.number(), df: z.union([z.number(), z.tuple([z.number(), z.number()])]).optional() })
          .optional(),
        p: z.number().optional(),
        estimates: z.array(
          z.object({
            name: z.string(),
            label: z.string(),
            value: z.number(),
            se: z.number().optional(),
            ci: intervalSchema.optional(),
            p: z.number().optional(),
          }),
        ),
        details: z.record(z.string(), z.unknown()),
        choices: z.array(z.string()),
        assumptions: z.array(z.object({ name: z.string(), passed: z.boolean().nullable(), detail: z.string() })),
        warnings: z.array(z.string()),
        status: z.enum(["ok", "refused"]),
        refusal: z.string().optional(),
      }),
    }),
  ),
  tables: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      header: z.array(z.array(cellSchema)),
      rows: z.array(z.array(cellSchema)),
      footnotes: z.array(z.string()),
    }),
  ),
  figures: z.array(
    z.object({ id: z.string(), title: z.string(), legend: z.string(), svg: z.string(), width: z.number(), height: z.number() }),
  ),
  rCode: z.string(),
});

/** Patient-by-patient lists, drawings and code are not needed to check prose: leave them on the user's machine. */
export function outputsForPolish(outputs: readonly AnalysisOutput[]): AnalysisOutput[] {
  return outputs.map((output) => ({
    ...output,
    rCode: "",
    figures: output.figures.map((figure) => ({ ...figure, svg: "" })),
    results: output.results.map(({ key, result }) => ({
      key,
      result: { ...result, details: withoutLongLists(result.details) },
    })),
  }));
}

/** What checkProse needs to trace "3 records were removed": which rule touched which row, never the values. */
export const cleaningSchema = z.array(z.object({ rule: z.string().max(60), row: z.number().nullable(), needsReview: z.boolean() })).max(50_000);
export type CleaningTrace = z.infer<typeof cleaningSchema>;

export function cleaningForPolish(clean: Pick<CleanResult, "changes">): CleaningTrace {
  return clean.changes.map(({ rule, row, needsReview }) => ({ rule, row, needsReview }));
}

const LONGEST_LIST = 40;

function withoutLongLists(details: Record<string, unknown>): Record<string, unknown> {
  const trim = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.length > LONGEST_LIST ? [] : value.map(trim);
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, inner]) => (PER_PATIENT.test(key) ? [] : [[key, trim(inner)]])),
    );
  };
  return Object.fromEntries(Object.entries(details).flatMap(([key, value]) => (PER_PATIENT.test(key) ? [] : [[key, trim(value)]])));
}
const PER_PATIENT = /^(rowIndex|droppedRows|residuals?|fitted|leverage|ranks|values|times|scores)$/;

const replySchema = z.object({ paragraphs: z.array(z.object({ id: z.number(), text: z.string() })) });

export async function polishParagraphs(
  paragraphs: string[],
  outputs: readonly AnalysisOutput[],
  callModel: CallModel,
  cleaning?: CleaningTrace,
): Promise<PolishedParagraph[]> {
  const masks = paragraphs.map(maskNumbers);
  const { system, user } = buildPolishPrompt(masks.map((mask) => mask.masked));
  const reply = await callModel(system, user);
  const rewritten = readReply(reply);
  const clean = cleaning && { changes: cleaning.map((change): CleaningChange => ({ ...change, columnId: null, before: null, after: null, reason: "" })) };
  return paragraphs.map((original, i) => {
    const text = rewritten.get(i + 1)?.trim();
    if (!text) return { text: original, changed: false, reason: "No rewrite was returned." };
    const reason = whyRejected(masks[i], text);
    if (reason) return { text: original, changed: false, reason };
    const filled = text.replace(PLACEHOLDER, (token) => masks[i].numbers[Number(token.slice(2, -2)) - 1]);
    const check = checkProse(fillPlaceholders(filled, outputs).text, outputs, clean);
    if (!check.ok) return { text: original, changed: false, reason: check.problems[0]?.message ?? "It failed the number check." };
    return { text: filled, changed: filled !== original };
  });
}

function readReply(reply: string): Map<number, string> {
  try {
    const parsed = replySchema.parse(JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)));
    return new Map(parsed.paragraphs.map((p) => [p.id, p.text]));
  } catch {
    return new Map();
  }
}

function whyRejected({ masked, numbers }: { masked: string; numbers: string[] }, text: string): string | undefined {
  const found = text.match(PLACEHOLDER) ?? [];
  const inOrder = found.length === numbers.length && found.every((token, i) => token === `{{${i + 1}}}`);
  if (!inOrder) return "The rewrite dropped, repeated or moved a number.";
  if (/\p{N}|[{}]/u.test(text.replace(PLACEHOLDER, ""))) return "The rewrite added a number.";
  if (directions(text) !== directions(masked)) return "The rewrite may have changed a direction or a significance.";
  return undefined;
}

const UP = /^(higher|greater|larger|longer|older|more|increased?|increases|rose|rise|above|exceeded|taller|heavier)$/;
const DOWN = /^(lower|smaller|shorter|younger|less|fewer|decreased?|decreases|fell|fall|below|reduced|reduction)$/;
const NOT = /^(no|not|non|nor|neither|without|never|insignificant|nonsignificant)$/;

/** Counts of up, down and negating words; a rewrite must keep them. */
function directions(text: string): string {
  const words = text.toLowerCase().split(/[^a-z]+/);
  return [UP, DOWN, NOT].map((pattern) => words.filter((word) => pattern.test(word)).length).join("/");
}
