"use server";

/**
 * Keeps finished chapters. The spreadsheet itself never reaches the server:
 * what arrives is the column summary, the plan, the results and the text, and
 * anything that lists patients one by one is dropped again here.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ChapterRecord, RecordSummary, StudioDocument } from "@/components/results-chapter/adapters";
import { createDocument, saveDocumentContent } from "@/lib/actions/documents";
import { createProject, getProject } from "@/lib/actions/projects";
import { getCurrentUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { datasets, statisticalAnalyses } from "@/lib/db/schema";
import { analysisOutputSchema, outputsForPolish } from "@/lib/results-chapter/plan/polish";
import { plannerProfileSchema } from "@/lib/results-chapter/plan/profileText";
import { analysisPlanSchema } from "@/lib/results-chapter/plan/schema";
import type { AnalysisOutput, AnalysisSpec } from "@/lib/results-chapter/types";

/** `datasets.storage_path` is required, and here says that there is no stored file. */
const NOT_UPLOADED = "not-uploaded";
/** The row of `statistical_analyses` that holds the plan and the chapter around the analyses. */
const CHAPTER = "results_chapter";
const FILE_TYPES = ["csv", "xlsx", "xls", "sav", "dta", "tsv"] as const;

const text = z.string().max(20_000);
const chapterSchema = z.object({
  title: text,
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        z.object({ type: z.literal("heading"), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), text }),
        z.object({ type: z.literal("paragraph"), text }),
        z.object({ type: z.literal("table"), tableId: text }),
        z.object({ type: z.literal("figure"), figureId: text }),
      ]),
    )
    .max(1_000),
  methodsParagraph: text,
  teaching: z
    .array(z.object({ analysisId: text, what: text, why: text, howToRead: text, viva: z.array(z.object({ question: text, answer: text })).max(40) }))
    .max(200),
  rScript: z.string().max(1_000_000),
  warnings: z.array(text).max(500),
});
const recordSchema = z.object({
  fileName: z.string().min(1).max(300),
  fileSize: z.number().int().nonnegative(),
  profile: plannerProfileSchema,
  plan: analysisPlanSchema,
  outputs: z.array(analysisOutputSchema).min(1).max(60),
  chapter: chapterSchema,
});

/** Uses the given project if it is this person's own, and makes one otherwise. */
async function ownProject(projectId: number | null, title: string): Promise<number> {
  if (projectId !== null && (await getProject(projectId))) return projectId;
  return (await createProject({ title: title.slice(0, 200), project_type: "thesis" })).id;
}

export async function sendChapterToStudio(projectId: number | null, { title, content, plainText }: StudioDocument): Promise<number> {
  const id = await ownProject(projectId, title);
  const document = await createDocument(id, title);
  await saveDocumentContent({
    documentId: document.id,
    title,
    editor_content: content,
    plain_text_content: plainText,
    word_count: plainText.split(/\s+/).filter(Boolean).length,
  });
  return id;
}

function columnsUsed(spec: AnalysisSpec): string[] {
  switch (spec.type) {
    case "describe":
      return spec.variables;
    case "compare_groups":
      return [spec.group, ...spec.variables];
    case "paired":
      return [...spec.measures, ...(spec.group ? [spec.group] : [])];
    case "correlation":
      return [...spec.variables, ...(spec.with ?? [])];
    case "regression":
      return [spec.outcome, ...(spec.time ? [spec.time] : []), ...spec.predictors];
    case "survival":
      return [spec.time, spec.event, ...(spec.group ? [spec.group] : [])];
    case "roc":
      return [spec.outcome, ...spec.markers];
    case "diagnostic":
      return [spec.reference, ...spec.tests];
    case "agreement":
      return spec.raters;
  }
}

