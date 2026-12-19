# Current state

- Focus: weighted full-text search (D1 FTS5) and Workers AI issue translation are live on the Cloudflare Pages deployment.
- Live site: https://mc-bug-tracker.pages.dev
- Repository: https://github.com/EzraX21/mc-bug-tracker
- Cloudflare resources (account d9afcc9f2fda89e1279dcbad142d765b):
  - Pages project `mc-bug-tracker`, production branch `main`, connected to GitHub.
  - D1 database `mcbug_search` (id 4720fab9-91b9-4cba-a2d1-9edea36b4a81), binding `DB`.
  - KV namespace `mcbug-translations` (id 71c6694bd4c04c9085d2e4253ae1d574), binding `TRANSLATIONS`.
  - Workers AI binding `AI`.
- Endpoints: `/api/stats`, `/api/search`, `/api/translate`.
- Search index: 29,159 issues (2024-01-01 onward) with 2,200+ comment bodies indexed; older history still needs backfill in date-range chunks because of D1 daily write limits.
- Sync: `.github/workflows/sync.yml` runs incremental + comments every 30 minutes; GitHub secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID` are set.
- Local development: `python3 serve.py` for the static app; `wrangler pages dev public` for the Functions, D1, KV, and AI bindings.
- Blockers: none.
- Open changes: none (search-and-translation archived under `openspec/changes/archive/2026-12-19-search-and-translation`).
