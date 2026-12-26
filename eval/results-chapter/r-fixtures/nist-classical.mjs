// NIST StRD certified values for univariate summaries and one-way ANOVA.
// Usage: node eval/results-chapter/r-fixtures/nist-classical.mjs [dir-with-downloaded-.dat-files]
// Values are stored as a short list of distinct numbers plus one code per
// observation (base 36), in file order, to keep the JSON small.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = "https://www.itl.nist.gov/div898/strd/";
const out = "src/lib/results-chapter/stats/__tests__/fixtures/nist-classical.json";
const uni = ["PiDigits", "Lottery", "Lew", "Mavro", "Michelso", "NumAcc1", "NumAcc2", "NumAcc3", "NumAcc4"];
const anova = ["SiRstv", "SmLs01", "SmLs02", "SmLs03", "AtmWtAg", "SmLs04", "SmLs05", "SmLs06", "SmLs07", "SmLs08", "SmLs09"];
const dir = process.argv[2];
const load = async (path, name) =>
  dir ? readFileSync(join(dir, `${name}.dat`), "utf8") : (await fetch(`${root}${path}${name}.dat`)).text();
const pack = (x) => {
  const distinct = [...new Set(x)];
  return distinct.length <= 36 ? { distinct, codes: x.map((v) => distinct.indexOf(v).toString(36)).join("") } : { values: x };
};
const dataLines = (text) => {
  const from = Number(text.match(/Data\s*:?\s*\(?\s*lines\s+(\d+)\s+to/)[1]);
  return text.split(/\r?\n/).slice(from - 1).map((l) => l.trim()).filter(Boolean);
};

const univariate = [];
for (const name of uni) {
  const text = await load("univ/data/", name);
  const num = (re) => Number(text.match(re)[1]);
  const n = num(/Number of Observations:\s+(\d+)/);
  const y = dataLines(text).map(Number);
  if (y.length !== n || y.some(Number.isNaN)) throw new Error(`${name}: read ${y.length} of ${n}`);
  univariate.push({ name, n, mean: num(/ybar:\s+(\S+)/), sd: num(/n-1\)\s+s:\s+(\S+)/), data: pack(y) });
}
const oneWay = [];
for (const name of anova) {
  const text = await load("anova/", name);
  const b = text.match(/^Between.*?(\d+)\s+(\d\.\d+E[+-]\d+)\s+(\d\.\d+E[+-]\d+)\s+(\d\.\d+E[+-]\d+)/m);
  const w = text.match(/^Within.*?(\d+)\s+(\d\.\d+E[+-]\d+)\s+(\d\.\d+E[+-]\d+)/m);
  const groups = new Map();
  for (const l of dataLines(text)) {
    const [g, v] = l.split(/\s+/).map(Number);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(v);
  }
  const [dfB, ssB, , F] = b.slice(1).map(Number);
  const [dfW, ssW] = w.slice(1).map(Number);
  const N = [...groups.values()].reduce((s, v) => s + v.length, 0);
  if (dfB !== groups.size - 1 || dfW !== N - groups.size) throw new Error(`${name}: sizes do not match`);
  oneWay.push({
    name, dfB, dfW, ssB, ssW, F,
    r2: Number(text.match(/Certified R-Squared\s+(\S+)/)[1]),
    residualSD: Number(text.match(/Standard Deviation\s+(\S+)/)[1]),
    groups: [...groups.values()].map(pack),
  });
}
writeFileSync(out, JSON.stringify({ univariate, anova: oneWay }));
console.log(univariate.length, "univariate,", oneWay.length, "ANOVA");
