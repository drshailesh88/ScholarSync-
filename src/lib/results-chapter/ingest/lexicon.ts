/** What clinical headings and category words usually mean. */
import { plain } from "./text";

/** Heading in lower case with separators as spaces: "Pt_Age(yrs)" → "pt age yrs". */
export function headingWords(label: string): string {
  return plain(label)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%+]+/gu, " ")
    .trim();
}

// ── Plausible ranges ───────────────────────────────────────────────────────

export interface Range {
  name: string;
  low: number;
  high: number;
}

/** Limits beyond which a value is a typing error in a living patient, not just unusual. */
export function plausibleRange(label: string, unit: string | undefined, typical: number): Range | null {
  const h = ` ${headingWords(label)} `;
  const is = (re: RegExp) => re.test(h);
  if (is(/ (diff|difference|change|delta|percent|pct|ratio|index|sd|group|category|cat|grade|score|class|z|target|dose|duration|variab\w*|decrease|increase|fall|drop|at) /) && !is(/ (gcs|glasgow|apgar|bmi|body mass index|age) /)) return null;
  if (is(/ (gestation\w*|gest|ga|pog) /)) return typical > 45 ? null : { name: "gestational age in weeks", low: 4, high: 46 };
  if (is(/^ (pt |patient s? ?|patients |mother s? |maternal |paternal |participant s? |current |baseline )?age( (at|in|of|on|yrs?|years?|completed|patient|the|participants?|diagnosis|presentation|admission|enrol\w*|enrollment|surgery|baseline)( \w+){0,5})? $/) || h === " age ") {
    if (unit && unit !== "years") return null;
    return { name: "age in years", low: 0, high: 115 };
  }
  if (is(/ (sbp|systolic|sys bp|bp systolic) /)) return { name: "systolic blood pressure", low: 30, high: 320 };
  if (is(/ (dbp|diastolic|dia bp|bp diastolic) /)) return typical < 25 ? null : { name: "diastolic blood pressure", low: 10, high: 220 };
  if (is(/ (heart rate|pulse|pulse rate|hr) /) && typical > 35) return { name: "heart rate", low: 10, high: 350 };
  if (is(/ (respiratory rate|resp rate|rr) /) && typical > 8) return { name: "breathing rate", low: 1, high: 150 };
  if (is(/ (spo2|sao2|oxygen saturation|o2 sat\w*) /)) return typical > 1.5 ? { name: "oxygen saturation", low: 10, high: 100 } : null;
  if (is(/ (temp|temperature) /) && !is(/ (room|water|ambient|storage) /)) {
    if (typical > 30 && typical < 45) return { name: "temperature in °C", low: 20, high: 45 };
    if (typical > 85 && typical < 112) return { name: "temperature in °F", low: 68, high: 113 };
  }
  if (is(/ (hb|hemoglobin|haemoglobin|hgb) /) && !is(/ (a1c|glycated|glycosylated|s|f|a2) /)) {
    if (typical > 4 && typical < 22) return { name: "haemoglobin in g/dL", low: 0.5, high: 26 };
    if (typical > 40 && typical < 220) return { name: "haemoglobin in g/L", low: 5, high: 260 };
  }
  if (is(/ (hba1c|hb a1c) /) && typical > 3 && typical < 16) return { name: "HbA1c in %", low: 2, high: 25 };
  if (is(/ (height|ht) /) && !is(/ (fundal|uterine|tumou?r|fall|bed) /)) {
    if (typical >= 100 && typical < 220) return { name: "height in cm", low: 25, high: 250 };
    if (typical > 1 && typical < 2.3) return { name: "height in metres", low: 0.25, high: 2.5 };
  }
  if (is(/ (weight|wt|bw|body weight) /) && !is(/ (birth|placenta\w*|specimen|gland|tumou?r|loss\w*|blood|gain|baby|fetal|foetal) /) && typical > 30 && typical < 200) return { name: "body weight in kg", low: 0.3, high: 400 };
  if (is(/ (bmi|body mass index) /)) return typical > 10 && typical < 60 ? { name: "body mass index", low: 7, high: 110 } : null;
  if (is(/ (gcs|glasgow coma) /)) return { name: "Glasgow Coma Scale", low: 3, high: 15 };
  if (is(/ apgar /)) return { name: "Apgar score", low: 0, high: 10 };
  if (is(/ ph /) && typical > 6.5 && typical < 8) return { name: "blood pH", low: 6.3, high: 8 };
  if (is(/ (ef|lvef|ejection fraction) /) && typical > 5) return { name: "ejection fraction in %", low: 3, high: 95 };
  return null;
}

