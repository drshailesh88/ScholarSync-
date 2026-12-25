/**
 * AI-Powered Data Extraction Pipeline
 *
 * Replicates Scholara/Silvi's extraction approach:
 * - User defines extraction schema (columns + descriptions)
 * - AI extracts values from paper text
 * - Every extraction linked to source quote
 * - Results populate a structured data table
 */

import { generateObject } from "ai";
import { getModel } from "@/lib/ai/models";
import {
  getDataExtractionPrompt,
  getChunkedDataExtractionPrompt,
} from "@/lib/ai/prompts/systematic-review";
import { db } from "@/lib/db";
import {
  comparisonMatrices,
  matrixColumns,
  matrixCells,
  paperChunks,
} from "@/lib/db/schema";
import { eq, asc } from "drizzle-orm";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ExtractionField {
  field: string;
  description: string;
  type: "text" | "number" | "boolean" | "select";
}

export interface ExtractionResult {
  field: string;
  value: string | null;
  sourceQuote: string;
  confidence: number;
  sourceChunkId?: number;
  /** Different values found elsewhere in the paper, most confident first. */
  alternatives?: Array<Omit<ExtractionResult, "field" | "alternatives">>;
}

export interface ChunkInfo {
  chunkId: number;
  chunkIndex: number;
  text: string;
  sectionType: string | null;
  pageNumber: number | null;
}

export interface PaperExtraction {
  paperId: number;
  title: string;
  extractions: ExtractionResult[];
  chunks?: ChunkInfo[];
  /** How much of the paper the model was shown. */
  coverage?: ExtractionCoverage;
  /** Why nothing could be extracted, when the whole paper failed. */
  error?: string;
}

/** How much of a paper was read, and which parts were not. */
export interface ExtractionCoverage {
  /** True only when every character of the paper was shown to the model. */
  complete: boolean;
  totalChars: number;
  readChars: number;
  /** Number of model calls the paper was split into. */
  windows: number;
  failedWindows: number;
  /** Parts not read. `start` and `end` are offsets into the chunk's text. */
  unread: Array<{ chunkId: number; start: number; end: number; reason: string }>;
}

/** A chunk, or a slice of one, that goes into a model call. */
export interface WindowSegment extends ChunkInfo {
  start: number;
  end: number;
}

// ---------------------------------------------------------------------------
// Schema for AI output
// ---------------------------------------------------------------------------

const extractionOutputSchema = z.object({
  extractions: z.array(
    z.object({
      field: z.string(),
      value: z.string().nullable(),
      sourceQuote: z.string(),
      confidence: z.number().min(0).max(1),
    })
  ),
});

// ---------------------------------------------------------------------------
// Splitting a paper into windows the model can read, and merging the answers
// ---------------------------------------------------------------------------

/** Characters of chunked full text per model call. */
const CHUNKED_WINDOW_CHARS = 60000;
/** getDataExtractionPrompt() cuts its text at this length, so never send more. */
const PLAIN_WINDOW_CHARS = 15000;
/** Repeated between neighbouring windows so no sentence is only seen in halves. */
const WINDOW_OVERLAP_CHARS = 2000;
const WINDOW_CONCURRENCY = 3;

/**
 * Splits a paper into overlapping windows of at most `maxChars` characters.
 * Every character lands in at least one window. A paper that fits gives one
 * window holding its chunks unchanged.
 */
export function planExtractionWindows(
  chunks: ChunkInfo[],
  maxChars: number,
  overlap: number
): WindowSegment[][] {
  const fullText = chunks.map((c) => c.text).join("");
  const total = fullText.length;
  const maxShift = Math.floor(overlap / 4);
  const windows: WindowSegment[][] = [];

  let from = 0;
  while (from < total) {
    let to = Math.min(from + maxChars, total);
    if (to < total) to = nearestSpace(fullText, to, -1, maxShift);

    const segments: WindowSegment[] = [];
    let offset = 0;
    for (const chunk of chunks) {
      const start = Math.max(0, from - offset);
      const end = Math.min(chunk.text.length, to - offset);
      if (start < end) {
        segments.push({ ...chunk, text: chunk.text.slice(start, end), start, end });
      }
      offset += chunk.text.length;
    }
    windows.push(segments);

    if (to >= total) break;
    from = nearestSpace(fullText, to - overlap, 1, maxShift);
  }

  return windows;
}

/** Moves a cut to the nearest space in one direction, or leaves it in place. */
function nearestSpace(text: string, at: number, step: 1 | -1, maxShift: number): number {
  for (let shift = 0; shift <= maxShift; shift++) {
    const position = at + step * shift;
    if (/\s/.test(text.charAt(position))) return position;
  }
  return at;
}

