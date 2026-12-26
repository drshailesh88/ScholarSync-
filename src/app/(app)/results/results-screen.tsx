"use client";

import { useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type { ResultsChapterAdapters, SavedFile } from "@/components/results-chapter/adapters";
import { SAMPLE_STUDY } from "@/components/results-chapter/sample/study";
import { rasterizeSvgInBrowser } from "@/components/export/docx-images";
import type { PlanResult } from "@/lib/results-chapter/plan/planLoop";
import type { PolishedParagraph } from "@/lib/results-chapter/plan/polish";
import { keepChapter, listChapters, openChapter, sendChapterToStudio } from "./actions";
import ResultsLoading from "./loading";

// Everything runs in the browser, so there is nothing to draw on the server.
const ResultsChapter = dynamic(() => import("@/components/results-chapter/results-chapter").then((m) => m.ResultsChapter), {
  ssr: false,
  loading: ResultsLoading,
});

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/results-chapter/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? "The server did not answer. Please try again.");
  }
  return (await response.json()) as T;
}

async function download({ filename, data, mimeType }: SavedFile): Promise<void> {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Server errors arrive without their text, so say what the person can do. */
async function orSay<T>(work: Promise<T>, message: string): Promise<T> {
  try {
    return await work;
  } catch {
    throw new Error(message);
  }
}

export function ResultsScreen({ projectId }: { projectId: number | null }) {
  const router = useRouter();
  // The first save or "Open in Studio" makes a project; later ones reuse it.
  const project = useRef(projectId);

  const adapters = useMemo<ResultsChapterAdapters>(
    () => ({
      callPlanner: (input, signal) => post<PlanResult>("plan", input, signal),
      polish: async (paragraphs, outputs, cleaning, signal) => (await post<{ paragraphs: PolishedParagraph[] }>("polish", { paragraphs, outputs, cleaning }, signal)).paragraphs,
      rasterize: rasterizeSvgInBrowser,
      save: download,
      sendToStudio: async (document) => {
        project.current = await orSay(sendChapterToStudio(project.current, document), "The chapter could not be opened in Studio. Download the Word file instead, or try again.");
        router.push(`/studio?projectId=${project.current}`);
      },
      keep: async (record) => {
        project.current = await orSay(keepChapter(project.current, record), "The chapter could not be saved. Your files can still be downloaded.");
      },
      listKept: listChapters,
      openKept: (id) => orSay(openChapter(id), "This saved chapter could not be opened."),
      createWorker: () => new Worker(new URL("../../../components/results-chapter/engine.worker.ts", import.meta.url), { type: "module" }),
      sample: SAMPLE_STUDY,
    }),
    [router],
  );

  // Room at the end, so the assistant's floating button covers nothing.
  return (
    <div className="pb-20">
      <ResultsChapter adapters={adapters} />
    </div>
  );
}
