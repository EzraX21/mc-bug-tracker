# Current state

- Focus: Minecraft: Java Edition bug tracker is built, pushed, and live.
- Live site: https://mc-bug-tracker.pages.dev
- Repository: https://github.com/EzraX21/mc-bug-tracker
- Cloudflare Pages project: `mc-bug-tracker`, production branch `main`, connected to GitHub.
- Aggregate stats endpoint: `/api/stats` (Pages Function in `functions/api/stats.js`; local equivalent in `serve.py`).
- Local development: `python3 serve.py` then open http://127.0.0.1:8000.
- Verified: five UI languages, issue search/filter/sort/pagination, issue detail/comments, stats page, desktop and mobile layouts, Pages Function, GitHub-triggered deployment.
- Blockers: none.
- Open changes: none (change archived at `openspec/changes/archive/2026-12-18-mc-bug-tracker`).
- Next: optional Bedrock (MCPE) support, more Mojira projects, a custom domain, or automated API regression tests.
