"use client";

/**
 * Master Chart → results chapter, on one screen. The sheet is read, cleaned and
 * tested in this browser; `adapters` are the only way out (see adapters.ts).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUUpLeft, ArrowUUpRight, LockSimple } from "@phosphor-icons/react";
import { chapterToTiptap } from "@/lib/results-chapter/docx";
import { addCorrection, IngestError, isImpossible, LIMITS, profileDataset, type Correction, type IngestResult, type Overrides } from "@/lib/results-chapter/ingest";
import { toContext } from "@/lib/results-chapter/plan/context";
import { cleaningForPolish, outputsForPolish, type CleaningTrace } from "@/lib/results-chapter/plan/polish";
import { NOT_SURE, provisionalResults, type GivenAnswer } from "@/lib/results-chapter/plan/questions";
import { reviewPlan } from "@/lib/results-chapter/plan/schema";
import type { AnalysisPlan, CleaningChange, CleaningQuestion, Level, ResultsChapter as Chapter } from "@/lib/results-chapter/types";
import type { ChapterRecord, RecordSummary, ResultsChapterAdapters } from "./adapters";
import { ChapterStep } from "./chapter-step";
import { QUESTION } from "@/lib/results-chapter/ingest/columns";
import { REPEATS_WARNING, repeatsIn } from "./cleaning-words";
import { askedOn, codedColumns, isAboutCodes, isOpen, isUnnamed, markProvisional, namesUsed, renameHeadings, type CodedColumn, type OpenCodes } from "./codes";
import { CleanStep } from "./clean-step";
import { ConfirmStep, type CodeNames } from "./confirm-step";
import { createEngine, type Engine, type FinishedRun, type OpenedBook, type Progress } from "./engine";
import { ExportStep, type ExportItem } from "./export-step";
import { changeLogFile, csvFile, rFile, wordFile } from "./files";
import { record, redo, startHistory, undo, type History } from "./history";
import { labelOf, planColumns } from "./plan-words";
import { PlanStep } from "./plan-step";
import { impossibleIn, impossibleValues, type ImpossibleValue } from "./impossible";
import { answerBasicPlan, blanksLeftOut, choosePlan, gapsToSay, givenAnswers, openRoles, renameInBasicPlan, textOf, type MadePlan } from "./planning";
import { blankQuestions, type OpenBlank } from "./open-blanks";
import { questionNote } from "./question-notes";
import { madeFrom, standing, tablesWarning, useStripped, type FollowedTables } from "./planned-tables";
import { NEW_STUDY, purposeOf, type Problem, type Study } from "./study";
import { Trail, type StepId, type TrailStep } from "./trail";
import { Button, IconButton, plural } from "./ui";
import { UploadStep } from "./upload-step";
import "./results-chapter.css";

export type { ResultsChapterAdapters } from "./adapters";

interface Opened {
  book: OpenedBook;
  size: number;
  isSample: boolean;
}

/** What is being worked on: shown on the button that started it and read out. */
interface Busy {
  what: "file" | "clean" | "plan" | "run" | "words";
  text: string;
  progress?: Progress;
  /** A plan stands already and is being changed. */
  again?: boolean;
}

const message = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something unexpected happened. Please try again.");
const runKey = (study: Study) => JSON.stringify([study.overrides, study.plan]);

function fileProblem(error: unknown): Problem {
  if (!(error instanceof IngestError)) return { title: "This file could not be read", message: message(error) };
  const titles: Record<IngestError["code"], string> = {
    too_large: "This file is too large",
    too_many_rows: "This sheet has too many rows",
    too_many_columns: "This sheet has too many columns",
    unsupported: "This is not a spreadsheet",
    password: "This file has a password",
    damaged: "This file is damaged",
    empty: "There is nothing in this file",
  };
  return { title: titles[error.code], message: error.message };
}

function withWording(chapter: Chapter, paragraphs: string[] | null): Chapter {
  if (!paragraphs) return chapter;
  let at = 0;
  return { ...chapter, blocks: chapter.blocks.map((b) => (b.type === "paragraph" ? { ...b, text: paragraphs[at++] ?? b.text } : b)) };
}

interface ToConfirm {
  coded: CodedColumn[];
  questions: AnalysisPlan["questions"];
  /** Questions whose assumed answer is a guess that a person has to make. */
  must: string[];
  blanks: OpenBlank[];
}

/** What only the person can settle about this plan. */
function toConfirm(plan: AnalysisPlan, result: IngestResult, { codes, answers }: Pick<Study, "codes" | "answers">): ToConfirm {
  const coded = codedColumns(result, plan, codes);
  const { questions, must, open } = blankQuestions(plan, result.dataset, answers);
  return { coded, questions: questions.filter((q) => askedOn(q, coded).length === 0), must, blanks: open };
}
const NOTHING: ToConfirm = { coded: [], questions: [], must: [], blanks: [] };