/** Quantities that cannot be negative. */
export function cannotBeNegative(label: string): boolean {
  return / (age|sbp|dbp|systolic|diastolic|pulse|heart rate|hb|hemoglobin|haemoglobin|height|weight|bmi|creatinine|urea|platelets?|wbc|tlc|los|length of (hospital )?stay|duration) /.test(` ${headingWords(label)} `) && !/ (diff|difference|change|delta|z|decrease|increase|loss|gain|sds|sd|score|log|ln|residual|deviation|deficit|balance|time|clearance|slope) /.test(` ${headingWords(label)} `);
}

// ── What a heading is about ────────────────────────────────────────────────

const has = (label: string, re: RegExp) => re.test(` ${headingWords(label)} `);

export const isSexHeading = (l: string) => has(l, / (sex|gender) /) && !has(l, / (partner|intercourse|sexual|active|first|debut|baby|child|condom|unsafe|worker|early|risk|having|had|multiple|protected|unprotected|safe|education|during|frequency|anal|oral|transactional) /);
export const isAgeHeading = (l: string) => has(l, / age /) && !has(l, / (gestation\w*|group|category|cat|grp|range|class) /);
export const isGroupHeading = (l: string) => has(l, / (group|groups|grp|arm|arms|randomi[sz]ation number|random\w* number|treatment|intervention|allocation|randomi[sz]ation|randomi[sz]ed|cohort|case control|cases? controls?|exposure) /) && !has(l, / (age|blood|abo|ethnic|income|support|self help|peer|past|previous|history|before|after|other|duration|delay) /);
export const isDateHeading = (l: string) => has(l, / (date|dates|dob|doa|dod|dos|doe|doi|do admission|d o a|d o b|d o d|d o s) /) && !has(l, / (days|up ?to date|age|duration) /);
export const isBirthDateHeading = (l: string) => has(l, / (dob|d o b|date of birth|birth ?date|birth ?day) /);
export const isPressureHeading = (l: string) => has(l, / (bp|b p|blood pressure|sbp dbp|systolic diastolic) /);

/** Amounts, times, counts and scores: numbers even when few different values occur. */
export const isMeasureHeading = (l: string) =>
  has(
    // "Drug 2-4 month" says when, not how many.
    l.replace(/\d+\s*(?:st|nd|rd|th)?\s*-?\s*(?:days?|weeks?|months?|mon|years?|hrs?|hours?|mins?|minutes)\b/gi, " ").replace(/\bnumber(?=(of)?[a-z]{4})/gi, "number "),
    / (number|numbers|no|nos|num|n|count|counts|total|sum|score|scores|scale|points|duration|time|days?|weeks?|months?|years?|hrs?|hours?|mins?|minutes|length|size|volume|dose|dosage|level|levels|rate|los|stay|interval|age|parity|gravida|gravidity|para|children|siblings|pregnancies|abortions?|miscarriages|deliveries|births|episodes?|attacks?|visits?|times|frequency|members|household|persons|people|lesions|nodes|vessels|stents|grafts|units?|transfus\w*|cigarettes|packs?|pack years|gcs|apgar|vas|nrs|pain|bmi|weight|wt|height|ht|sofa|apache|qsofa|curb|cci|charlson|mews|news|index|ratio|mg|ml|cm|mm|kg|percent|%|pct|concentration|titer|titre|hb|wbc|creatinine|urea|bilirubin|albumin|potassium|sodium|crp|tsh|t3|t4|inr|temperature|temp|pulse|sbp|dbp|spo2) /,
  ) && !has(l, / (group|groups|grp|category|categories|cat|categorized|categorised|class|classes|classification|type|grade|stage|quartile|tertile|\d ?(gr|grp|groups?|cat|categories)|level of education|education level|educational level|income level|coded|recode) /);

