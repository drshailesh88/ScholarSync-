// Downloads the NIST StRD linear-regression sets and writes nist-lls.json.
// Usage: node eval/results-chapter/r-fixtures/nist.mjs [dir-with-already-downloaded-.dat-files]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const base = "https://www.itl.nist.gov/div898/strd/lls/data/LINKS/DATA/";
const sets = ["Norris", "Pontius", "NoInt1", "NoInt2", "Filip", "Longley", "Wampler1", "Wampler2", "Wampler3", "Wampler4", "Wampler5"];
const degree = { Norris: 1, Pontius: 2, NoInt1: 1, NoInt2: 1, Filip: 10, Wampler1: 5, Wampler2: 5, Wampler3: 5, Wampler4: 5, Wampler5: 5 };
const local = process.argv[2];
const out = {};
for (const name of sets) {
  const text = local ? readFileSync(join(local, `${name}.dat`), "utf8") : await (await fetch(`${base}${name}.dat`)).text();
  const lines = text.split(/\r?\n/);
  const span = (label) => {
    const m = text.match(new RegExp(`${label}\\s*\\(lines\\s+(\\d+)\\s+to\\s+(\\d+)\\)`));
    return lines.slice(Number(m[1]) - 1, Number(m[2]));
  };
  const certified = span("Certified Values");
  const coefficients = [];
  for (const l of certified) {
    const m = l.match(/^\s*B\d+\s+(\S+)\s+(\S+)\s*$/);
    if (m) coefficients.push({ estimate: Number(m[1]), se: Number(m[2]) });
  }
  const after = (re) => {
    const i = certified.findIndex((l) => re.test(l));
    return Number(certified.slice(i).join(" ").match(/-?\d+\.?\d*(E[+-]?\d+)?/)[0]);
  };
  const numbers = (l) => l.trim().split(/\s+/).map(Number);
  const residual = certified.filter((l) => /^\s*Residual\s+\d/.test(l)).map(numbers_ => numbers_.trim().split(/\s+/).slice(1).map(Number))[0];
  const regression = certified.filter((l) => /^\s*Regression\s+\d/.test(l)).map((l) => l.trim().split(/\s+/).slice(1).map((v) => (v === "Infinity" ? null : Number(v))))[0];
  const data = span("Data ").filter((l) => /\d/.test(l) && !/[a-df-z]{2,}/i.test(l)).map(numbers);
  out[name] = {
    intercept: !name.startsWith("NoInt"),
    degree: degree[name] ?? null,
    coefficients,
    residualSd: after(/Standard Deviation\s+\S*\d/),
    r2: after(/R-Squared/),
    f: regression[3],
    rss: residual[1],
    y: data.map((r) => r[0]),
    x: data.map((r) => r.slice(1)),
  };
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "nist-lls.json"), JSON.stringify(out));
for (const [k, v] of Object.entries(out)) console.log(k, v.y.length, v.x[0].length, v.coefficients.length, v.residualSd, v.r2, v.f, v.rss);
