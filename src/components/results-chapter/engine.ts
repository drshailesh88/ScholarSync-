/**
 * Reading, cleaning and testing, off the page's own thread when the browser
 * allows it. Nothing here talks to a network.
 */
import { cleanWorkbook, IngestError, readWorkbook, type IngestResult, type Overrides } from "@/lib/results-chapter/ingest";
import { runPlan } from "@/lib/results-chapter/run";
import { writeChapter } from "@/lib/results-chapter/write";
import type { AnalysisOutput, AnalysisPlan, Cell, RawWorkbook, ResultsChapter } from "@/lib/results-chapter/types";

export interface SheetPreview {
  name: string;
  rowCount: number;
  columnCount: number;
  /** The first cells as they are in the file. Shown on this screen only. */
  cells: Cell[][];
}

export interface OpenedBook {
  fileName: string;
  sheets: SheetPreview[];
}

export interface FinishedRun {
  outputs: AnalysisOutput[];
  chapter: ResultsChapter;
}

export interface Progress {
  done: number;
  total: number;
  /** What is being worked on now. */
  title: string;
}

export interface Engine {
  open(fileName: string, bytes: ArrayBuffer): Promise<OpenedBook>;
  adopt(workbook: RawWorkbook): Promise<OpenedBook>;
  clean(overrides: Overrides): Promise<IngestResult>;
  /** Runs the plan on the sheet as last cleaned with `overrides`. `text` is the study question with the Methods. */
  run(overrides: Overrides, plan: AnalysisPlan, onProgress: (progress: Progress) => void, text?: string): Promise<FinishedRun>;
  close(): void;
}

const PREVIEW_ROWS = 14;
const PREVIEW_COLUMNS = 24;

function describeBook(workbook: RawWorkbook): OpenedBook {
  return {
    fileName: workbook.fileName,
    sheets: workbook.sheets.map((sheet) => {
      const width = sheet.rows.reduce((widest, row) => Math.max(widest, row.length), 0);
      return {
        name: sheet.name,
        rowCount: sheet.rows.length,
        columnCount: width,
        cells: sheet.rows.slice(0, PREVIEW_ROWS).map((row) => row.slice(0, PREVIEW_COLUMNS)),
      };
    }),
  };
}

/** Lets the browser draw and answer clicks between pieces of work. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Does the work where it is called: inside the worker, or on the page when workers are blocked. */
export function createLocalEngine(): Engine {
  let workbook: RawWorkbook | null = null;
  let cleaned: { key: string; result: IngestResult } | null = null;

  const book = (): RawWorkbook => {
    if (!workbook) throw new Error("Choose a spreadsheet first.");
    return workbook;
  };
  const clean = (overrides: Overrides): IngestResult => {
    const key = JSON.stringify(overrides);
    if (cleaned?.key !== key) {
      cleaned = { key, result: cleanWorkbook(book(), { overrides, today: new Date().toISOString().slice(0, 10) }) };
    }
    return cleaned.result;
  };
  const adopt = (next: RawWorkbook): OpenedBook => {
    workbook = next;
    cleaned = null;
    return describeBook(next);
  };

  return {
    async open(fileName, bytes) {
      await breathe();
      return adopt(await readWorkbook(fileName, bytes));
    },
    async adopt(next) {
      return adopt(next);
    },
    async clean(overrides) {
      await breathe();
      return clean(overrides);
    },
    async run(overrides, plan, onProgress, text) {
      const cleaned = clean(overrides);
      const { dataset } = cleaned;
      const outputs: AnalysisOutput[] = [];
      const total = plan.analyses.length;
      for (const [done, analysis] of plan.analyses.entries()) {
        onProgress({ done, total, title: analysis.title });
        await breathe();
        outputs.push(...runPlan(dataset, { ...plan, analyses: [analysis] }, cleaned.rowOrigins));
      }
      onProgress({ done: total, total, title: "Writing the chapter" });
      await breathe();
      return { outputs, chapter: writeChapter(dataset, plan, outputs, cleaned, text) };
    },
    close() {
      workbook = null;
      cleaned = null;
    },
  };
}