/** Measured amounts that never run 0, 1, 2 over a whole chart, and headings that name no amount at all. */
export const isUnclearAmount = (l: string) =>
  / (hb|h[a]?emoglobin|wbc|tlc|platelets?|creatinine|urea|bilirubin|albumin|potassium|sodium|crp|esr|tsh|hba1c|glucose|bmi|weight|wt|height|ht|temperature|temp|pulse|sbp|dbp|spo2|concentration|levels?|titer|titre) /.test(` ${headingWords(l)} `) ||
  (/(^| )(number|no|nos|size|level|frequency)$/.test(headingWords(l)) && !/\b(family|household|sibship|litter|children|child\w*|pregnanc\w*|parity|abortions?|visits?)\b/.test(headingWords(l)));

export const isOrdinalHeading = (l: string) =>
  has(l, / (grade|grades|grading|stage|staging|performance status|nyha|asa|killip|child|child pugh|ctp|severity|ecog|kps|mrs|rankin|class|ccs|mallampati|kellgren|kl|birads|bi rads|pirads|clavien|dindo|hurley|fitzpatrick|wagner|tnm|t stage|n stage|figo|rai|binet|quartile|tertile|quintile|likert|satisfaction|agreement|education|educational|literacy|socio ?economic|ses|kuppuswamy|age group|age category|agecat|age cat|age grp|bmi category|bmi cat|bmi group|cdr|mmrc|gold) |^ (c|p|yp)?[tnm] ?(stage|status|category|classification)? $/) &&
  !has(l, / (number|no|date|time|duration|days|score|type|assessment) /);

/** Categories whose numbers never mean amounts. */
export const isNominalHeading = (l: string) =>
  // "In-hospital death" is a yes or no, not the name of a hospital.
  has(l.replace(/\b(in|intra|pre|out of|post)[- ]?hospital\b/gi, " "), / (occupation|occupational|job|religion|ethnicity|ethinicity|race|caste|tribe|marital|marrital|residence|region|state|district|province|zone|site|centre|center|hospital|facility|ward|department|unit name|diagnosis|dx|type|kind|cause|reason|etiology|aetiology|organism|pathogen|species|histology|histological|location|side|laterality|mode|route|method|source|reg|regimen|types|procedure|outcome|status|genotype|allele|blood group|bloodgroup|profession|setting|season|insurance|specialty|speciality|[a-z]{3,}(type|category|grp|group)) /);

// ── Yes/no and sex words ───────────────────────────────────────────────────

/** -1 for a "no" word, 1 for a "yes" word, 0 for anything else. */
export function yesNo(text: string): -1 | 0 | 1 {
  const t = plain(text).toLowerCase().replace(/[.!]+$/, "").replace(/\s*\(\s*([+-])\s*\)$/, "$1");
  if (/^(y+|ye+s+|yea|ye|yes\+|\+|\+ve|\+ ve|ve\+|positive|positve|postive|pos|present|presnt|true|done|t|checked|✓|√|✔)$/.test(t)) return 1;
  if (/^(n+|no+|not|-|-ve|- ve|ve-|negative|negetive|neg|absent|abscent|absnt|nil|nill|none|false|f|0|not present|unchecked|✗|✕|×)$/.test(t)) return t === "0" ? 0 : -1;
  return 0;
}

/** The pair of words a yes/no column is mostly written in. */
export function yesNoPair(words: string[]): [string, string] {
  const all = words.map((w) => plain(w).toLowerCase());
  const score = (re: RegExp) => all.filter((w) => re.test(w)).length;
  const pairs: [[string, string], number][] = [
    [["No", "Yes"], score(/^(y|n|yes|no|yess|t|f|true|false)\.?$/) + 0.5],
    [["Negative", "Positive"], score(/^(pos|neg|[+-]\s?(ve)?$|ve[+-]$|postive)/)],
    [["Absent", "Present"], score(/^(pres|abs|not present)/)],
    [["Unchecked", "Checked"], score(/checked$/)],
  ];
  return pairs.sort((a, b) => b[1] - a[1])[0][0];
}

