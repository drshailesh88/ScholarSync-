/** Prints the agreement table. Usage: node_modules/.bin/tsx eval/results-chapter/r-roundtrip/report.ts [case name] */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cases } from "./cases";
import { roundTrip } from "./roundtrip";

const only = process.argv[2];
let compared = 0;
let failed = 0;
for (const c of cases().filter((x) => !only || x.name === only)) {
  const r = roundTrip(c, join(process.env.ROUNDTRIP_DIR ?? tmpdir(), "r-roundtrip", c.name.replace(/\W+/g, "_")));
  compared += r.compared;
  failed += r.problems.length;
  console.log(`${r.name.padEnd(26)} ${String(r.compared).padStart(5)} compared  ${String(r.problems.length).padStart(4)} problems  worst ${r.worst.difference.toExponential(1)} ${r.worst.id}`);
  for (const p of r.problems.slice(0, only ? 200 : 6)) console.log(`   ${p}`);
  for (const p of r.refused) console.log(`   refused ${p}`);
}
console.log(`${compared} statistics compared, ${failed} problems`);
process.exitCode = failed ? 1 : 0;
