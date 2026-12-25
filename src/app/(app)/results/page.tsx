import type { Metadata } from "next";
import { ResultsScreen } from "./results-screen";

export const metadata: Metadata = { title: "Results chapter" };

export default async function ResultsPage({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const projectId = Number((await searchParams).projectId);
  return <ResultsScreen projectId={Number.isInteger(projectId) && projectId > 0 ? projectId : null} />;
}
