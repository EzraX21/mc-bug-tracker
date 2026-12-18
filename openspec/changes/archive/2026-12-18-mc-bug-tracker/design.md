# Design — mc-bug-tracker

## Approach
Build a dependency-free static single-page app and deploy it on Cloudflare Pages. Issue data is fetched directly in the browser from Mojang's official API. Aggregate counts are fetched by a Pages Function (Workers runtime) because the official API does not expose totals. The browser calls `/api/stats` on Pages; when that endpoint is unavailable (local `python3` server or `file://`), it falls back to the same aggregation against `mojira.dev`.

Alternatives rejected:
- Vite/React: no build step is needed and a plain static app deploys more reliably on Pages.
- A standalone Worker plus a custom domain: adds deployment and DNS decisions without changing the product.
- Full-history scan of the official API: measured at 2,500+ requests and many minutes per refresh; rejected in favor of mirror counts, as agreed with the user.
- Local database/cache: explicitly rejected by the user; every view fetches live data.

## Data and interfaces
- `public/index.html` — shell, loads CSS/JS and DOMPurify.
- `public/styles.css` — official-inspired light UI, responsive layout, badges, charts, skeletons.
- `public/js/i18n.js` — five locale dictionaries, browser-language detection, manual override, status/resolution labels.
- `public/js/api.js` — official API client, JQL builder, mirror count client, client-side stats fallback.
- `public/js/adf.js` — Atlassian Document Format renderer and HTML sanitizer wrapper.
- `public/js/app.js` — hash router, issue list/detail views, stats view, event wiring.
- `public/assets/` — official project icon/logo downloaded for local use; `public/vendor/purify.min.js`.
- `functions/api/stats.js` — `GET /api/stats`; fetches total + resolution/status/confirmation counts from `mojira.dev` in parallel, returns raw counts and errors; `Cache-Control: no-store`.
- `serve.py` — local static server on port 8000.
- `wrangler.toml` — Pages output directory and compatibility date.
- `README.md` — local run, data sources, calculation rules, deployment.

Official search request: `POST https://bugs.mojang.com/api/jql-search-post` with `{advanced: true, search: JQL, project: "MC", isForge: false, filter: "all", page, maxResults, sortField, sortAsc, nextPageToken?}`. The list uses token pagination (page numbers only work for the first few pages). Comments: `POST https://bugs.mojang.com/api/issue-comment-get` with `{issueKey}`.

Stats response shape: `{ok, fetchedAt, total, resolutions, statuses, confirmations, latestKey, errors}`. The frontend derives: real = Fixed + Unresolved; fixed = Fixed; noise = total - real; fixRate = fixed / real.

## Verification
- `node --check` on all JavaScript files.
- `python3 serve.py`, then Playwright: load issue list, search/filter/sort, open an issue, open stats, switch all five languages, check mobile viewport, assert no console errors.
- Run `npx wrangler pages dev public` and assert `GET /api/stats` returns JSON with `total > 0` and resolution counts summing to total.
- After deployment: curl the Pages URL and `/api/stats`; confirm GitHub repo and Pages project are connected.