/** Columns whose codes nobody has explained, with the questions about codes that no card covers. */
function unexplained(study: Study, plan: AnalysisPlan, result: IngestResult): OpenCodes[] {
  const { coded, questions } = toConfirm(plan, result, study);
  const waiting = provisionalResults({ ...plan, questions: questions.filter(isAboutCodes) }, result.dataset, study.answers);
  return [...coded.filter(isOpen).map((c) => ({ label: c.label, columns: [c.id], analyses: [] })), ...waiting.map((w) => ({ label: w.question, columns: [], analyses: w.analyses }))];
}

/** Whether an answer to the study's questions differs from what the plan stands on. */
const isAnswered = (study: Study, { questions, must }: Pick<ToConfirm, "questions" | "must">) =>
  questions.some((q) => study.answers[q.id] !== undefined && study.answers[q.id] !== q.assumed && !(must.includes(q.id) && study.answers[q.id] === NOT_SURE));

/** A finished run, with the plan it followed and the codes nobody had confirmed by then. */
interface Finished {
  key: string;
  run: FinishedRun;
  plan: AnalysisPlan;
  open: OpenCodes[];
  /** Values that nobody can have and nobody had decided about by then. */
  impossible: ImpossibleValue[];
  /** Blanks counted as an answer that nobody had confirmed by then. */
  blanks: OpenBlank[];
  /** What was cleaned before this run, without any value. */
  cleaning: CleaningTrace;
}

export interface ResultsChapterProps {
  adapters: ResultsChapterAdapters;
  /** Open with the sample sheet loaded. */
  startWithSample?: boolean;
}

