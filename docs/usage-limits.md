# Usage limits: numbers the owner must choose

The repo gives several sets of limits and they disagree. The app counts no usage and
enforces no monthly limit, so today these numbers are only text.

| Limit (per month) | Free | Basic | Pro | Where it is written |
|---|---|---|---|---|
| AI tokens | 10,000 | 100,000 | 500,000 | `database/schema.sql:1165-1167` |
| | 10,000 | 10,000 | 10,000 | `src/lib/db/schema/core.ts:69`, shown in Settings |
| Paper searches | 50 | unlimited | unlimited | `database/schema.sql:1165-1167` |
| | unlimited | unlimited | unlimited | `src/app/(app)/settings/page.tsx:261` |
| Plagiarism checks | 1 | 10 | 50 | `database/schema.sql:1165-1167` |
| | 3 | 10 | 50 | `src/app/(app)/settings/page.tsx:262`, `docs/USER_JOURNEY_DOCUMENTATION.md:1891` |
| | none | no limit | no limit | `src/lib/integrity/index.ts` (what the app does) |
| Deep research | 0 | 5 | 25 | `database/schema.sql:1165-1167` only |
| Exports | 0 | 10 | unlimited | `database/schema.sql:1165-1167` only |
| Upload size | 10 MB | 50 MB | 100 MB | `database/schema.sql:1165-1167` |
| | 5 MB | 5 MB | 5 MB | `src/app/api/integrity-check/batch/route.ts:11` (batch check only) |
