"use client";

import { ErrorDisplay } from "@/components/ui/error-display";

export default function ResultsError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <ErrorDisplay
      title="Results chapter unavailable"
      message="We couldn't load this page. Your spreadsheet was not sent anywhere. Please try again."
      error={error}
      onRetry={reset}
    />
  );
}