export function ResultsChapter({ adapters, startWithSample = false }: ResultsChapterProps) {
  const [history, setHistory] = useState<History<Study>>(() => startHistory(NEW_STUDY));
  const [step, setStep] = useState<StepId>("upload");
  const [opened, setOpened] = useState<Opened | null>(null);
  const [cleaned, setCleaned] = useState<{ key: string; result: IngestResult } | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [saved, setSaved] = useState<ChapterRecord | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [problem, setProblem] = useState<{ step: StepId; problem: Problem } | null>(null);
  const [kept, setKept] = useState<RecordSummary[] | null>(null);
  const [keptKey, setKeptKey] = useState<string | null>(null);
  const [news, setNews] = useState("");
  const study = history.present;

  const root = useRef<HTMLDivElement>(null);
  const engine = useRef<Promise<Engine> | null>(null);
  const cleanCache = useRef(new Map<string, IngestResult>());
  /** The task whose result still matters; starting another makes it stale. */
  const task = useRef(0);
  const planner = useRef<AbortController | null>(null);
  const moved = useRef(false);
  /** After the questions, go straight on to the chapter. */
  const onward = useRef(false);

  const { createWorker, listKept, sample } = adapters;
  const getEngine = useCallback(() => (engine.current ??= createEngine(createWorker)), [createWorker]);
  useEffect(
    () => () => {
      void engine.current?.then((e) => e.close());
      engine.current = null;
      planner.current?.abort();
    },
    [],
  );

  // ── Room on the screen ───────────────────────────────────────────────────
  useLayoutEffect(() => {
    const box = root.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = box.clientWidth;
      box.dataset.size = width < 700 ? "narrow" : width < 1040 ? "middle" : "wide";
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  const go = useCallback((next: StepId) => {
    moved.current = true;
    setStep(next);
  }, []);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    root.current?.scrollIntoView?.({ block: "start" });
    root.current?.querySelector<HTMLElement>("[data-step-heading]")?.focus({ preventScroll: true });
  }, [step]);

  // ── Undo ─────────────────────────────────────────────────────────────────
  const change = useCallback((patch: Partial<Study> | ((s: Study) => Partial<Study>), label: string, typing?: string) => {
    setHistory((h) => record(h, { ...h.present, ...(typeof patch === "function" ? patch(h.present) : patch) }, label, typing));
  }, []);
  const back = history.past.at(-1);
  const forward = history.future[0];
  const stepBack = useCallback(() => {
    if (back) setNews(`Undone: ${back.label}`);
    setHistory(undo);
  }, [back]);
  const stepForward = useCallback(() => {
    if (forward) setNews(`Done again: ${forward.label}`);
    setHistory(redo);
  }, [forward]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const typing = e.target instanceof HTMLElement && (e.target.matches("textarea, input:not([type=radio]):not([type=checkbox])") || e.target.isContentEditable);
      if (typing) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) stepBack();
      else if (key === "y" || (key === "z" && e.shiftKey)) stepForward();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepBack, stepForward]);

  // ── Work ─────────────────────────────────────────────────────────────────
  const clean = useCallback(
    async (overrides: Overrides): Promise<IngestResult> => {
      const key = JSON.stringify(overrides);
      const known = cleanCache.current.get(key);
      if (known) return known;
      const result = await (await getEngine()).clean(overrides);
      cleanCache.current.set(key, result);
      return result;
    },
    [getEngine],
  );

  /** Runs one piece of work at a time and shows its progress and its failure. */
  const work = useCallback(async (at: StepId, start: Busy, job: (still: () => boolean) => Promise<void>, explain: (error: unknown) => Problem = (e) => ({ title: "That did not work", message: message(e) })) => {
    const mine = ++task.current;
    const still = () => task.current === mine;
    setBusy(start);
    setNews(start.text);
    setProblem(null);
    try {
      await job(still);
    } catch (error) {
      if (still()) setProblem({ step: at, problem: explain(error) });
    } finally {
      if (still()) setBusy(null);
    }
  }, []);

  const open = useCallback(
    (load: (e: Engine) => Promise<OpenedBook>, size: number, isSample: boolean, start: Partial<Study>) =>
      work("upload", { what: "file", text: "Reading the file" }, async (still) => {
        const book = await load(await getEngine());
        cleanCache.current.clear();
        const overrides = start.overrides ?? {};
        const result = await clean(overrides);
        if (!still()) return;
        setOpened({ book, size, isSample });
        setCleaned({ key: JSON.stringify(overrides), result });
        setFinished(null);
        setSaved(null);
        setKeptKey(null);
        setHistory((h) => {
          // The sample's question goes with the sample; one the person typed stays, even if typed while the file was read.
          const question = h.present.question === sample?.question ? "" : h.present.question;
          return startHistory({ ...NEW_STUDY, question, design: h.present.design, methods: h.present.methods, tables: h.present.tables, ...start });
        });
        setNews(`${book.fileName} is open: ${plural(result.dataset.rows.length, "patient")}.`);
      }, fileProblem),
    [clean, getEngine, sample, work],
  );

  const openFile = useCallback(
    (file: File) => {
      if (file.size > LIMITS.fileBytes) {
        setProblem({
          step: "upload",
          problem: { title: "This file is too large", message: `It is ${Math.round(file.size / 1048576)} MB and the limit is ${LIMITS.fileBytes / 1048576} MB. Remove pictures and extra sheets, then choose it again.` },
        });
        return;
      }
      void open(async (e) => e.open(file.name, await file.arrayBuffer()), file.size, false, {});
      go("upload");
    },
    [go, open],
  );
  const openSample = useCallback(() => {
    if (sample) void open((e) => e.adopt(sample.workbook), 0, true, { question: sample.question, design: "", methods: "", tables: null, overrides: sample.overrides });
  }, [open, sample]);
  const started = useRef(false);
  useEffect(() => {
    if (!startWithSample || started.current) return;
    started.current = true;
    openSample();
  }, [openSample, startWithSample]);
  useEffect(() => {
    listKept?.().then(setKept, () => setKept([]));
  }, [listKept]);

  // Keep the cleaned sheet in step with the corrections, whoever changed them.
  const overridesKey = JSON.stringify(study.overrides);
  const isOpen = opened !== null;
  useEffect(() => {
    if (!isOpen || cleaned?.key === overridesKey) return;
    let stop = false;
    clean(JSON.parse(overridesKey) as Overrides).then(
      (result) => {
        if (!stop) setCleaned({ key: overridesKey, result });
      },
      (error: unknown) => {
        if (stop) return;
        setProblem({ step: "clean", problem: { title: "The sheet could not be cleaned", message: message(error) } });
      },
    );
    return () => {
      stop = true;
    };
  }, [clean, cleaned?.key, isOpen, overridesKey]);

  // ── Planned tables ───────────────────────────────────────────────────────
  const sheet = cleaned?.result ?? null;
  const profile = useMemo(() => (sheet ? profileDataset(sheet.dataset) : null), [sheet]);
  const stripped = useStripped(study, profile, step === "upload" && !saved);
  /** The headings that the person has seen and left standing. */
  const tablesText = useMemo(() => (stripped && study.tables ? standing(stripped.text, study.tables.removed).text : ""), [stripped, study.tables]);
  const canFollow = adapters.callPlanner !== null;
  const purpose = useMemo(() => purposeOf(study, canFollow), [canFollow, study]);
  const madeForOther = study.plan !== null && study.planFor !== purpose;
  /** Nothing leaves that was not on the screen: after a change that could show other words, the person looks again first. */
  const mustLook = () => {
    if (!canFollow || !study.tables?.raw.trim() || stripped?.from === madeFrom(study)) return false;
    setProblem({ step: "upload", problem: { title: "Please look at your tables once more", message: "Your question has changed, so other words of your tables may be kept. Read what will be sent, then go on.", calm: true } });
    go("upload");
    return true;
  };

  const makePlan = useCallback(
    async (from: Study, result: IngestResult, answers?: GivenAnswer[]): Promise<MadePlan> => {
      if (opened?.isSample && sample && from.question === sample.question && !from.plan && !(canFollow && tablesText) && JSON.stringify(from.overrides) === JSON.stringify(sample.overrides)) {
        return { plan: sample.plan, source: "sample", warnings: [], tables: null, tablesSent: "", leftOut: [] };
      }
      planner.current = new AbortController();
      return choosePlan(from, result, adapters.callPlanner, planner.current.signal, from.tables && tablesText ? { source: from.tables.source, text: tablesText } : null, answers);
    },
    [adapters.callPlanner, canFollow, opened?.isSample, sample, tablesText],
  );
  const takePlan = useCallback(
    (made: MadePlan, result: IngestResult, label: string, also: Partial<Study> = {}) =>
      change(
        (s) => ({ plan: made.plan, planSource: made.source, planWarnings: made.warnings, leftOut: made.leftOut, planTables: made.tables, tablesSent: made.tablesSent, planFor: purpose, answers: {}, planNames: namesUsed(result.dataset.columns, made.plan), ...also, planFrom: also.overrides ?? s.overrides }),
        label,
      ),
    [change, purpose],
  );

  const planText = adapters.callPlanner ? "Choosing the tests" : "Making the plan";
  const toPlan = () => {
    if (study.plan) return go("plan");
    newPlan("clean");
  };
  const newPlan = (at: StepId) => {
    if (mustLook()) return;
    onward.current = false;
    void work(at, { what: "plan", text: planText }, async (still) => {
      const result = await clean(study.overrides);
      const made = await makePlan({ ...study, plan: null, answers: {} }, result);
      if (!still()) return;
      takePlan(made, result, "Made the plan");
      const { coded, questions } = toConfirm(made.plan, result, { codes: study.codes, answers: {} });
      setNews("The plan is ready.");
      go(coded.some((c) => !c.isGrade) || questions.length > 0 || impossibleIn(made.plan, impossibleValues(result)).length > 0 ? "confirm" : "plan");
    });
  };
  const useBasicPlan = () => planner.current?.abort();

  const runAll = async (from: Study, plan: AnalysisPlan, followed: FollowedTables | null, still: () => boolean) => {
    const sheet = await clean(from.overrides);
    const open = unexplained(from, plan, sheet);
    const { blanks } = toConfirm(plan, sheet, from);
    const { samePatient, copies } = repeatsIn(sheet, from.overrides);
    const made = await (await getEngine()).run(from.overrides, plan, (progress) => {
      if (still()) setBusy({ what: "run", text: progress.done === progress.total ? progress.title : `${progress.title} (${progress.done + 1} of ${progress.total})`, progress });
    }, textOf(from));
    if (!still()) return;
    const unsettled = openRoles(plan, from.answers);
    const first = [...gapsToSay(from.leftOut, plan), ...(unsettled ? [unsettled.text] : []), ...(samePatient || copies ? [REPEATS_WARNING] : []), ...tablesWarning(from.tables, followed, plan)];
    const run = first.length > 0 ? { ...made, chapter: { ...made.chapter, warnings: [...first, ...made.chapter.warnings] } } : made;
    setFinished({ key: runKey({ ...from, plan }), run, plan, open, impossible: impossibleIn(plan, impossibleValues(sheet)), blanks, cleaning: cleaningForPolish(sheet) });
    setNews("Your chapter is ready.");
    go("chapter");
  };
  const toChapter = () => {
    const { plan } = study;
    if (plan) void work("plan", { what: "run", text: "Running the tests" }, (still) => runAll(study, plan, study.planTables, still));
  };
  const straightThrough = () => {
    if (mustLook()) return;
    void work("upload", { what: "plan", text: planText }, async (still) => {
      let from: Study = madeForOther ? { ...study, plan: null, leftOut: [], answers: {} } : study;
      let followed = study.planTables;
      if (!from.plan) {
        const result = await clean(study.overrides);
        const made = await makePlan(from, result);
        if (!still()) return;
        takePlan(made, result, "Made the plan");
        from = { ...from, plan: made.plan, leftOut: made.leftOut };
        followed = made.tables;
        const { coded, questions } = toConfirm(made.plan, result, from);
        if (made.source !== "sample" && (coded.some((c) => !c.isGrade) || questions.length > 0 || impossibleIn(made.plan, impossibleValues(result)).length > 0)) {
          onward.current = true;
          setNews("One thing first: please check the answers on this page.");
          return go("confirm");
        }
      }
      if (from.plan) await runAll(from, from.plan, followed, still);
    });
  };

  // ── Codes and answers ────────────────────────────────────────────────────
  const nameCodes = (s: Study, names: CodeNames): Pick<Study, "overrides" | "codes"> => ({
    overrides: Object.entries(names).reduce((all, [columnId, levels]) => addCorrection(all, { type: "levels", columnId, levels }), s.overrides),
    codes: { ...s.codes, ...Object.fromEntries(Object.keys(names).map((id) => [id, true])) },
  });
  /** Makes the plan fit the names and answers given since it was made. An unchanged plan is kept. */
  const matchPlan = (at: StepId, names: CodeNames = {}) => {
    const first = study.plan;
    if (!first || (adapters.callPlanner && study.planSource !== "auto" && mustLook())) return;
    const now: Study = { ...study, ...nameCodes(study, names) };
    const asksPlanner = adapters.callPlanner !== null && study.planSource !== "auto";
    void work(at, { what: "plan", text: "Fitting the plan to your answers", again: true }, async (still) => {
      const [before, after] = [await clean(study.planFrom), await clean(now.overrides)];
      const asked = toConfirm(first, after, now);
      const given = givenAnswers(now, asked.questions, asked.coded, asked.must);
      const named = namesUsed(after.dataset.columns, first);
      const renamed = named !== study.planNames;
      const answered = isAnswered(study, asked);
      // An answer to leave the blanks out needs no planner to be followed.
      const saysOfBlanks = given.some((g) => asked.questions.some((q) => asked.must.includes(q.id) && q.question === g.question));
      const obeyed = (p: AnalysisPlan) => (saysOfBlanks ? blanksLeftOut(p, after.dataset, given) : p);
      let plan = first;
      let followed = study.planTables;
      let leftOut = study.leftOut;
      const kept = { overrides: now.overrides, codes: now.codes, answers: study.answers };
      if (asksPlanner && (renamed || answered)) {
        const made = await makePlan({ ...now, plan: { ...first, questions: [...asked.questions.filter((q) => !first.questions.some((f) => f.id === q.id)), ...first.questions] } }, after, given);
        if (!still()) return;
        const failed = made.source === "auto";
        plan = failed ? obeyed(renameHeadings(first, before.dataset, after.dataset)) : made.plan;
        if (!failed) [followed, leftOut] = [made.tables, made.leftOut];
        takePlan(
          failed
            ? { plan, source: study.planSource ?? "model", warnings: ["This is still the first plan: it could not be changed to match your answers just now. Check each analysis against them, or try again."], tables: study.planTables, tablesSent: study.tablesSent, leftOut }
            : made,
          after,
          "Changed the plan to match your answers",
          failed ? { ...kept, planNames: study.planNames } : kept,
        );
      } else {
        if (renamed) plan = study.planSource === "auto" ? renameInBasicPlan(now, first, before.dataset, after.dataset) : renameHeadings(first, before.dataset, after.dataset);
        if (!still()) return;
        if (answered && study.planSource !== "auto") plan = obeyed(plan);
        // Without a planner nobody can rewrite the sample's plan, so say what is left to do.
        const byHand = answered && study.planSource !== "auto" ? { planWarnings: ["The plan was not changed to match your answers. Check each analysis against them, and change any that no longer fits."] } : {};
        change({ ...kept, ...byHand, plan, planFrom: now.overrides, planNames: namesUsed(after.dataset.columns, plan) }, "Used your answers");
      }
      if (!onward.current) return go("plan");
      onward.current = false;
      await runAll({ ...now, plan, leftOut }, plan, followed, still);
    });
  };

  const result = cleaned?.result ?? null;
  // ── Corrections to the sheet ─────────────────────────────────────────────
  const correct = (correction: Correction, label: string, fix?: CleaningChange) =>
    change((s) => {
      const undone = s.undone.filter((u) => u !== fix);
      const codes = { ...s.codes };
      if (correction.type === "kind") delete codes[correction.columnId];
      if (correction.type === "levels") {
        const { columnId: id, levels } = correction;
        const before = result?.dataset.columns.find((c) => c.id === id)?.levels ?? [];
        const typed = levels.some((l) => before.find((b) => b.value === l.value)?.label !== l.label);
        // Naming every code says what it means; turning the order round does not.
        if (id in codes || result?.unexplainedCodes.includes(id)) codes[id] = codes[id] === true || (typed && !levels.some(isUnnamed));
      }
      return {
        codes,
        overrides: addCorrection(s.overrides, correction),
        ...(correction.type === "undo" && fix ? { undone: [...undone, fix] } : {}),
        ...(correction.type === "redo" ? { undone } : {}),
      };
    }, label);
  const answerSheet = (question: CleaningQuestion, answer: string) =>
    change((s) => {
      // Joining the visits gives other columns, so a plan made before no longer fits.
      const other = question.id === QUESTION.visits && s.plan !== null && s.overrides.answers?.[question.id] !== answer;
      return {
        ...(other ? { plan: null, planSource: null, planWarnings: [], leftOut: [], answers: {} } : {}),
        asked: s.asked.some((q) => q.id === question.id) ? s.asked : [...s.asked, question],
        overrides: { ...s.overrides, answers: { ...s.overrides.answers, [question.id]: answer } },
      };
    }, "Answered a question about the sheet");
  const chooseSheet = (sheet: string) => change({ overrides: { sheet }, undone: [], asked: [], plan: null, planSource: null, planWarnings: [], leftOut: [], answers: {}, codes: {} }, `Chose the sheet "${sheet}"`);

  const answerPlan = (id: string, answer: string, typing?: string) =>
    change(
      (s) => ({
        answers: { ...s.answers, [id]: answer },
        ...(s.planSource === "auto" && s.plan && result ? { plan: answerBasicPlan(s, s.plan, result.dataset, id, answer) } : {}),
      }),
      "Answered a question about the plan",
      typing,
    );

  /** Puts the groups of a column in the order the person gives them, and says that they have one. */
  const orderGroups = (columnId: string, levels: Level[], next: AnalysisPlan, label: string) =>
    change((s) => {
      if (next.derivations.some((d) => d.id === columnId)) return { plan: { ...next, derivations: next.derivations.map((d) => (d.id === columnId ? { ...d, kind: "ordinal", levels } : d)) } };
      const now = result?.dataset.columns ?? [];
      const overrides = addCorrection(addCorrection(s.overrides, { type: "kind", columnId, kind: "ordinal" }), { type: "levels", columnId, levels });
      // The plan itself fits as before, so it is not made again for this.
      const inStep = namesUsed(now, next) === s.planNames;
      return { plan: next, overrides, ...(inStep ? { planFrom: overrides, planNames: namesUsed(now.map((c) => (c.id === columnId ? { ...c, levels } : c)), next) } : {}) };
    }, label);

  // ── What the steps show ──────────────────────────────────────────────────
  const { plan } = study;
  const context = useMemo(() => (result ? toContext(result.dataset) : null), [result]);
  const columns = useMemo(() => (result ? planColumns(result.dataset, plan?.derivations ?? []) : []), [result, plan?.derivations]);
  const issues = useMemo(() => (plan && context ? reviewPlan(plan, context) : []), [plan, context]);
  const { coded, questions, must, blanks } = useMemo(() => (plan && result ? toConfirm(plan, result, { codes: study.codes, answers: study.answers }) : NOTHING), [plan, result, study.answers, study.codes]);
  const noteOn = useCallback((q: AnalysisPlan["questions"][number], answer: string) => (plan && result ? questionNote(q, answer, plan, result.dataset) : undefined), [plan, result]);
  const impossible = useMemo(() => (plan && result ? impossibleIn(plan, impossibleValues(result)) : []), [plan, result]);
  const openCodes = useMemo(() => (plan && result ? unexplained(study, plan, result) : []), [plan, result, study]);
  const outOfStep = plan !== null && result !== null && (namesUsed(result.dataset.columns, plan) !== study.planNames || (study.planSource !== "auto" && adapters.callPlanner !== null && isAnswered(study, { questions, must })));
  const key = runKey(study);
  const stale = !saved && finished !== null && finished.key !== key;
  const wording = finished && study.wording?.key === finished.key ? study.wording.paragraphs : null;
  // Saying what a blank means changes no number, so the mark goes as soon as it is said.
  const blanksNow = finished?.key === key ? blanks : finished?.blanks;
  const chapter = useMemo(() => (saved ? saved.chapter : finished ? markProvisional(withWording(finished.run.chapter, wording), finished.run.outputs, finished.plan, finished.open, finished.impossible, blanksNow) : null), [saved, finished, wording, blanksNow]);
  const outputs = saved?.outputs ?? finished?.run.outputs ?? null;
  const savedColumns = useMemo(() => new Map([...(saved?.profile.columns ?? []), ...(saved?.plan.derivations ?? [])].map((c) => [c.id, c.label])), [saved]);
  const nameOfColumn = useCallback((id: string) => savedColumns.get(id) ?? labelOf(columns, id), [columns, savedColumns]);

  const polish = adapters.polish;
  const smooth = () =>
    void work("chapter", { what: "words", text: "Smoothing the wording" }, async (still) => {
      if (!finished || !polish) return;
      const paragraphs = finished.run.chapter.blocks.flatMap((b) => (b.type === "paragraph" ? [b.text] : []));
      planner.current = new AbortController();
      const better = await polish(paragraphs, outputsForPolish(finished.run.outputs), finished.cleaning, planner.current.signal);
      if (!still()) return;
      change({ wording: { key: finished.key, paragraphs: better.map((p) => p.text) } }, "Smoothed the wording");
      setNews(`${plural(better.filter((p) => p.changed).length, "paragraph")} improved.`);
    });

  // ── Files ────────────────────────────────────────────────────────────────
  const { save, rasterize } = adapters;
  const items: ExportItem[] = [];
  if (save && chapter) {
    items.push({ id: "word", name: "The chapter in Word", what: "A4, Times New Roman, 1.5 spacing, numbered tables and figures, as universities ask.", make: async () => save(await wordFile(chapter, { chapterNumber: study.chapterNumber, includeMethods: study.includeMethods, provisional: !saved && (finished?.open.length ?? 0) + (finished?.impossible.length ?? 0) + (blanksNow?.length ?? 0) > 0 }, rasterize)) });
    items.push({ id: "r", name: "The R script", what: "Gives every number in the chapter again, from the clean data.", make: () => save(rFile(chapter, adapters.rScriptName)) });
    if (result && !saved) {
      items.push({ id: "csv", name: "The clean data", what: "One row per patient, without names or phone numbers. The R script reads this file.", make: () => save(csvFile(result.dataset)) });
      items.push({ id: "log", name: "The change log", what: "Every correction made to the sheet, with the reason.", make: () => save(changeLogFile(result.changes, study.undone, result.dataset, plan)) });
    }
  }
  const { sendToStudio, keep } = adapters;
  const toStudio = sendToStudio && chapter
    ? async () => {
        const content = chapterToTiptap(chapter, { chapterNumber: study.chapterNumber, includeMethods: study.includeMethods });
        const plainText = chapter.blocks.flatMap((b) => (b.type === "heading" || b.type === "paragraph" ? [b.text.replace(/<\/?b>/g, "")] : [])).join("\n\n");
        await sendToStudio({ title: `Chapter ${study.chapterNumber}: ${chapter.title}`, content, plainText });
      }
    : null;
  const keepIt = keep && finished && result && plan && opened && !opened.isSample && !saved
    ? async () => {
        await keep({
          fileName: opened.book.fileName,
          fileSize: opened.size,
          profile: profileDataset(result.dataset),
          plan,
          outputs: outputsForPolish(finished.run.outputs).map((o, i) => ({ ...o, rCode: finished.run.outputs[i].rCode })),
          chapter: chapter ? { ...chapter, figures: chapter.figures.map((f) => ({ ...f, svg: "" })) } : finished.run.chapter,
        });
        setKeptKey(finished.key);
        if (listKept) setKept(await listKept());
      }
    : null;
  const openKept = (id: number) =>
    void work("upload", { what: "file", text: "Opening the chapter" }, async (still) => {
      const found = await adapters.openKept?.(id);
      if (!still() || !found) return;
      setSaved(found);
      go("chapter");
    });

  // Leaving loses the sheet, which was never sent anywhere.
  const atRisk = finished !== null && opened !== null && !opened.isSample;
  useEffect(() => {
    if (!atRisk) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  const fixes = result ? result.changes.filter((c) => c.rule !== "identifier_removed" && !isImpossible(c)).length : 0;
  const ready = !saved && result !== null;
  const unsettled = plan ? openRoles(plan, study.answers) : null;
  const steps: TrailStep[] = [
    { id: "upload", open: true, done: saved !== null || result !== null, result: saved ? saved.fileName : result ? plural(result.dataset.rows.length, "patient") : "" },
    { id: "clean", open: ready, done: ready && plan !== null, result: ready ? `${fixes.toLocaleString("en-IN")} tidied` : "" },
    { id: "confirm", open: ready && coded.length + questions.length + impossible.length > 0, done: ready && plan !== null && openCodes.length + impossible.length + blanks.length === 0 && !unsettled && step !== "confirm", result: !ready || !plan ? "" : unsettled || blanks.length > 0 ? "your answer needed" : impossible.length > 0 ? `${plural(impossible.length, "value")} to check` : openCodes.length > 0 ? `${plural(openCodes.length, "column")} to name` : coded.length > 0 ? "codes confirmed" : questions.length > 0 ? plural(questions.length, "question") : "nothing to ask" },
    { id: "plan", open: ready && plan !== null, done: ready && finished !== null, result: !saved && plan ? plural(plan.analyses.length, "analysis", "analyses") : "" },
    { id: "chapter", open: chapter !== null, done: chapter !== null && !stale, result: chapter ? `${plural(chapter.tables.length, "table")}, ${plural(chapter.figures.length, "figure")}` : "" },
    { id: "export", open: chapter !== null, done: false, result: chapter ? "Word, R, data" : "" },
  ];
  // Undo can take away what a step shows; fall back to the last step that still stands.
  const allowed = steps.find((s) => s.id === step)?.open ? step : ((["chapter", "plan", "confirm", "clean", "upload"] as const).find((id) => steps.find((s) => s.id === id)?.open) ?? "upload");
  const troubleAt = (id: StepId) => (problem?.step === id ? problem.problem : null);
  const text = busy?.text ?? null;

  const leaveSaved = () => {
    setSaved(null);
    go("upload");
  };

  return (
    <div className="rc" ref={root} data-size="wide">
      <div className="rc-top">
        <Trail
          steps={steps}
          current={allowed}
          onGo={(id) => {
            if (id === "upload" && saved) leaveSaved();
            else {
              onward.current = false;
              go(id);
            }
          }}
        />
        <div className="rc-undo">
          <IconButton label={back ? `Undo: ${back.label}` : "Nothing to undo"} disabled={!back || busy !== null} onClick={stepBack}>
            <ArrowUUpLeft size={18} />
          </IconButton>
          <IconButton label={forward ? `Do again: ${forward.label}` : "Nothing to do again"} disabled={!forward || busy !== null} onClick={stepForward}>
            <ArrowUUpRight size={18} />
          </IconButton>
        </div>
      </div>
      <p className="rc-hidden" role="status">
        {news}
      </p>

      {busy && (busy.what === "plan" || busy.what === "run" || busy.what === "words") && (
        <div className="rc-busy">
          <div className="rc-bar" data-unknown={busy.progress ? undefined : true}>
            <span style={busy.progress ? { inlineSize: `${Math.round((100 * busy.progress.done) / Math.max(1, busy.progress.total))}%` } : undefined} />
          </div>
          <p>
            {busy.text}
            {busy.what === "plan" && adapters.callPlanner && ". This can take a few minutes."}
          </p>
          {busy.what === "plan" && adapters.callPlanner && (
            <Button small onClick={useBasicPlan}>
              {busy.again ? "Keep the first plan" : "Use a basic plan now"}
            </Button>
          )}
        </div>
      )}

      <main className="rc-main" data-step={allowed}>
        {allowed === "upload" && (
          <UploadStep
            study={study}
            book={opened?.book ?? null}
            isSample={opened?.isSample ?? false}
            sheetName={study.overrides.sheet ?? result?.sheets[0] ?? null}
            busy={text}
            problem={troubleAt("upload")}
            sampleLabel={sample?.label}
            kept={kept}
            onFile={openFile}
            onSample={openSample}
            onStudy={(patch) => change(patch, `Edited the ${Object.keys(patch)[0]}`, Object.keys(patch)[0])}
            tables={{ tables: study.tables, stripped, hasSheet: profile !== null, canFollow, onTables: (tables, label, typing) => change({ tables }, label, typing) }}
            onSheet={chooseSheet}
            onNext={() => go("clean")}
            onAll={straightThrough}
            onOpenKept={openKept}
          />
        )}
        {allowed === "clean" && result && (
          <CleanStep study={study} cleaned={result} busy={text} problem={troubleAt("clean")?.message ?? null} onCorrect={correct} onAnswer={answerSheet} onNext={() => toPlan()} />
        )}
        {allowed === "confirm" && plan && (
          <ConfirmStep
            coded={coded}
            questions={questions}
            must={must}
            blanks={blanks}
            noteOn={noteOn}
            answers={study.answers}
            busy={text}
            problem={troubleAt("confirm")?.message ?? null}
            onConfirm={(names, label) => change((s) => nameCodes(s, names), label)}
            onAnswer={answerPlan}
            onUse={(names) => matchPlan("confirm", names)}
            impossible={impossible}
            onCorrect={correct}
          />
        )}
        {allowed === "plan" && plan && context && profile && (
          <PlanStep
            study={study}
            plan={plan}
            columns={columns}
            context={context}
            issues={issues}
            profile={profile}
            canAskPlanner={adapters.callPlanner !== null}
            busy={text}
            problem={troubleAt("plan")?.message ?? null}
            onPlan={(next, label) => change({ plan: next }, label)}
            onOrder={orderGroups}
            must={must}
            onLeftOut={(leftOut, label) => change({ leftOut }, label)}
            questions={questions}
            blanks={blanks}
            openCodes={openCodes}
            impossible={impossible}
            tablesText={tablesText}
            madeForOther={madeForOther}
            onNewPlan={() => newPlan("plan")}
            outOfStep={outOfStep}
            onConfirm={() => go("confirm")}
            onReplan={() => matchPlan("plan")}
            onNext={toChapter}
          />
        )}
        {allowed === "chapter" && chapter && outputs && (
          <ChapterStep
            chapter={chapter}
            outputs={outputs}
            chapterNumber={study.chapterNumber}
            labelOf={nameOfColumn}
            stale={stale}
            unconfirmed={saved ? [] : openCodes.map((c) => c.label)}
            impossible={saved ? [] : impossible}
            blanks={saved ? [] : blanks}
            onDecide={() => {
              onward.current = true;
              go("confirm");
            }}
            onConfirmCodes={() => {
              onward.current = true;
              go("confirm");
            }}
            busy={text}
            problem={troubleAt("chapter")?.message ?? null}
            onRewrite={toChapter}
            onPolish={polish && !saved ? smooth : null}
            onNext={() => go("export")}
          />
        )}
        {allowed === "export" && chapter && (
          <ExportStep
            items={items}
            chapterNumber={study.chapterNumber}
            onChapterNumber={(chapterNumber) => change({ chapterNumber }, "Changed the chapter number", "chapterNumber")}
            includeMethods={study.includeMethods}
            onIncludeMethods={(includeMethods) => change({ includeMethods }, includeMethods ? "Added the methods paragraph" : "Left out the methods paragraph")}
            sendToStudio={toStudio}
            keep={keepIt}
            kept={finished !== null && keptKey === finished.key}
            stale={stale}
            methods={chapter.methodsParagraph}
          />
        )}
      </main>

      <footer className="rc-foot">
        <LockSimple size={15} aria-hidden />
        <p>
          Your sheet is read and tested on this computer. {adapters.callPlanner ? `Patient rows are never sent anywhere; only your question, column names and summaries${study.tables ? ", and the table headings shown to you," : ""} are used to choose the tests.` : "Nothing in it is sent anywhere."}
        </p>
      </footer>
    </div>
  );
}

