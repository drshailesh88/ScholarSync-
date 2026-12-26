/**
 * Results written in words: "twelve patients", "half of the women", "twice as
 * likely". `checkProse` holds these to the same rule as digits. Words that count
 * parts of the study ("two groups", "one unit", "three visits") are left alone.
 */
export interface WordClaims {
  /** Whole numbers that may be stated, as in the digit check. `counted`: the number counts people or events. */
  has(value: number, counted: boolean): boolean;
  /** Percentages the analysis printed. */
  percents: readonly number[];
  /** Odds, risk, rate, hazard and likelihood ratios the analysis printed. */
  ratios: readonly number[];
  /** Whether a phrase appears in the results themselves, for example as a category name. */
  known(phrase: string): boolean;
}
export interface WordProblem { token: string; index: number; message: string }

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const VALUE = new Map<string, number>([...SMALL.map((w, i): [string, number] => [w, i]), ...TENS.map((w, i): [string, number] => [w, 20 + 10 * i])]);
const UNDER_TEN = SMALL.slice(1, 10).join("|");
const BELOW_100 = `(?:(?:${TENS.join("|")})(?:[- ](?:${UNDER_TEN}))?|${[...SMALL].reverse().join("|")})`;
const NUMBER_WORDS = new RegExp(`\\b(?:(?:(?:${UNDER_TEN}|a) hundred)(?: and ${BELOW_100})?|a dozen|${BELOW_100})\\b`, "gi");

/** "forty-two" → 42; "one hundred and five" → 105. */
export function wordValue(words: string): number {
  let total = 0;
  for (const w of words.toLowerCase().split(/[- ]/)) {
    if (w === "hundred") total = (total || 1) * 100;
    else if (w === "dozen") total = 12;
    else total += VALUE.get(w) ?? 0;
  }
  return total;
}

/** Who or what a result counts. */
const PEOPLE = /^(patients|participants|subjects|people|persons|women|men|children|infants|babies|neonates|newborns|mothers|adults|girls|boys|individuals|cases|controls|deaths|events|records|admissions|births|deliveries|pregnancies|eyes|knees|hips|limbs|teeth|died|developed|had|were)$/i;
/** "77 patients", "77 of the 80 women": a count, which must be a count in the results and not a rounded percentage. */
export const countsPeople = (after: string): boolean =>
  /^\s+(?:(?:of|the|these|those|all|other|remaining|more|eligible|included)\s+)*(?:patients|participants|subjects|people|persons|women|men|children|infants|babies|neonates|newborns|mothers|adults|girls|boys|individuals|deaths|events)\b/i.test(after);
const PERSON = /^(patient|participant|subject|person|woman|man|child|infant|baby|neonate|newborn|mother|adult|death|event|record|died)$/i;
const MEASURE = /^(%|percent|percentage|years|months|weeks|days|hours|minutes|points|kg|cm|mm|ml|mg|litres|liters)$/i;
/** Parts of the design, which are not results. */
const DESIGN = /^(groups?|arms?|units?|tables?|figures?|panels?|sections?|categor(?:y|ies)|levels?|grades?|stages?|classes|tests?|comparisons?|analys[ie]s|models?|raters?|observers?|methods?|markers?|occasions?|visits?|times?|variables?|factors?|predictors?|measurements?|measures?|readings?|sides?|tails?|ways?|columns?|rows?|curves?|parts?|steps?|aims?|objectives?|outcomes?|questions?|standard|deviations?|pairs?|types?|kinds?|sets?|scales?|treatments?|drugs?|approaches|periods?|phases?|items?|proportions?|areas?|intervals?|means?|medians?|cells?)$/i;
const FILLER = /^(of|the|these|those|them|or|and|more|fewer|less|other|all|our|their|remaining|main|separate|different|independent|further|additional|consecutive|repeated|whole|full|study|eligible|included|treated|untreated|older|younger|affected)$/i;

const HEDGE = /\b(about|around|nearly|almost|roughly|approximately|some|just (?:over|under)|close to)\s+(?:a\s+|one\s+)?$/i;
const ABOVE = /\b(more than|over|above|at least|exceeding|greater than)\s+(?:a\s+|one\s+)?$/i;
const BELOW = /\b(less than|fewer than|under|below|at most|up to)\s+(?:a\s+|one\s+)?$/i;

/** Whether some number in `list` could honestly be called `target` after the words in `before`. */
function near(list: readonly number[], target: number, before: string, exact: number, loose: number): boolean {
  if (ABOVE.test(before)) return list.some((v) => v > target - 1e-9 && v <= target * 1.35);
  if (BELOW.test(before)) return list.some((v) => v < target + 1e-9 && v >= target * 0.65);
  const slack = HEDGE.test(before) ? loose : exact;
  return list.some((v) => Math.abs(v - target) <= slack);
}

const PARTS: Record<string, number> = { half: 2, halves: 2, third: 3, quarter: 4, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, tenth: 10 };
const FRACTION = new RegExp(`\\b(?:(a|${UNDER_TEN})[- ])?(half|(?:third|quarter|fourth|fifth|sixth|seventh|eighth|tenth)s?)\\b`, "gi");
const ODDS = new RegExp(`\\b(${UNDER_TEN}|ten) (?:in|out of) (?:every )?(${BELOW_100}|a hundred|one hundred)\\b(?![- ](?:groups?|arms?))`, "gi");
const COMPARED = "(?=\\s+(?:as|more|less|higher|lower|greater|larger|longer|shorter|likelier|the|that|those)\\b)";
const MULTIPLE = new RegExp(`\\b(?:(twice)${COMPARED}|(${UNDER_TEN}|ten)[- ]times${COMPARED}|(half) as\\b|(double[sd]?|doubling)(?=\\s+(?:the|that|in|among|for|from|with)\\b)|(triple[sd]?|tripling)(?=\\s+(?:the|that|in|among|for|from|with)\\b)|(halved|halving)|(${UNDER_TEN}|ten)-?fold)\\b`, "gi");

