/** Finding columns that could tell a reader who the patient is. */
import type { Cell } from "../types";
import type { TableColumn } from "./layout";
import { headingWords, isBirthDateHeading, looksLikeNames } from "./lexicon";
import { cellText } from "./text";

export type IdentifierKind = "name" | "phone" | "email" | "address" | "hospital_number" | "national_id" | "birth_date" | "signature";

export const IDENTIFIER_WORDS: Record<IdentifierKind, string> = {
  name: "a person's name",
  phone: "a phone number",
  email: "an email address",
  address: "an address",
  hospital_number: "a hospital or registration number",
  national_id: "a national identity number",
  birth_date: "a full date of birth",
  signature: "a signature or web address",
};

const PHONE = /^(\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const AADHAAR = /^\d{4}[\s-]\d{4}[\s-]\d{4}$/;

/** Names of things, not of people. */
const THING = / (drug|drugs|medicine|medication|disease|procedure|operation|surgery|hospital|facility|school|college|university|sample|gene|organism|bacteria|species|brand|product|test|variable|block|site|clinic|ward|department|company|antibiotic|diagnosis|institution|centre|center|trade|generic|virus|strain|food|plant|crop|variety|group|file|study|event|market|project|item|compounds?|chemical|molecule|complications?|compli|symptoms?|dish|pathogen|agent|equipment|device|implant|vaccine|programme?|author|journal|country|state|district|region) /;

export function identifierKind(column: TableColumn, values: Cell[]): IdentifierKind | null {
  // SPSS columns have a short name and a fuller label; either may give it away.
  return kindFrom(column.heading || column.label, values) ?? (column.heading && column.heading !== column.label ? kindFrom(column.label, values) : null);
}

function kindFrom(heading: string, values: Cell[]): IdentifierKind | null {
  const h = ` ${headingWords(heading)} `;
  const texts = values.map(cellText).filter((t) => t !== "");
  if (texts.length === 0) return null;
  const distinct = new Set(texts).size / texts.length;
  const share = (re: RegExp) => texts.filter((t) => re.test(t)).length / texts.length;
  const digits = texts.filter((t) => /^[a-z/ -]{0,8}\d[\d/ -]{3,}[a-z]?$/i.test(t)).length / texts.length;

  // What the cells look like, whatever the heading says.
  if (share(EMAIL) >= 0.3) return "email";
  if (share(/^https?:\/\//i) >= 0.5) return "signature";
  if (share(AADHAAR) >= 0.5) return "national_id";
  if (share(PHONE) >= 0.5 && distinct > 0.5 && texts.length >= 3) return "phone";

  if (isBirthDateHeading(heading) && !/ (birth order|age) /.test(h)) return "birth_date";
  if (/ (e ?mail|mail id) /.test(h) && !/ (receive|sent|use) /.test(h)) return share(/@/) > 0 || distinct > 0.5 ? "email" : null;
  if (/ (aadhaar|aadhar|adhar|adhaar|abha|pan no|pan number|voter id|passport|national id|nid|cnic|ssn|social security) /.test(h) && distinct > 0.3 && !isYesNo(texts)) return "national_id";
  if (/ (mobile|phone|telephone|tel|cell no|whatsapp|contact (no|number|details)|ph no|mob no) /.test(h) && share(/\d{6,}/) > 0.3) return "phone";
  if (/ contact /.test(h) && share(/^\+?[\d\s-]{8,}$/) > 0.5) return "phone";

  const numberHeading = / (uhid|mrn|mrd|umr|crn|opd? no|ipd? no|ip number|op number|ipno|opno|cr no|cr number|hosp no|hospital (no|number|id)|hosp id|reg ?no|regd? (no|number)|registration (no|number)?|admission no|adm no|admission number|file no|file number|folder (no|number)|chart no|card no|card number|patient card|medical record|health (id|card)|insurance (no|number)|bed no|mr no|mr number|ip op no|inpatient (no|number)|outpatient (no|number)|unit no|lab no|case sheet no|e ?hospital|barcode) /;
  if (numberHeading.test(h) && !/ (cost|visits|number of) /.test(h) && (distinct > 0.5 || digits > 0.6) && !isYesNo(texts)) return "hospital_number";
  if (/^ (ip|op|ipd|opd|ip op|op ip|cr|mr|hn|an|hospital|registration|reg) $/.test(h) && digits > 0.7 && distinct > 0.5) return "hospital_number";
  // "Patient ID" holding long, unordered numbers is a hospital number, not a study number.
  if (/ (id|patient (no|number|code)|patientid|pt id|pid|id no) /.test(h) && !/ (study|sample|record|participant|subject|serial|respondent|anonymi[sz]ed) /.test(h)) {
    const long = texts.filter((t) => /^\d{5,}$/.test(t)).map(Number);
    if (long.length > texts.length * 0.7 && distinct > 0.3 && !(Math.max(...long) - Math.min(...long) <= texts.length * 1.5)) return "hospital_number";
  }

  const nonNumeric = texts.filter((t) => /[^\d\s.,/-]/.test(t)).length / texts.length;
  if (/ (address|addr|street|house no|locality|residential address) /.test(h) && nonNumeric > 0.5 && distinct > 0.3) return "address";
  if (/ (pin ?code|post ?code|postal code|zip ?code) |^ zip $/.test(h) && distinct > 0.05) return "address";
  if (/ (village|town|mohalla|kebele|place|native place|city|taluk|tehsil) /.test(h) && !/ (delivery|birth|occurrence|death|work|treatment|residence|surgery|type) /.test(h) && nonNumeric > 0.5 && distinct > 0.4 && texts.length >= 8) return "address";
  if (/ (gps|latitude|longitude|geo ?location|coordinates) /.test(h) && distinct > 0.2) return "address";
  if (/ (signature|sign) /.test(h) && nonNumeric > 0.5 && !/ (sign of|signs) /.test(h) && distinct > 0.5) return "signature";

  if (/ (name|names|initials|patients name|patientname|pt name|s o|w o|d o|father|husband|guardian|interviewer|investigator|enumerator|surgeon|consultant|doctor) /.test(h) && !THING.test(h)) {
    const spoken = / (name|names|initials|patientname) /.test(h);
    // "Husband" and "Surgeon" alone are often yes/no or grades: ask the cells.
    if (nonNumeric > 0.6 && !isYesNo(texts) && (spoken ? distinct > 0.15 || looksLikeNames(texts) > 0.2 : distinct > 0.5 && looksLikeNames(texts) > 0.3)) return "name";
  }
  if (texts.length >= 5 && distinct > 0.6 && nonNumeric > 0.9 && looksLikeNames(texts) >= 0.4 && Math.max(...texts.map((t) => t.length)) <= 60) return "name";
  return null;
}

function isYesNo(texts: string[]): boolean {
  return texts.filter((t) => /^(yes|no|y|n|0|1)$/i.test(t)).length > texts.length * 0.8;
}

const IN_TEXT: [RegExp, string][] = [
  [/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/gi, "[email removed]"],
  [/(?<!\d)(\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, "[phone removed]"],
  [/(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)/g, "[number removed]"],
];

/** Blanks out phone numbers and emails inside a comment. Null when there are none. */
export function scrubText(text: string): string | null {
  let out = text;
  for (const [re, by] of IN_TEXT) out = out.replace(re, by);
  return out === text ? null : out;
}