export function sexWord(text: string): "Male" | "Female" | "Other" | null {
  const t = plain(text).toLowerCase().replace(/[.\s]+$/, "");
  if (/^(m|male|males|man|men|boy|mail|mael|male child|mch|♂)$/.test(t)) return "Male";
  if (/^(f|female|females|femal|femail|fmale|femle|femlae|woman|women|w|girl|fch|female child|♀)$/.test(t)) return "Female";
  if (/^(t|tg|transgender|trans|other|others|intersex|third gender)$/.test(t)) return "Other";
  return null;
}

// ── Order of categories ────────────────────────────────────────────────────

const ROMAN: Record<string, number> = { "0": 0, i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };

/** Each family lists words from least to most; a column is ordinal when one family explains all of it. */
const SCALES: RegExp[][] = [
  [/^(none|no|nil|absent|normal|negative|not at all|remission|inactive)$/, /^(trace|trivial|minimal|very mild|sub ?clinical)$/, /^(mild|slight|a little)$/, /^mild (to|-|\/) ?moderate$|^mild-moderate$/, /^(moderate|moderately severe|medium)$/, /^(moderate|mild) (to|-|\/) ?severe$|^moderate-severe$/, /^(severe|marked|heavy)$/, /^(very severe|critical|profound|extreme|life threatening)$/],
  [/^(very low|lowest)$/, /^(low|lower|poor)$/, /^(lower middle|low middle)$/, /^(borderline|medium|middle|moderate|intermediate|average|normal|mid)$/, /^(upper middle|high middle)$/, /^(high|higher|upper|rich)$/, /^(very high|highest)$/],
  [/^(lower|lower class|poor)$/, /^(upper lower)( class)?$/, /^(lower middle|middle)( class)?$/, /^(upper middle)( class)?$/, /^(upper|rich)( class)?$/],
  [/^never$/, /^(rarely|seldom)$/, /^(sometimes|occasionally|occasional)$/, /^(often|frequently|usually)$/, /^(always|very often|daily)$/],
  [/^(very strongly|completely|totally|fully) disagree$/, /^strongly disagree$/, /^disagree$/, /^(mildly|slightly|somewhat|partially|partly) disagree$/, /^(neutral|undecided|not sure|neither agree (n?or) disagree|uncertain|no idea|no opinion)$/, /^(mildly|slightly|somewhat|partially|partly) agree$/, /^agree$/, /^strongly agree$/, /^(very strongly|completely|totally|fully) agree$/],
  [/^(nulliparous|nullipara|nullip)$/, /^(primiparous|primipara|primi|primigravida)$/, /^(multiparous|multipara|multi|multigravida)$/, /^(grand ?multi\w*)$/],
  [/^(very poor|very bad)$/, /^(poor|bad)$/, /^(fair|average|satisfactory|moderate)$/, /^good$/, /^very good$/, /^excellent$/],
  [/^(very dissatisfied|very unsatisfied)$/, /^(dissatisfied|unsatisfied|not satisfied)$/, /^neutral$/, /^satisfied$/, /^(very satisfied|highly satisfied)$/],
  [/^(illiterate|no formal education|uneducated|no education|unable to read and write|cannot read and write|none)$/, /^(literate|can read and write|read and write|able to read and write|just literate)$/, /^(primary|primary school|primary education|elementary)$/, /^(middle|middle school|upper primary)$/, /^(secondary|secondary school|secondary education|high school|matric|ssc)$/, /^(higher secondary|higher secondary school|senior secondary|intermediate|hsc|preparatory|puc)$/, /^(diploma|certificate|college)$/, /^(tertiary|graduate|graduation|degree|university|college and above|diploma and above|higher education|bachelor|above secondary|college\/university)$/, /^(post ?graduate|post-graduate|masters?|above degree|phd|doctorate)$/],
  [/^(neonates?|newborns?|infants?)$/, /^(child|children|toddlers?|paediatrics?|pediatrics?)$/, /^(adolescents?|teenagers?|youths?|young|young adults?)$/, /^(adults?|middle ?-?aged?)$/, /^(elderly|old|older adults?|senior|aged)$/],
  [/^under ?-?weight$/, /^(normal|normal weight|healthy|healthy weight)$/, /^over ?-?weight$/, /^(obese|obesity)$/, /^(morbid(ly)? obes\w+|severe(ly)? obes\w+)$/],
  [/^(well|well differentiated)$/, /^(moderate|moderately|moderately differentiated|mod)$/, /^(poor|poorly|poorly differentiated)$/, /^undifferentiated$/],
  [/^(neg|negative|nil|absent|-|0)$/, /^(trace|tr|\+\/-|scanty)$/, /^(\+|1\+|\+1)$/, /^(\+\+|2\+|\+2)$/, /^(\+\+\+|3\+|\+3)$/, /^(\+\+\+\+|4\+|\+4)$/],
  [/^(cr|complete (response|remission))$/, /^(pr|partial (response|remission))$/, /^(sd|stable( disease)?)$/, /^(pd|progress\w*( disease)?)$/],
  [/^(pre-?op\w*|baseline|before|pre|pre ?test)$/, /^(intra ?-?op\w*|during)$/, /^(post-?op\w*|after|post|post ?test|follow ?-?up)$/],
];

