# Design — search-and-translation

## Approach
The user cannot run Elasticsearch locally, so search uses Cloudflare D1 with SQLite FTS5. The `trigram` tokenizer handles English and CJK substrings without extra plugins. `bm25(issues_fts, 10.0, 6.0, 2.0, 1.0)` gives key the highest weight, then summary, description, and comments. A `GET /api/search` Pages Function serves queries; the frontend falls back to the official JQL search when the index is empty or unavailable, and to the official tracker for exact `MC-n` keys that are not yet indexed.

Translation uses Workers AI (`@cf/meta/m2m100-1.2b`) behind `POST /api/translate`, with translations cached in Workers KV for 30 days. Text is split into plain and protected segments: code, `MC-xxxxx`, versions, URLs, selectors, tags, and commands stay verbatim; only plain prose goes to the model. The list translates summaries; the detail page translates summary, description HTML text nodes (skipping `code`/`pre`), and comments, capped at 100 text nodes per issue.

## Data and interfaces
- `db/schema.sql` — `issues` table, `issues_fts` FTS5 table, insert/update/delete triggers, `sync_state`.
- `functions/api/search.js` — `GET /api/search?q&status&resolution&sort&page&limit`. Returns `{ok,total,page,limit,hasMore,mode,indexed,issues}`; exact key lookups return `mode:"exact"`, with `exactMiss:true` when not indexed.
- `functions/api/translate.js` — `POST /api/translate {texts,source,target}`; validates up to 40 texts of 6000 chars, translates up to 3 texts concurrently, caches by SHA-256 of the trimmed segment.
- `scripts/sync.mjs` — `--mode backfill|incremental|comments`; partitions by created month, recursively splits windows that exceed 9 pages, upserts 10 rows per D1 statement (100 bound variables), indexes comments for issues without `comments_indexed_at`.
- `.github/workflows/sync.yml` — every 30 minutes runs incremental plus a comments pass; manual inputs for backfill range.
- `public/js/api.js` — `searchIndexed`, `translateTexts`.
- `public/js/app.js` — search mode state, relevance sort, per-row translate button, detail translation with original/translation toggle.
- `wrangler.toml` — `DB` D1 binding, `TRANSLATIONS` KV binding, `AI` binding.

## Verification
- D1: create schema, seed sample rows, verify weighted BM25 ordering, CJK trigram match, exact key lookup.
- Local Pages dev: search with FTS, LIKE fallback, exact-key fallback, filters, pagination; translation with protected tokens and KV cache hits.
- Live: `/api/search` returns FTS results; `/api/translate` translates while preserving `MC-12345`, `1.21.4`, and backticked code; Playwright list and detail translation with toggle; no console errors.
- Axe color-contrast: zero violations on the new search/translation UI; mobile has no horizontal overflow.
- GitHub Actions sync workflow succeeds for incremental and comments modes.
