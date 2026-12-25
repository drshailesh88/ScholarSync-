/** Publication tables for each kind of analysis. */
import type { ResultTable } from "../types";
import type { Finished, SpecOf } from "../run/context";
import { compareTables, describeTables } from "./groupTables";
import { agreementTables, correlationTables, pairedTables } from "./measureTables";
import { regressionTables, rocTables } from "./modelTables";
import { diagnosticTables, survivalTables } from "./survivalTables";

export function buildTables(f: Finished): ResultTable[] {
  switch (f.spec.type) {
    case "describe": return describeTables(f as Finished<SpecOf<"describe">>);
    case "compare_groups": return compareTables(f as Finished<SpecOf<"compare_groups">>);
    case "paired": return pairedTables(f as Finished<SpecOf<"paired">>);
    case "correlation": return correlationTables(f as Finished<SpecOf<"correlation">>);
    case "regression": return regressionTables(f as Finished<SpecOf<"regression">>);
    case "survival": return survivalTables(f as Finished<SpecOf<"survival">>);
    case "roc": return rocTables(f as Finished<SpecOf<"roc">>);
    case "diagnostic": return diagnosticTables(f as Finished<SpecOf<"diagnostic">>);
    case "agreement": return agreementTables(f as Finished<SpecOf<"agreement">>);
  }
}
