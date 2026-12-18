# MC Bug Tracker — project context

## Why
Minecraft: Java Edition has a very large public bug tracker, but its raw issue list mixes real bugs with duplicates, invalid reports, and other noise. Players and maintainers need a fast, multilingual way to browse the live tracker and see how many real bugs exist and how many are fixed.

## What
A static single-page app that lists, searches, filters, sorts, and opens Minecraft: Java Edition (`MC`) issues from Mojang's official API. It also has a statistics dashboard with total issue IDs, real bugs, fixed bugs, fix rate, and breakdowns. Aggregate counts come from `mojira.dev` because the official API does not expose totals.

## Constraints
- Java Edition (`project = MC`) only for now.
- No local cache or database of issue data; every view fetches live.
- The official API returns at most 100 issues per request and exposes page numbers 0–8; beyond that it may return a `nextPageToken`.
- Aggregate counts depend on `mojira.dev`, a community mirror synced with the official tracker.
- No build step or runtime dependencies; static files are deployed to Cloudflare Pages and `/api/stats` runs as a Pages Function on Workers.

## Conventions
- Plain JavaScript/CSS/HTML with classic scripts and a small hash router.
- Sanitize untrusted issue HTML with DOMPurify before rendering.
- Use `node --check` for syntax, `python3 serve.py` for local development, and Playwright for browser checks.
- UI languages: Simplified Chinese, English, Japanese, German, French. Issue text stays in its original language.
- Statistics definition: real bugs = `Fixed` + `Unresolved`; excluded noise = `Duplicate`, `Invalid`, `Incomplete`, `Works As Intended`, `Won't Fix`, `Awaiting Response`, `Cannot Reproduce`.