const NTH = ["first", "second", "third", "fourth", "fifth", "sixth"];

/** A rank for each label when together they form a recognised order, else null. */
export function ordinalRanks(labels: string[], least = 3): number[] | null {
  const words = labels.map((l) => plain(l).toLowerCase().replace(/\s*:.*$/, "").replace(/[.]+$/, "").trim());
  if (words.length < least) return null;
  // "Mild LV dysfunction", "Overweight (25-30)": the first word or the part before the bracket decides.
  const short = words.map((w) => w.replace(/\s*\(.*\)?$/, "").replace(/^(very severe|mild to moderate|moderate to severe|trace|trivial|mild|moderate|severe)\b.*$/, "$1") || w);
  for (const tried of [words, short]) {
    for (const scale of SCALES) {
      const ranks = tried.map((w) => scale.findIndex((re) => re.test(w)));
      if (ranks.every((r) => r >= 0) && new Set(ranks).size === ranks.length) return ranks;
    }
  }
  // Grade II, stage IIIb, class 3, T2a, N1
  const staged = words.map((w) => {
    const m = /^(?:(?:grade|gr|stage|class|type(?= ?[ivx])|killip|killip class|nyha|nyha class|asa|level|degree|bcva|cin|g|t|n|m|pt|pn|ct|cn|p|f|a|s|b)[\s.-]*)?(0|i{1,3}|iv|vi?|[0-9])\s*-?\s*([a-e])?(?:\s*(?:degree|stage|grade))?$/.exec(w);
    if (!m) return /^(t|n|p?t|p?n)?is$/.test(w) ? 0.5 : NaN;
    return (ROMAN[m[1]] ?? Number(m[1])) + (m[2] ? (m[2].charCodeAt(0) - 96) / 10 : 0);
  });
  const prefix = new Set(words.map((w) => /^[a-z]*?(?=[\s.-]*(0|i{1,3}|iv|vi?|\d)\b)/.exec(w)?.[0] ?? ""));
  // 1st, 2nd, 3rd line; first, second, third
  const nth = words.map((w) => /^(\d{1,2})(?:st|nd|rd|th)\b\s*(.*)$/.exec(w) ?? /^(first|second|third|fourth|fifth|sixth)\b\s*(.*)$/.exec(w));
  if (nth.every((m) => m !== null) && new Set(nth.map((m) => m?.[2])).size === 1) {
    const at = nth.map((m) => Number(m?.[1]) || NTH.indexOf(m?.[1] ?? "") + 1);
    if (new Set(at).size === at.length) return at;
  }
  if (staged.every((x) => !Number.isNaN(x)) && new Set(staged).size === staged.length && prefix.size <= 2 && words.some((w) => /[ivx]|grade|stage|class|^[a-z]{1,2}\d/.test(w))) return staged;
  // Number bands: <20, 20-29, >=45, up to 5 years
  const open = words.some((w) => /or more|and above|above|\d\s*\+|^[>≥<≤]/.test(w));
  const bands = words.map((w) => {
    const s = w.replace(/,(?=\d{3})/g, "").replace(/\s*(years?|yrs?|months?|days?|weeks?|kg|cm|mm ?hg|etb|rs|birr)\b\.?/g, "").replace(/(\d)\s*(?!and\b|above|or\b|to\b|plus)[a-z/()%²]+$/, "$1").trim();
    const range = /^(-?\d+(?:\.\d+)?)(?:\/\d+)?\s*(?:-|to)\s*(\d+(?:\.\d+)?)(?:\/\d+)?$/.exec(s);
    if (range) return Number(range[1]);
    const less = /^(?:<=?|≤|less than|below|under|up ?to|upto)\s*=?\s*(\d+(?:\.\d+)?)/.exec(s);
    if (less) return Number(less[1]) - 1e6;
    const more = /^(?:>=?|≥|more than|above|over|greater than)\s*=?\s*(\d+(?:\.\d+)?)/.exec(s) ?? /^(\d+(?:\.\d+)?)\s*(?:\+|[~〜-]|and above|and more|or more|& above|above)$/.exec(s);
    if (more) return Number(more[1]) + 0.5;
    // "0, 1, 2, 3 or more"
    if (open && /^\d{1,3}$/.test(s)) return Number(s);
    if (open && /^(none|nil|no)$/.test(s)) return -2e6;
    return NaN;
  });
  if (bands.every((x) => !Number.isNaN(x)) && new Set(bands).size === bands.length) return bands;
  return null;
}

