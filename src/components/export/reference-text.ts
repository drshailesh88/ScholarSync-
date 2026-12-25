/**
 * Plain reference details as the Word exporters need them, and how they are
 * printed. Matches what the Studio shows on screen (Vancouver).
 */
export interface ReferenceDetails {
  id: string;
  title: string;
  authors: { family: string; given: string }[];
  year?: number;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  doi?: string;
}

/** Read a stored or posted reference without trusting its shape. */
export function readReference(value: unknown): ReferenceDetails | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const text = (key: string): string | undefined => {
    const raw = record[key];
    const string = typeof raw === "number" ? String(raw) : raw;
    return typeof string === "string" && string.trim() ? string.trim() : undefined;
  };
  const id = text("id");
  const title = text("title");
  if (!id || !title) return null;

  const authors = Array.isArray(record.authors)
    ? record.authors.flatMap((author: unknown) => {
        if (typeof author === "string") return [{ family: author, given: "" }];
        if (typeof author !== "object" || author === null) return [];
        const { family, given } = author as Record<string, unknown>;
        return typeof family === "string" && family.trim()
          ? [{ family: family.trim(), given: typeof given === "string" ? given.trim() : "" }]
          : [];
      })
    : [];
  const year = Number(record.year);

  return {
    id,
    title,
    authors,
    year: Number.isFinite(year) && year > 0 ? year : undefined,
    journal: text("journal"),
    volume: text("volume"),
    issue: text("issue"),
    pages: text("pages"),
    publisher: text("publisher"),
    doi: text("doi"),
  };
}

export function formatVancouver(ref: ReferenceDetails): string {
  const parts: string[] = [];

  if (ref.authors.length > 0) {
    const names = ref.authors.slice(0, 6).map(({ family, given }) => {
      const initials = given
        .split(/[\s.-]+/)
        .map((name) => name.charAt(0).toUpperCase())
        .join("");
      return initials ? `${family} ${initials}` : family;
    });
    parts.push(names.join(", ") + (ref.authors.length > 6 ? ", et al." : "."));
  }

  parts.push(/[.?!]$/.test(ref.title) ? ref.title : `${ref.title}.`);

  if (ref.journal) {
    let source = `${ref.journal.replace(/\.$/, "")}.`;
    let where = ref.year ? ` ${ref.year}` : "";
    if (ref.volume) where += `${ref.year ? ";" : " "}${ref.volume}`;
    if (ref.volume && ref.issue) where += `(${ref.issue})`;
    if (ref.pages) where += `:${ref.pages}`;
    if (where) source += `${where}.`;
    parts.push(source);
  } else {
    const rest = [ref.publisher, ref.year].filter(Boolean).join("; ");
    if (rest) parts.push(`${rest}.`);
  }

  if (ref.doi) parts.push(`doi:${ref.doi.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, "")}`);
  return parts.join(" ");
}

/** "Rao, 2020" / "Rao & Iyer, 2020" / "Rao et al., 2020" */
export function formatAuthorYear(ref: ReferenceDetails): string {
  const names = ref.authors.map((author) => author.family);
  const who =
    names.length === 0
      ? "Unknown"
      : names.length > 2
        ? `${names[0]} et al.`
        : names.join(" & ");
  return `${who}, ${ref.year ?? "n.d."}`;
}

const NUMERIC_STYLES = new Set(["vancouver", "ama", "icmje", "ieee"]);

export function isNumericStyle(style: string | undefined): boolean {
  return style === undefined || NUMERIC_STYLES.has(style);
}

/** Remove a number typed in front of an entry: "3. ", "[3] ", "3) ". */
export function stripEntryNumber(entry: string): string {
  return entry.replace(/^\s*(?:\[\d{1,4}\]|\d{1,4}[.)])\s+/, "").trim();
}