/**
 * Shows the whole paper to the model, one window at a time, and merges the
 * answers. A window that fails twice is reported in `coverage.unread`.
 * Throws only if nothing at all could be read.
 */
async function extractFromWindows(
  schema: ExtractionField[],
  chunks: ChunkInfo[],
  maxChars: number,
  readWindow: (segments: WindowSegment[]) => Promise<ExtractionResult[]>
): Promise<{ extractions: ExtractionResult[]; coverage: ExtractionCoverage }> {
  const planned = planExtractionWindows(chunks, maxChars, WINDOW_OVERLAP_CHARS);
  // An empty paper still gets one call, as it always has.
  const windows = planned.length > 0 ? planned : [[]];
  const answers: ExtractionResult[][] = windows.map(() => []);
  const failures = new Map<number, unknown>();

  let next = 0;
  async function worker() {
    while (next < windows.length) {
      const index = next++;
      try {
        answers[index] = await readWindow(windows[index]).catch(() =>
          readWindow(windows[index])
        );
      } catch (error) {
        failures.set(index, error);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(WINDOW_CONCURRENCY, windows.length) }, worker)
  );

  if (failures.size === windows.length) throw failures.get(0);

  return {
    extractions: mergeExtractions(schema, answers),
    coverage: measureCoverage(chunks, windows, failures),
  };
}

/** Ways a model says "not here" in words, although the prompt asks for null. */
const PLACEHOLDER_VALUE =
  /^(null|n\/?a|-+|—|not (reported|found|stated|specified|mentioned|provided|available|applicable|given|described)\b\D{0,40})?\.?$/i;

function isFound(value: string | null): value is string {
  return value !== null && !PLACEHOLDER_VALUE.test(value.trim());
}

/**
 * One result per field. A found value beats "not found"; among found values the
 * most confident wins, and any different value is kept in `alternatives`.
 */
function mergeExtractions(
  schema: ExtractionField[],
  answers: ExtractionResult[][]
): ExtractionResult[] {
  const normalise = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
  const schemaNames = new Map(schema.map((f) => [normalise(f.field), f.field]));

  const byField = new Map<string, ExtractionResult[]>();
  for (const result of answers.flat()) {
    const field = schemaNames.get(normalise(result.field)) ?? result.field;
    byField.set(field, [...(byField.get(field) ?? []), { ...result, field }]);
  }

  return [...byField.values()].map((candidates) => {
    const found = candidates.filter((c) => isFound(c.value));
    const ranked = (found.length > 0 ? found : candidates).sort(
      (a, b) => b.confidence - a.confidence
    );
    const best = ranked[0];
    const seen = new Set([normalise(best.value ?? "")]);
    const alternatives: NonNullable<ExtractionResult["alternatives"]> = [];
    for (const { field: _field, ...other } of found.length > 0 ? ranked : []) {
      const key = normalise(other.value ?? "");
      if (seen.has(key)) continue;
      seen.add(key);
      alternatives.push(other);
    }
    return alternatives.length > 0 ? { ...best, alternatives } : best;
  });
}

function measureCoverage(
  chunks: ChunkInfo[],
  windows: WindowSegment[][],
  failures: Map<number, unknown>
): ExtractionCoverage {
  const unread: ExtractionCoverage["unread"] = [];
  let totalChars = 0;

  // A window's segments are in paper order, so each chunk's read ranges are too.
  const segments = windows.flatMap((window, index) =>
    window.map((segment) => ({ ...segment, index }))
  );

  for (const chunk of chunks) {
    totalChars += chunk.text.length;
    const own = segments.filter((s) => s.chunkId === chunk.chunkId);
    const addGap = (start: number, end: number) => {
      const failed = own.find((s) => failures.has(s.index) && s.start < end && s.end > start);
      const error = failed && failures.get(failed.index);
      unread.push({
        chunkId: chunk.chunkId,
        start,
        end,
        reason: error instanceof Error ? error.message : "Extraction failed",
      });
    };

    let readTo = 0;
    for (const segment of own) {
      if (failures.has(segment.index)) continue;
      if (segment.start > readTo) addGap(readTo, segment.start);
      readTo = Math.max(readTo, segment.end);
    }
    if (readTo < chunk.text.length) addGap(readTo, chunk.text.length);
  }

  const unreadChars = unread.reduce((sum, gap) => sum + gap.end - gap.start, 0);
  return {
    complete: unread.length === 0,
    totalChars,
    readChars: totalChars - unreadChars,
    windows: windows.length,
    failedWindows: failures.size,
    unread,
  };
}

