import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { isResultsChapterModelConfigured, resultsChapterModel } from "@/lib/results-chapter/plan/model";
import { makePlan } from "@/lib/results-chapter/plan/planLoop";
import { plannerProfileSchema } from "@/lib/results-chapter/plan/profileText";
import { analysisPlanSchema } from "@/lib/results-chapter/plan/schema";

export const maxDuration = 300;
/** Leaves time to answer with the basic plan before the platform cuts the request. */
const MODEL_TIME_MS = 270_000;

/** Holds the column profile only. Patient rows stay in the browser, so extra fields are refused. */
const requestSchema = z.strictObject({
  question: z.string().trim().min(10, "Write the study question in a sentence").max(4_000),
  design: z.string().max(500).optional(),
  methods: z.string().max(30_000).optional(),
  answers: z.array(z.strictObject({ question: z.string().max(2_000), answer: z.string().max(1_000) })).max(20).optional(),
  /** Headings of planned tables, as tableHeadings() returned them; they are stripped once more here. */
  tables: z.strictObject({ source: z.enum(["own", "example"]), text: z.string().max(60_000) }).optional(),
  /** The plan whose questions were answered: sent back to be revised. */
  draft: analysisPlanSchema.optional(),
  /** What that plan left out, as it came with it, so that the list is not lost in the second round. */
  leftOut: z.array(z.strictObject({ what: z.string().max(1_000), why: z.string().max(1_000) })).max(20).optional(),
  profile: plannerProfileSchema,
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
    const limited = await checkRateLimit(userId, "results-chapter-plan", RATE_LIMITS.analysis);
    if (limited) return limited;

    const parsed = requestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request", details: z.treeifyError(parsed.error) }, { status: 400 });
    }
    if (!isResultsChapterModelConfigured()) {
      log.warn("Results-chapter model is not configured; using the basic plan", { userId });
    }
    const callModel = isResultsChapterModelConfigured()
      ? resultsChapterModel({ userId, feature: "results-chapter-plan", effort: "high", signal: AbortSignal.timeout(MODEL_TIME_MS) })
      : () => Promise.reject(new Error("no AI service is configured"));

    const result = await makePlan(parsed.data, callModel);
    log.info("Analysis plan made", {
      userId,
      source: result.source,
      calls: result.calls,
      revised: parsed.data.draft !== undefined,
      questions: result.plan.questions.length,
      provisional: result.provisional.length,
      tables: result.tables.length,
      design: result.plan.design,
      analyses: result.plan.analyses.length,
      columns: parsed.data.profile.columns.length,
    });
    return NextResponse.json(result);
  } catch (error) {
    log.error("Analysis planning failed", error);
    return NextResponse.json({ error: "The analysis plan could not be made. Please try again." }, { status: 500 });
  }
}
