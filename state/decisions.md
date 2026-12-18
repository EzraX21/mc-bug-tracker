# Decisions

- Scope is Java Edition only (`project = MC`) for now; Bedrock and other Mojira projects are future work.
- Issue lists, issue details, comments, and links come from Mojang's official API at `bugs.mojang.com`. Aggregate counts come from `mojira.dev` because the official API does not return totals.
- Real bugs = resolution `Fixed` or `Unresolved`. Noise = `Duplicate`, `Invalid`, `Incomplete`, `Works As Intended`, `Won't Fix`, `Awaiting Response`, `Cannot Reproduce`.
- No local cache of issue data; all views fetch live. Only the UI language preference is stored in `localStorage`.
- UI languages: Simplified Chinese, English, Japanese, German, French. Browser auto-detection with a manual header selector.
- Deployment: GitHub repository connected to Cloudflare Pages; every push to `main` triggers a production deployment. `/api/stats` runs as a Pages Function on the Workers runtime.
- Pagination uses the official `page` parameter for pages 0–8; beyond that it uses `nextPageToken` if the API returns one, otherwise it stops with an explicit page-limit notice.
