/** Collects what was changed, what must be asked, and what the user has undone. */
import type { Cell, CleaningChange, CleaningQuestion } from "../types";
import { isImpossible } from "./impossible";

/** Points at entries of CleanResult.changes. */
export interface ChangeRef {
  /** 1-based sheet row; null for every row the change touched. */
  row: number | null;
  columnId: string | null;
  rule: string;
  /** Only cells that held this. Leave out to match any. */
  before?: Cell;
}

export interface Draft {
  rule: string;
  /** Position in the dataset, null for a whole-column change. */
  at: number | null;
  columnId: string | null;
  before: Cell;
  after: Cell;
  reason: string;
  /** The sentence to use when many alike are folded into one line. */
  many?: (count: number, example: string) => string;
  needsReview?: boolean;
}

/** Up to this many alike are listed cell by cell. */
const LIST_LIMIT = 12;
const FORM_ONLY = new Set(["number_from_text", "date_from_text", "date_from_number", "unit_removed", "comma_removed", "decimal_comma", "unit_converted"]);

export class Recorder {
  private readonly drafts: Draft[] = [];
  readonly questions: CleaningQuestion[] = [];

  constructor(
    private readonly rowNumber: (at: number) => number,
    private readonly undo: ChangeRef[],
    private readonly answers: Record<string, string>,
  ) {}

  undone(rule: string, columnId: string | null, at: number | null, before: Cell): boolean {
    return this.undo.some(
      (u) =>
        u.rule === rule &&
        u.columnId === columnId &&
        (u.row === null || at === null || u.row === this.rowNumber(at)) &&
        (u.before === undefined || u.before === null || u.before === before),
    );
  }

  /** Notes a change unless the user undid it. Returns whether to go ahead. */
  change(d: Draft): boolean {
    if (this.undone(d.rule, d.columnId, d.at, d.before)) return false;
    this.drafts.push(d);
    return true;
  }

  /** Puts a question to the user, or returns the answer already given. */
  ask(q: CleaningQuestion): string | null {
    const given = this.answers[q.id];
    if (given !== undefined) return given;
    if (!this.questions.some((x) => x.id === q.id)) this.questions.push(q);
    return null;
  }
  answer(id: string): string | null {
    return this.answers[id] ?? null;
  }

  changes(): CleaningChange[] {
    const groups = new Map<string, Draft[]>();
    for (const d of this.drafts) {
      const k = JSON.stringify([d.columnId, d.rule, d.needsReview ?? false]);
      const g = groups.get(k);
      if (g) g.push(d);
      else groups.set(k, [d]);
    }
    const out: CleaningChange[] = [];
    const plain = (d: Draft): CleaningChange => ({
      row: d.at === null ? null : this.rowNumber(d.at),
      columnId: d.columnId,
      before: d.before,
      after: d.after,
      rule: d.rule,
      reason: d.reason,
      needsReview: d.needsReview ?? false,
    });
    const folded = (g: Draft[], same: boolean): CleaningChange => ({
      row: null,
      columnId: g[0].columnId,
      before: same ? g[0].before : null,
      after: same ? g[0].after : null,
      rule: g[0].rule,
      reason: g[0].many ? g[0].many(g.length, same ? `"${g[0].before}"` : `"${g[0].before}" became ${g[0].after === null ? "blank" : `"${g[0].after}"`}`) : `${g[0].reason} (${g.length} cells)`,
      needsReview: g[0].needsReview ?? false,
    });
    for (const g of groups.values()) {
      // Each impossible value needs an answer of its own.
      if (g.length <= LIST_LIMIT || g[0].at === null || isImpossible(g[0])) {
        out.push(...g.map(plain));
        continue;
      }
      const same = new Map<string, Draft[]>();
      for (const d of g) {
        const k = JSON.stringify([d.before, d.after]);
        const s = same.get(k);
        if (s) s.push(d);
        else same.set(k, [d]);
      }
      // Tidying that changes nothing but the form of a value needs one line only.
      if (!g[0].needsReview && FORM_ONLY.has(g[0].rule) && same.size > 1) out.push(folded(g, false));
      else if (same.size <= LIST_LIMIT) for (const s of same.values()) out.push(s.length > 1 ? folded(s, true) : plain(s[0]));
      else if (g[0].needsReview) out.push(...g.map(plain));
      else out.push(folded(g, false));
    }
    return out;
  }
}
