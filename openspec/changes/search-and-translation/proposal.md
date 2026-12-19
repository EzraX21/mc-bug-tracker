# Weighted search index and issue translation

Change: `search-and-translation`

## Why
The official JQL `text ~` search matches comments and has no field weighting, so results are often only weakly related to the query. Also, only the interface was localized: issue summaries, descriptions, and comments stayed in their original language.

## What changes
- Add a D1 FTS5 search index (`issues_fts`) with weighted BM25: key 10, summary 6, description 2, comments 1.
- Add `GET /api/search` with status/resolution filters, sorting, pagination, and exact `MC-n` key lookup.
- Add `scripts/sync.mjs` and a GitHub Actions workflow to backfill and incrementally sync the index; comments are indexed for issues that have not been processed yet.
- Fall back to the official JQL search when the index is unavailable or has no match for an exact key.
- Add `POST /api/translate` using Workers AI with a KV cache.
- Translate issue summaries in the list and summary/description/comments in the detail view, with an original/translation toggle.
- Protect `MC-xxxxx`, versions, code, URLs, selectors, tags, and commands from translation.

## Impact
- Affected specs: new capability `search-and-translation`.
- Affected code: `functions/api/search.js`, `functions/api/translate.js`, `db/schema.sql`, `scripts/sync.mjs`, `.github/workflows/sync.yml`, `wrangler.toml`, `public/js/api.js`, `public/js/app.js`, `public/js/i18n.js`, `public/styles.css`, `README.md`.
- Risk and rollback: the search index is a partial mirror of the official tracker; exact keys outside the index fall back to the official API. If Workers AI is unavailable, the translate button reports an error and the original text stays visible. Rollback is a git revert; D1 and KV data are independent of the deployment.

## Open questions
- None blocking. Elasticsearch was not available locally, so the implementation uses D1 FTS5 as agreed.