// ---------------------------------------------------------------------------
// Extract data from a single paper
// ---------------------------------------------------------------------------

/** Extracts from plain text of any length and reports how much of it was read. */
export async function extractDataFromPaperWithCoverage(
  schema: ExtractionField[],
  title: string,
  textContent: string
): Promise<{ extractions: ExtractionResult[]; coverage: ExtractionCoverage }> {
  const wholeText: ChunkInfo = {
    chunkId: 0,
    chunkIndex: 0,
    text: textContent,
    sectionType: null,
    pageNumber: null,
  };

  return extractFromWindows(schema, [wholeText], PLAIN_WINDOW_CHARS, async (segments) => {
    const { object } = await generateObject({
      model: getModel(),
      schema: extractionOutputSchema,
      prompt: getDataExtractionPrompt(schema, title, segments.map((s) => s.text).join("")),
    });
    return object.extractions;
  });
}

/**
 * Same, returning only the values. A bare list cannot say that part of the paper
 * is missing, so this throws if any part was not read.
 */
export async function extractDataFromPaper(
  schema: ExtractionField[],
  title: string,
  textContent: string
): Promise<ExtractionResult[]> {
  const { extractions, coverage } = await extractDataFromPaperWithCoverage(
    schema,
    title,
    textContent
  );
  if (!coverage.complete) {
    throw new Error(
      `${coverage.totalChars - coverage.readChars} of ${coverage.totalChars} characters ` +
        `of "${title}" were not read: ${coverage.unread[0].reason}`
    );
  }
  return extractions;
}

// ---------------------------------------------------------------------------
// Schema for AI output (with chunk source linking)
// ---------------------------------------------------------------------------

const chunkedExtractionOutputSchema = z.object({
  extractions: z.array(
    z.object({
      field: z.string(),
      value: z.string().nullable(),
      sourceChunkId: z.number(),
      sourceQuote: z.string(),
      confidence: z.number().min(0).max(1),
    })
  ),
});

// ---------------------------------------------------------------------------
// Fetch chunks for a paper
// ---------------------------------------------------------------------------

export async function getPaperChunks(paperId: number): Promise<ChunkInfo[]> {
  const chunks = await db
    .select({
      chunkId: paperChunks.id,
      chunkIndex: paperChunks.chunk_index,
      text: paperChunks.text,
      sectionType: paperChunks.section_type,
      pageNumber: paperChunks.page_number,
    })
    .from(paperChunks)
    .where(eq(paperChunks.paper_id, paperId))
    .orderBy(asc(paperChunks.chunk_index));

  return chunks;
}

// ---------------------------------------------------------------------------
// Extract data from a single paper using full-text chunks (source-linked)
// ---------------------------------------------------------------------------

export async function extractDataFromPaperWithChunks(
  schema: ExtractionField[],
  title: string,
  paperId: number
): Promise<{
  extractions: ExtractionResult[];
  chunks: ChunkInfo[];
  coverage: ExtractionCoverage;
}> {
  const chunks = await getPaperChunks(paperId);

  if (chunks.length === 0) {
    // Fall back to basic extraction if no chunks available
    throw new Error(
      `No full-text chunks found for paper ${paperId}. Upload and process the PDF first.`
    );
  }

  const { extractions, coverage } = await extractFromWindows(
    schema,
    chunks,
    CHUNKED_WINDOW_CHARS,
    async (segments) => {
      const { object } = await generateObject({
        model: getModel(),
        schema: chunkedExtractionOutputSchema,
        prompt: getChunkedDataExtractionPrompt(schema, title, segments),
      });
      return object.extractions;
    }
  );

  return { extractions, chunks, coverage };
}

// ---------------------------------------------------------------------------
// Batch extract with full-text chunks
// ---------------------------------------------------------------------------

export async function batchExtractDataWithChunks(
  projectId: number,
  matrixName: string,
  schema: ExtractionField[],
  papers: Array<{ paperId: number; title: string }>,
  onProgress?: (completed: number, total: number) => void
): Promise<PaperExtraction[]> {
  const matrixId = await getOrCreateMatrix(projectId, matrixName, schema);
  const results: PaperExtraction[] = [];

  for (let i = 0; i < papers.length; i++) {
    const paper = papers[i];
    try {
      const { extractions, chunks, coverage } = await extractDataFromPaperWithChunks(
        schema,
        paper.title,
        paper.paperId
      );

      await saveExtractionToMatrix(matrixId, paper.paperId, extractions);

      results.push({
        paperId: paper.paperId,
        title: paper.title,
        extractions,
        chunks,
        coverage,
      });
    } catch (error) {
      // Carry on with the other papers, but say why this one is empty
      results.push({
        paperId: paper.paperId,
        title: paper.title,
        extractions: [],
        error: error instanceof Error ? error.message : "Extraction failed",
      });
    }

    onProgress?.(i + 1, papers.length);
  }

  return results;
}

