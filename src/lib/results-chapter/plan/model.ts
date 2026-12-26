/** The Claude model behind the results-chapter routes. Server only. */
import { createAnthropic } from "@ai-sdk/anthropic";
import { streamText } from "ai";
import { traceGeneration } from "@/lib/ai/models";
import type { CallModel } from "./planLoop";

export function resultsChapterModelId(): string {
  return process.env.RESULTS_CHAPTER_MODEL || "claude-opus-5-6";
}

export function isResultsChapterModelConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

export interface ModelCallOptions {
  userId: string;
  /** Name under which the spend is recorded. */
  feature: string;
  effort: "low" | "medium" | "high";
  /** Stops every call made through this caller. */
  signal: AbortSignal;
}

const MAX_OUTPUT_TOKENS = 64_000;

export function resultsChapterModel({ userId, feature, effort, signal }: ModelCallOptions): CallModel {
  const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const modelId = resultsChapterModelId();

  return async (system, user) => {
    const trace = traceGeneration({ tier: "results-chapter", modelId, feature, userId });
    let streamError: unknown;
    // Streamed because a long plan can outlast the timeout of a plain request.
    const result = streamText({
      model: anthropic(modelId),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: signal,
      messages: [
        {
          role: "system",
          content: system,
          // Repairs resend the same instructions, so they are read from cache.
          providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
        },
        { role: "user", content: user },
      ],
      providerOptions: { anthropic: { effort } },
      onError: ({ error }) => {
        streamError = error;
      },
    });
    try {
      const [text, finishReason, usage] = await Promise.all([result.text, result.finishReason, result.usage]);
      trace.end(usage);
      if (streamError) throw streamError;
      if (finishReason !== "stop") throw new Error(`the model stopped early: ${finishReason}`);
      return text;
    } catch (error) {
      const cause = streamError ?? error;
      trace.error(cause);
      throw cause instanceof Error ? cause : new Error(String(cause));
    }
  };
}
