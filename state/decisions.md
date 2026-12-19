# Decisions

- Search backend is Cloudflare D1 + SQLite FTS5 (not Elasticsearch): Elasticsearch cannot run locally, and D1 stays inside the existing Cloudflare account.
- FTS5 uses the `trigram` tokenizer so Chinese/Japanese substrings match without extra plugins.
- BM25 field weights: key 10, summary 6, description 2, comments 1.
- Exact `MC-n` input uses a direct key lookup and falls back to the official API when the issue is not in the partial index.
- Search falls back to the official JQL search whenever the index is empty, unavailable, or has no match.
- The official API only exposes pages 0-8, so the sync partitions history by created month and recursively splits any window returning more than 900 issues.
- D1 caps bound parameters at 100 per statement, so upserts use 10 rows per statement.
- Comment indexing is limited to the most recent unprocessed issues; the official API has no batch comment endpoint, so full-history comment indexing would need one request per issue.
- Translation provider is Workers AI (`@cf/meta/m2m100-1.2b`) with a 30-day KV cache.
- Translation protects `MC-xxxxx`, versions, code blocks and inline code, URLs, selectors, tags, and commands by splitting text into plain and protected segments; only plain prose reaches the model.
- Translation is on demand (per-issue button), capped at 100 text nodes per issue, and always offers an original/translation toggle.
- Java Edition only (`project = MC`). No local cache of issue data; only the UI language preference is stored in `localStorage`.
- UI languages: Simplified Chinese, English, Japanese, German, French.
- Deployment: GitHub `main` connected to Cloudflare Pages; `/api/*` run as Pages Functions on the Workers runtime.
- Header colors: the `.site-header` / `.site-footer` classes must be present in the HTML, otherwise the dark header styles never apply. All header text meets WCAG AA.