// ---------------------------------------------------------------------------
// Create or get extraction matrix for a project
// ---------------------------------------------------------------------------

export async function getOrCreateMatrix(
  projectId: number,
  name: string,
  schema: ExtractionField[]
): Promise<number> {
  // Check if matrix exists
  const existing = await db
    .select()
    .from(comparisonMatrices)
    .where(eq(comparisonMatrices.projectId, projectId))
    .limit(1);

  let matrixId: number;

  if (existing.length > 0) {
    matrixId = existing[0].id;
  } else {
    const [created] = await db
      .insert(comparisonMatrices)
      .values({ projectId, name })
      .returning({ id: comparisonMatrices.id });
    matrixId = created.id;

    // Create columns from schema
    for (let i = 0; i < schema.length; i++) {
      await db.insert(matrixColumns).values({
        matrixId,
        name: schema[i].field,
        sortOrder: i,
        columnType: schema[i].type,
      });
    }
  }

  return matrixId;
}

// ---------------------------------------------------------------------------
// Save extraction results to matrix
// ---------------------------------------------------------------------------

export async function saveExtractionToMatrix(
  matrixId: number,
  paperId: number,
  results: ExtractionResult[]
) {
  // Get columns for this matrix
  const columns = await db
    .select()
    .from(matrixColumns)
    .where(eq(matrixColumns.matrixId, matrixId));

  const columnMap = new Map(columns.map((c: typeof columns[number]) => [c.name, c.id]));

  for (const result of results) {
    const columnId = columnMap.get(result.field);
    if (!columnId || result.value === null) continue;

    await db
      .insert(matrixCells)
      .values({
        matrixId,
        columnId,
        paperId,
        value: result.value,
        source: "ai_extracted",
      })
      .onConflictDoUpdate({
        target: [matrixCells.matrixId, matrixCells.columnId, matrixCells.paperId],
        set: {
          value: result.value,
          source: "ai_extracted",
        },
      });
  }
}

// ---------------------------------------------------------------------------
// Batch extract data from multiple papers
// ---------------------------------------------------------------------------

export async function batchExtractData(
  projectId: number,
  matrixName: string,
  schema: ExtractionField[],
  papers: Array<{
    paperId: number;
    title: string;
    textContent: string;
  }>,
  onProgress?: (completed: number, total: number) => void
): Promise<PaperExtraction[]> {
  const matrixId = await getOrCreateMatrix(projectId, matrixName, schema);
  const results: PaperExtraction[] = [];

  for (let i = 0; i < papers.length; i++) {
    const paper = papers[i];
    const { extractions, coverage } = await extractDataFromPaperWithCoverage(
      schema,
      paper.title,
      paper.textContent
    );

    await saveExtractionToMatrix(matrixId, paper.paperId, extractions);

    results.push({
      paperId: paper.paperId,
      title: paper.title,
      extractions,
      coverage,
    });

    onProgress?.(i + 1, papers.length);
  }

  return results;
}

// ---------------------------------------------------------------------------
// Get extraction table for a project
// ---------------------------------------------------------------------------

export async function getExtractionTable(projectId: number) {
  const matrices = await db
    .select()
    .from(comparisonMatrices)
    .where(eq(comparisonMatrices.projectId, projectId));

  if (matrices.length === 0) return null;

  const matrix = matrices[0];

  const columns = await db
    .select()
    .from(matrixColumns)
    .where(eq(matrixColumns.matrixId, matrix.id));

  const cells = await db
    .select()
    .from(matrixCells)
    .where(eq(matrixCells.matrixId, matrix.id));

  // Group cells by paper
  const cellsByPaper = new Map<number, Map<number, string>>();
  for (const cell of cells) {
    if (!cellsByPaper.has(cell.paperId)) {
      cellsByPaper.set(cell.paperId, new Map());
    }
    cellsByPaper.get(cell.paperId)!.set(cell.columnId, cell.value ?? "");
  }

  return {
    matrixId: matrix.id,
    name: matrix.name,
    columns: columns.map((c: typeof columns[number]) => ({
      id: c.id,
      name: c.name,
      type: c.columnType,
      sortOrder: c.sortOrder,
    })),
    rows: Array.from(cellsByPaper.entries()).map(([paperId, cells]) => ({
      paperId,
      values: columns.map((col: typeof columns[number]) => ({
        columnId: col.id,
        columnName: col.name,
        value: cells.get(col.id) ?? null,
      })),
    })),
  };
}