/** For two-level columns: the lower number is the reference, the higher the event. */
export function eventRank(label: string): number {
  const t = plain(label).toLowerCase();
  if (/^(no|not|non|none|absent|negative|neg|normal|alive|survived|survivors?|surviving|living|recovered|discharged?|censored?|controls?|healthy|placebo|benign|conventional|standard|unexposed|uninfected|success(ful)?|favou?rable|good|never|unchecked|incomplete|intact|stable|improved|well|cured|adherent|controlled|unilateral|elective|before|pre|baseline|early|mild|low|without)\b/.test(t) || /^(non|un|in)[- ]?(smoker|exposed|infected|diabetic|obese|hypertensive|reactive)/.test(t)) return 0;
  if (/^(yes|present|positive|pos|abnormal|dead|died|death|deceased|expired|non-?surviv\w*|event|cases?|patients?|diseased?|treatment|intervention|treated|drug|malignant|exposed|infected|failure|failed|unfavou?rable|poor|recurr\w*|relapse\w*|checked|complicated|unstable|uncontrolled|not controlled|non-?adherent|bilateral|emergency|after|post|late|severe|high|with)\b/.test(t)) return 2;
  return 1;
}

// ── People ─────────────────────────────────────────────────────────────────

const NAME_WORDS = new Set(
  "kumar singh devi sharma verma gupta khan ali begum bai lal ram das patel shah reddy rao nair pillai iyer yadav jha mishra tiwari pandey dubey chauhan rathore meena jat joshi kulkarni patil deshmukh pawar jadhav shinde more kaur gill sandhu ghosh bose banerjee mukherjee chatterjee dutta sarkar roy mondal biswas sheikh shaikh ansari ahmed ahmad mohammed mohammad mohd md hussain hussein fatima bibi khatun akhtar siddiqui naik gowda shetty hegde murthy krishnan subramanian lakshmi laxmi saraswati radha geeta gita sita sunita anita kavita savita rekha usha asha meera pooja priya neha ravi suresh ramesh mahesh rajesh mukesh dinesh ganesh santosh sanjay vijay ajay anil sunil manoj ashok vinod prakash mohan sohan raju babu prasad thakur chaudhary choudhary chowdhury sahu nath rani kumari bhai ben tamang shrestha gurung thapa rai adhikari khatri".split(" "),
);
/** Share of cells that read like a person's name. */
export function looksLikeNames(values: string[]): number {
  if (values.length === 0) return 0;
  let hits = 0;
  for (const v of values) {
    const t = plain(v).toLowerCase();
    if (/\d/.test(t)) continue;
    if (/^(mr|mrs|ms|miss|smt|shri|sri|sh|km|kum|master|baby of|b\/o|w\/o|s\/o|d\/o|dr)\b\.?\s*\w+/.test(t)) hits++;
    else {
      const w = t.split(/[\s.]+/).filter(Boolean);
      if (w.length >= 1 && w.length <= 4 && w.some((x) => NAME_WORDS.has(x))) hits++;
    }
  }
  return hits / values.length;
}