export async function keepChapter(projectId: number | null, input: ChapterRecord): Promise<number> {
  const userId = await getCurrentUserId();
  const { fileName, fileSize, profile, plan, outputs, chapter } = recordSchema.parse(input);
  const id = await ownProject(projectId, plan.studyTitle ?? plan.question);
  const extension = fileName.split(".").pop()?.toLowerCase();

  await db.transaction(async (tx) => {
    const [dataset] = await tx
      .insert(datasets)
      .values({
        projectId: id,
        userId,
        name: fileName,
        storagePath: NOT_UPLOADED,
        fileType: FILE_TYPES.find((t) => t === extension),
        fileSizeBytes: fileSize,
        detectedColumns: profile.columns.map(({ id: columnId, label, kind, unit }) => ({ id: columnId, label, kind, unit })),
        rowCount: profile.rows,
        columnCount: profile.columns.length,
        missingValues: Object.fromEntries(profile.columns.map((c) => [c.id, c.missing])),
        dataSummary: profile,
      })
      .returning({ id: datasets.id });
    const shared = { datasetId: dataset.id, projectId: id, codeLanguage: "r" };
    await tx.insert(statisticalAnalyses).values([
      { ...shared, analysisType: CHAPTER, variables: profile.columns.map((c) => c.id), parameters: plan, results: chapter, interpretation: chapter.methodsParagraph, generatedCode: chapter.rScript },
      ...outputsForPolish(outputs).map((output, i) => ({
        ...shared,
        analysisType: output.spec.type,
        variables: columnsUsed(output.spec),
        parameters: output.spec,
        results: { results: output.results, tables: output.tables, figures: output.figures },
        generatedCode: outputs[i].rCode,
        status: output.results.every((r) => r.result.status === "refused") ? ("failed" as const) : ("completed" as const),
      })),
    ]);
  });
  return id;
}

export async function listChapters(): Promise<RecordSummary[]> {
  const userId = await getCurrentUserId();
  const rows = await db
    .select({ id: datasets.id, fileName: datasets.name, patients: datasets.rowCount, createdAt: datasets.createdAt, plan: statisticalAnalyses.parameters })
    .from(datasets)
    .innerJoin(statisticalAnalyses, and(eq(statisticalAnalyses.datasetId, datasets.id), eq(statisticalAnalyses.analysisType, CHAPTER)))
    .where(eq(datasets.userId, userId))
    .orderBy(desc(datasets.createdAt))
    .limit(20);
  return rows.flatMap(({ plan, ...row }) => {
    const parsed = analysisPlanSchema.safeParse(plan);
    if (!parsed.success) return [];
    return [
      {
        id: row.id,
        title: parsed.data.studyTitle ?? parsed.data.question,
        fileName: row.fileName,
        patients: row.patients ?? 0,
        analyses: parsed.data.analyses.length,
        createdAt: (row.createdAt ?? new Date()).toISOString(),
      },
    ];
  });
}

export async function openChapter(datasetId: number): Promise<ChapterRecord> {
  const userId = await getCurrentUserId();
  const [dataset] = await db
    .select()
    .from(datasets)
    .where(and(eq(datasets.id, z.number().int().parse(datasetId)), eq(datasets.userId, userId)))
    .limit(1);
  if (!dataset) throw new Error("Chapter not found");
  const rows = await db.select().from(statisticalAnalyses).where(eq(statisticalAnalyses.datasetId, dataset.id)).orderBy(asc(statisticalAnalyses.id));
  const whole = rows.find((r) => r.analysisType === CHAPTER);
  if (!whole) throw new Error("Chapter not found");
  const outputs: AnalysisOutput[] = rows
    .filter((r) => r !== whole)
    .map((r) => analysisOutputSchema.parse({ spec: r.parameters, ...(r.results as object), rCode: r.generatedCode ?? "" }));
  const { fileName, fileSize, profile, plan, chapter } = recordSchema.parse({
    fileName: dataset.name,
    fileSize: dataset.fileSizeBytes ?? 0,
    profile: dataset.dataSummary,
    plan: whole.parameters,
    outputs,
    chapter: whole.results,
  });
  return { fileName, fileSize, profile, plan, outputs, chapter: { ...chapter, tables: outputs.flatMap((o) => o.tables), figures: outputs.flatMap((o) => o.figures) } };
}
