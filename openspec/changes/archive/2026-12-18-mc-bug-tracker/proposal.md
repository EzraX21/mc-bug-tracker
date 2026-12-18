# Minecraft Java bug tracker with live stats

Change: `mc-bug-tracker`

## Why
Mojang's public Mojira tracker is the authoritative source for Minecraft: Java Edition bug reports, but it has no view that separates real bugs from duplicate/invalid noise and no multilingual statistics view. This project gives players and maintainers a fast, unofficial, live view of the Java Edition tracker with a statistics page that answers three questions: how many issue IDs exist, how many are real bugs, and how many have been fixed.

## What changes
- Add a static single-page app that lists, searches, filters, sorts, and opens Minecraft: Java Edition (`project = MC`) issues.
- Fetch issue lists, details, comments, and links live from Mojang's official API at `bugs.mojang.com`; no local cache of issue data.
- Add a statistics view with total issue IDs, real bugs, fixed count, fix rate, excluded noise, and breakdown charts.
- Use `mojira.dev` only for aggregate `total_count` values, because the official API does not expose totals; issue content still comes from the official API.
- Support Simplified Chinese, English, Japanese, German, and French interfaces, auto-detected from the browser language with a manual override.
- Add a Cloudflare Pages Function (`/api/stats`) that aggregates counts on the Workers runtime, with a browser-side fallback for local development.
- Ship the project to GitHub and deploy it through Cloudflare Pages connected to the repository.

## Impact
- Affected specs: new capability `mc-bug-tracker` (issue browsing, statistics, localization).
- Affected code: new static site under `public/`, a Pages Function under `functions/api/`, local tooling, and deployment documentation.
- Risk and rollback: the app depends on two public endpoints. If the official API changes shape or the mirror is unavailable, the UI shows an explicit error and keeps the last successful data only in memory. No persistent data exists, so rollback is a git revert and redeploy.

## Open questions
- None blocking. Settled with the user: standalone local page; Java Edition only for now; Chinese/English/Japanese/German/French UI; real bugs = `Fixed` + `Unresolved` after excluding duplicate/invalid/incomplete/works-as-intended/won't-fix/awaiting-response/cannot-reproduce; aggregate counts from `mojira.dev`; no local data cache.
