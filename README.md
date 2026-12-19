# MC Bug Tracker

An unofficial, multilingual, live viewer for Mojang's Minecraft: Java Edition bug tracker.

**Live site:** https://mc-bug-tracker.pages.dev  
**Repository:** https://github.com/EzraX21/mc-bug-tracker

> Not affiliated with Mojang or Microsoft. Minecraft is a trademark of Mojang Synergies AB.

## What it does

- Lists and searches Minecraft: Java Edition (`MC`) issues from Mojang's official public API.
- Searches with a full-text index (Cloudflare D1 + FTS5) that weights summary above description and comments, and matches exact `MC-12345` keys. Exact keys that are not in the partial index fall back to the official tracker.
- Filters by status and resolution, sorts by relevance/creation/update/priority, and paginates with the API's continuation tokens.
- Opens an issue with its description, metadata, linked issues, attachments, and comments.
- Translates issue summaries, descriptions, and comments with Workers AI, with an original/translation toggle and KV-backed translation caching.
- Shows a statistics dashboard:
  - total issue IDs,
  - real bugs after removing duplicate/noise reports,
  - fixed bugs and fix rate,
  - resolution, status, and confirmation breakdowns.
- Supports Simplified Chinese, English, Japanese, German, and French. The interface language is detected from the browser and can be changed in the header.
- Fetches everything live. No issue data is written to a local cache or database.

Java Edition only for now. The code is structured so other Mojira projects can be added later.

## Search

Text searches use a D1 FTS5 index (`issues_fts`) with the `trigram` tokenizer, which works for English and CJK substrings. The query weights are:

| Field | Weight |
| --- | ---: |
| key | 10 |
| summary | 6 |
| description | 2 |
| comments | 1 |

- Exact `MC-12345` input uses a direct key lookup.
- Short queries (under 3 characters) fall back to `LIKE`.
- Queries with no index match or an unavailable index fall back to the official JQL search.
- The index is synced from the official API by `scripts/sync.mjs`, run by the `Sync search index` GitHub Actions workflow (every 30 minutes for incremental updates, plus a comments pass).
- The official API only exposes pages 0–8 per query, so the sync partitions history by created-date windows and recursively splits any window that returns more than 900 issues.
- Because D1's free tier limits daily row writes, the initial backfill is done in date-range chunks. The workflow supports manual `backfill` runs with `since` / `until` inputs.

## Translation

- `POST /api/translate` uses Workers AI (`@cf/meta/m2m100-1.2b`) and a KV namespace for cached translations (30-day TTL).
- Protected fragments are never sent to the model: `MC-xxxxx` keys, version strings (`1.21.4`, `24w14a`, `26.3-snapshot-7`), code blocks/inline code, URLs, selectors, tags, and commands. Only plain prose is translated, then the protected fragments are re-inserted verbatim.
- The list has a per-issue translate button. The detail page can translate the summary, description (HTML text nodes only; `<code>` and `<pre>` are skipped), and comments, with a toggle back to the original.
- Machine translation is labeled as such and is for reference only.

## Data sources

| Data | Source |
| --- | --- |
| Issue list, issue detail, comments, links | Official Mojang API at `bugs.mojang.com` |
| Aggregate totals and breakdown counts | Community mirror `mojira.dev` (synced with the official tracker) |
| Full-text search index | Cloudflare D1 FTS5, synced from the official API by GitHub Actions |
| Machine translation | Cloudflare Workers AI, cached in Workers KV |

The official API does not expose a total count. Counting all 252k+ MC issues through the official API would require thousands of requests and tens of minutes per refresh, so aggregate counts come from `mojira.dev`'s `total_count`. The user-facing issue content still comes from Mojang's official API.

## How "real bugs" are calculated

- **Total issue IDs** = every issue in the `MC` project, including resolved and unresolved.
- **Real bugs** = issues whose resolution is `Fixed` or `Unresolved`.
- **Excluded as noise** = `Duplicate`, `Invalid`, `Incomplete`, `Works As Intended`, `Won't Fix`, `Awaiting Response`, and `Cannot Reproduce`.
- **Fixed** = issues whose resolution is `Fixed`.
- **Fix rate** = `Fixed ÷ Real bugs`.

All MC issues are currently of type `Bug`, so no separate issue-type filter is needed. The definition is also shown on the statistics page.

## Local development

No build step and no dependencies are required.

```bash
python3 serve.py
# open http://127.0.0.1:8000
```

`serve.py` serves `public/` and disables browser caching. On a plain local server the `/api/stats` endpoint does not exist, so the frontend falls back to the same aggregation against `mojira.dev` from the browser. On Cloudflare Pages, `/api/stats` is handled by a Pages Function. Search falls back to the official JQL search when `/api/search` is unavailable; translation requires the Pages Functions runtime (`wrangler pages dev`).

You can also use any static server:

```bash
python3 -m http.server 8000 --directory public
```

## Deployment

Production is deployed from `main` through Cloudflare Pages, connected to the GitHub repository. Every push to `main` triggers a new production deployment. The aggregate stats endpoint is the Pages Function in `functions/api/stats.js`, which runs on Cloudflare Workers.

The project is designed for Cloudflare Pages with a GitHub connection.

1. Push this repository to GitHub.
2. In the Cloudflare dashboard, open **Workers & Pages → Create → Pages → Connect to Git**.
3. Select the repository.
4. Set:
   - **Build command:** leave empty
   - **Build output directory:** `public`
5. Deploy.

Cloudflare Pages automatically detects `functions/` and deploys the Pages Functions on the Workers runtime. `wrangler.toml` declares the D1 database (`DB`), the KV namespace (`TRANSLATIONS`), and the Workers AI binding (`AI`). The GitHub repository needs these Actions secrets for the sync workflow: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `D1_DATABASE_ID`.

A manual deploy is possible with Wrangler:

```bash
npx wrangler pages deploy public --project-name mc-bug-tracker
```

## Project structure

```text
public/
  index.html          App shell
  styles.css          Responsive, official-inspired UI
  js/
    i18n.js           Five locale dictionaries + browser language detection
    api.js            Official API client, JQL builder, mirror counts, stats math
    adf.js            Atlassian Document Format renderer + HTML sanitization
    app.js            Hash router, issue list/detail views, statistics view
  assets/             Local copies of the project icon and Java Edition logo
  vendor/purify.min.js
functions/
  api/stats.js        GET /api/stats (Pages Function / Workers runtime)
  api/search.js       GET /api/search (D1 FTS5 search)
  api/translate.js    POST /api/translate (Workers AI + KV cache)
db/
  schema.sql          D1 tables, FTS5 index, triggers
scripts/
  sync.mjs            Official API → D1 sync (backfill / incremental / comments)
.github/workflows/
  check.yml           Syntax checks
  sync.yml            Scheduled search-index sync
serve.py              Local static server
wrangler.toml         Cloudflare Pages configuration and bindings
```

## Notes and limitations

- The official API returns at most 100 issues per request. The app uses the returned `nextPageToken` for pagination.
- The official API's JQL does not support `ORDER BY`; sorting is passed separately through `sortField`/`sortAsc`.
- Issue text is shown in its original language. A small report-language badge is estimated from the summary.
- HTML from issue descriptions and comments is sanitized with DOMPurify before rendering.
- If the mirror is unavailable, the statistics page shows an error and a retry button. The issue list keeps working because it uses the official API directly.
- The statistics page is a snapshot of the whole `MC` project, not of the current search filter.

## License

MIT — see [LICENSE](LICENSE).
