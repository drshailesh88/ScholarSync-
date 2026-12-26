import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { isResultsChapterModelConfigured, resultsChapterModel } from "@/lib/results-chapter/plan/model";
import { analysisOutputSchema, cleaningSchema, polishParagraphs } from "@/lib/results-chapter/plan/polish";

export const maxDuration = 300;
const MODEL_TIME_MS = 270_000;

const requestSchema = z.strictObject({
  paragraphs: z.array(z.string().min(1).max(5_000)).min(1).max(120),
  /** From outputsForPolish(): results without patient-by-patient lists. */
  outputs: z.array(analysisOutputSchema).min(1).max(60),
  /** From cleaningForPolish(): lets the counts of removed records through the number check. */
  cleaning: cleaningSchema.optional(),
});

export async function POST(req: Request) {
  const log = logger.withRequestId();
  try {
    let userId: string;
    try {
      userId = await getCurrentUserId();
    } catch {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const limited = await checkRateLimit(userId, "results-chapter-polish", RATE_LIMITS.analysis);
    if (limited) return limited;
    if (!isResultsChapterModelConfigured()) {
      return NextResponse.json({ error: "AI service is not configured." }, { status: 503 });
    }
    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request", details: z.treeifyError(parsed.error) }, { status: 400 });
    }

    const callModel = resultsChapterModel({ userId, feature: "results-chapter-polish", effort: "medium", signal: AbortSignal.timeout(MODEL_TIME_MS) });
    const paragraphs = await polishParagraphs(parsed.data.paragraphs, parsed.data.outputs, callModel, parsed.data.cleaning);
    const kept = paragraphs.filter((p) => p.reason !== undefined).length;
    log.info("Results chapter polished", { userId, paragraphs: paragraphs.length, kept });
    return NextResponse.json({ paragraphs });
  } catch (error) {
    log.error("Results chapter polishing failed", error);
    return NextResponse.json({ error: "The text could not be polished. Your chapter is unchanged." }, { status: 502 });
  }
}