export function wordProblems(text: string, claims: WordClaims): WordProblem[] {
  const out: WordProblem[] = [];
  const used: [number, number][] = [];
  const free = (from: number, to: number): boolean => !used.some(([a, b]) => from < b && to > a);
  const take = (m: RegExpMatchArray, ok: boolean, message: string): void => {
    const from = m.index ?? 0;
    used.push([from, from + m[0].length]);
    if (!ok) out.push({ token: m[0], index: from, message });
  };
  const before = (m: RegExpMatchArray): string => text.slice(0, m.index);
  const after = (m: RegExpMatchArray): string => text.slice((m.index ?? 0) + m[0].length);

  for (const m of text.matchAll(MULTIPLE)) {
    if (/\bfold\b/i.test(m[0]) && claims.known(m[0])) continue;
    const times = m[1] || m[4] ? 2 : m[5] ? 3 : m[3] || m[6] ? 0.5 : wordValue(m[2] ?? m[7] ?? "");
    // "measured three times the same day" is a schedule, "three times the risk" is a result.
    if (m[2] && /^\s+the (?:same|day|week)/i.test(after(m))) continue;
    if (times === 1) continue;
    const list = claims.ratios.flatMap((r) => (r > 0 ? [r, 1 / r] : []));
    take(m, near(list, times, before(m), times * 0.05, times * 0.15), `"${m[0]}" does not match any ratio the analysis produced.`);
  }
  for (const m of text.matchAll(ODDS)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const [part, whole] = [wordValue(m[1]), wordValue(m[2])];
    // "one in five" is a share; "three in two centres" is not.
    if (whole <= part) continue;
    take(m, near(claims.percents, (100 * part) / whole, before(m), 1.5, 4), `"${m[0]}" does not match any percentage the analysis produced.`);
  }
  for (const m of text.matchAll(FRACTION)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const word = m[2].toLowerCase();
    const count = m[1]?.toLowerCase();
    const next = after(m);
    const half = word === "half";
    if (half ? !isShareOfHalf(before(m), next) : !isShare(count, word, next)) continue;
    const many = count && count !== "a" ? wordValue(count) : 1;
    const target = (100 * many) / (PARTS[word] ?? PARTS[word.replace(/s$/, "")]);
    take(m, near(claims.percents, target, before(m), 2.5, 6), `"${m[0]}" does not match any percentage the analysis produced.`);
  }
  for (const m of text.matchAll(NUMBER_WORDS)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const value = wordValue(m[0]);
    if (claims.has(value, countsPeople(after(m))) || !statesResult(value, before(m), after(m))) continue;
    const phrase = /^[- ]\p{L}+/u.exec(after(m))?.[0];
    if (phrase && claims.known(`${m[0]}${phrase}`)) continue;
    take(m, false, `"${m[0]}" is not a number the analysis produced.`);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** "half of the patients", "nearly half had": not "the first half", "half-life" or "half an hour". */
function isShareOfHalf(before: string, next: string): boolean {
  if (/\b(first|second|other|latter|upper|lower|last|later|earlier|by|and|each|per)\s+(?:a\s+)?$/i.test(before)) return false;
  return !/^(?:-|\s+an?\b|\s+(?:hours?|days?|years?|months?|units?|points?|dose)\b)/i.test(next);
}
/** "a third of", "two thirds had": not "a third group" or "one fifth measurement". */
function isShare(count: string | undefined, word: string, next: string): boolean {
  if (count === undefined) return false;
  if (word.endsWith("s")) return true;
  if (/^\s+(?:of|had|were|was|died|developed|showed|reported|the)\b/i.test(next)) return true;
  return count === "one" || word === "quarter" ? !/^(?:-|\s+\p{L})/u.test(next) : false;
}

/** Whether a number in words counts something found, rather than a part of the design. */
function statesResult(value: number, before: string, after: string): boolean {
  if (/\b(?:each|every|per|for a|tables?|figures?|no|this|that|the other|chapter|section|step|day|week|month|phase|stage|grade|type|class|group|level)[ -]$/i.test(before)) return false;
  // "six-month follow-up" is part of the design; "a ten-point fall" is a result.
  if (/^-\p{L}/u.test(after)) return value > 1 && /^-\p{L}+\s+(?:difference|increase|decrease|reduction|rise|fall|improvement|drop|gain|change)/iu.test(after);
  const words = (/^[^.,;:()]*/.exec(after)?.[0] ?? "").trim().split(/\s+/).slice(0, 6);
  for (const word of words) {
    if (DESIGN.test(word)) return false;
    if (PEOPLE.test(word) || (value === 1 && PERSON.test(word))) return true;
    if (MEASURE.test(word)) return true;
    if (/^per$/i.test(word)) return true;
    if (!FILLER.test(word) && value <= 2) return false;
  }
  return value > 2;
}