// ── Worker ─────────────────────────────────────────────────────────────────
type Call =
  | { method: "hello" }
  | { method: "open"; fileName: string; bytes: ArrayBuffer }
  | { method: "adopt"; workbook: RawWorkbook }
  | { method: "clean"; overrides: Overrides }
  | { method: "run"; overrides: Overrides; plan: AnalysisPlan; text?: string };
type Request = Call & { id: number };
type Reply =
  | { id: number; type: "progress"; progress: Progress }
  | { id: number; type: "done"; value: unknown }
  | { id: number; type: "failed"; message: string; code?: IngestError["code"] };

/** The part of a worker's global scope used here. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(reply: Reply): void;
}

/** Answers a worker engine's calls. Runs inside the worker. */
export function serveEngine(scope: WorkerScope): void {
  const engine = createLocalEngine();
  const answer = (request: Request): Promise<unknown> => {
    switch (request.method) {
      case "hello":
        return Promise.resolve("ready");
      case "open":
        return engine.open(request.fileName, request.bytes);
      case "adopt":
        return engine.adopt(request.workbook);
      case "clean":
        return engine.clean(request.overrides);
      case "run":
        return engine.run(request.overrides, request.plan, (progress) => scope.postMessage({ id: request.id, type: "progress", progress }), request.text);
    }
  };
  scope.onmessage = ({ data: request }) => {
    answer(request).then(
      (value) => scope.postMessage({ id: request.id, type: "done", value }),
      (error: unknown) =>
        scope.postMessage({
          id: request.id,
          type: "failed",
          message: error instanceof Error ? error.message : String(error),
          ...(error instanceof IngestError ? { code: error.code } : {}),
        }),
    );
  };
}

function connect(worker: Worker): { call: <T>(call: Call, onProgress?: (p: Progress) => void) => Promise<T>; stop: () => void } {
  interface Waiting {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    onProgress?: (progress: Progress) => void;
  }
  const waiting = new Map<number, Waiting>();
  let next = 1;
  const failAll = (message: string) => {
    for (const { reject } of waiting.values()) reject(new Error(message));
    waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const caller = waiting.get(data.id);
    if (!caller) return;
    if (data.type === "progress") {
      caller.onProgress?.(data.progress);
      return;
    }
    waiting.delete(data.id);
    if (data.type === "done") caller.resolve(data.value);
    else caller.reject(data.code ? new IngestError(data.code, data.message) : new Error(data.message));
  };
  worker.onerror = (event) => {
    event.preventDefault();
    failAll(event.message || "The background worker stopped.");
  };
  return {
    call: <T,>(call: Call, onProgress?: (p: Progress) => void) =>
      new Promise<T>((resolve, reject) => {
        const id = next++;
        waiting.set(id, { resolve: (value) => resolve(value as T), reject, onProgress });
        worker.postMessage({ ...call, id } satisfies Request);
      }),
    stop: () => {
      worker.terminate();
      failAll("Stopped.");
    },
  };
}

const START_LIMIT_MS = 4000;

/** Uses a background worker when one starts in time, and this page otherwise. */
export async function createEngine(createWorker?: () => Worker): Promise<Engine> {
  if (!createWorker || typeof Worker === "undefined") return createLocalEngine();
  let line: ReturnType<typeof connect>;
  try {
    line = connect(createWorker());
  } catch {
    return createLocalEngine();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), START_LIMIT_MS);
  });
  const started = await Promise.race([line.call<string>({ method: "hello" }).then(() => true, () => false), late]);
  clearTimeout(timer);
  if (!started) {
    line.stop();
    return createLocalEngine();
  }
  return {
    // The bytes are copied, not moved, so the page can try the file again.
    open: (fileName, bytes) => line.call({ method: "open", fileName, bytes }),
    adopt: (workbook) => line.call({ method: "adopt", workbook }),
    clean: (overrides) => line.call({ method: "clean", overrides }),
    run: (overrides, plan, onProgress, text) => line.call({ method: "run", overrides, plan, text }, onProgress),
    close: line.stop,
  };
}
