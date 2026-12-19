#!/usr/bin/env node
/**
 * Sync Minecraft: Java Edition issues into the D1 search index.
 *
 * Usage:
 *   node scripts/sync.mjs --mode incremental
 *   node scripts/sync.mjs --mode backfill --since 2012-01-01
 *   node scripts/sync.mjs --mode comments --limit 200
 *
 * Environment:
 *   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID
 */

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "d9afcc9f2fda89e1279dcbad142d765b";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const D1_DATABASE_ID = process.env.D1_DATABASE_ID || "4720fab9-91b9-4cba-a2d1-9edea36b4a81";
const OFFICIAL_API = "https://bugs.mojang.com/api";
const PAGE_SIZE = 100;
const MAX_PAGES = 9;
const UPSERT_BATCH = 10; // D1 caps bound parameters at 100 per statement (10 rows x 10 cols = 100)

function parseArgs(argv) {
  const args = { mode: "incremental", since: null, until: null, limit: Infinity, commentsLimit: 2000, concurrency: 4 };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === "--mode") { args.mode = value; index += 1; }
    else if (key === "--since") { args.since = value; index += 1; }
    else if (key === "--until") { args.until = value; index += 1; }
    else if (key === "--limit") { args.limit = Number(value); index += 1; }
    else if (key === "--comments-limit") { args.commentsLimit = Number(value); index += 1; }
    else if (key === "--concurrency") { args.concurrency = Number(value) || 4; index += 1; }
    else if (key === "--resume") { args.resume = true; }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

function log(...values) {
  console.log(new Date().toISOString(), ...values);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toJqlDate(date) {
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function parseDate(value, fallback) {
  if (!value) return fallback;
  const date = new Date(value + (value.length === 10 ? "T00:00:00Z" : ""));
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function htmlToText(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function adfToText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (typeof node !== "object") return "";
  if (node.type === "text") return node.text || "";
  const parts = [];
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      const text = adfToText(child);
      if (text) parts.push(text);
    }
  }
  const blocks = ["paragraph", "heading", "listItem", "blockquote", "codeBlock", "tableCell", "tableHeader", "panel", "expand", "decisionItem", "taskItem"];
  if (blocks.includes(node.type)) return parts.join(" ") + "\n";
  return parts.join(" ");
}

function fieldValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return String(value.value || value.name || value.displayName || "");
  return String(value);
}

function detectLanguage(text) {
  const sample = String(text || "");
  if (!sample.trim()) return "unknown";
  if (/[\u3040-\u30ff]/.test(sample)) return "ja";
  if (/[\uac00-\ud7af]/.test(sample)) return "ko";
  if (/[\u4e00-\u9fff]/.test(sample)) return "zh";
  if (/[\u0400-\u04ff]/.test(sample)) return "ru";
  if (/[\u0600-\u06ff]/.test(sample)) return "ar";
  return "en";
}

function toIso(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function priorityRank(priority) {
  const value = String(priority || "").toLowerCase();
  if (value.includes("blocker") || value.includes("critical")) return 5;
  if (value.includes("high")) return 4;
  if (value.includes("normal") || value.includes("medium")) return 3;
  if (value.includes("low")) return 2;
  if (value.includes("minor")) return 1;
  return 0;
}

async function d1(sql, params) {
  if (!API_TOKEN) throw new Error("CLOUDFLARE_API_TOKEN is required");
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}/query`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params: params || [] })
    }
  );
  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error("D1 error: " + JSON.stringify(data.errors || data));
  }
  return data.result && data.result[0] ? data.result[0].results : [];
}

async function retry(task, label, attempts = 5) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      log(`retry ${attempt}/${attempts} ${label}: ${error.message}`);
      await sleep(1500 * attempt);
    }
  }
  throw lastError;
}

async function searchJql(jql, page) {
  return retry(async () => {
    const response = await fetch(OFFICIAL_API + "/jql-search-post", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        advanced: true,
        search: jql,
        project: "MC",
        isForge: false,
        filter: "all",
        page,
        maxResults: PAGE_SIZE,
        sortField: "created",
        sortAsc: true
      })
    });
    if (!response.ok) throw new Error("official API HTTP " + response.status);
    const data = await response.json();
    if (!data || !Array.isArray(data.issues)) throw new Error("official API returned an unexpected response");
    return data;
  }, `search page ${page}`);
}

async function fetchComments(key) {
  return retry(async () => {
    const response = await fetch(OFFICIAL_API + "/issue-comment-get", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ issueKey: key })
    });
    if (!response.ok) throw new Error("comment API HTTP " + response.status);
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  }, `comments ${key}`);
}

function mapIssue(issue) {
  const fields = issue.fields || {};
  const rendered = issue.renderedFields || {};
  const description = htmlToText(rendered.description || "") || adfToText(fields.description);
  const priority = fieldValue(fields.customfield_10049);
  return {
    key: issue.key,
    summary: fields.summary || "",
    description: description.slice(0, 4000),
    status: (fields.status && fields.status.name) || "",
    resolution: (fields.resolution && fields.resolution.name) || "Unresolved",
    confirmation: fieldValue(fields.customfield_10054),
    issueType: (fields.issuetype && fields.issuetype.name) || "Bug",
    created: toIso(fields.created),
    updated: toIso(fields.updated),
    votes: Number(fields.customfield_10070 || 0),
    priority,
    priorityRank: priorityRank(priority),
    labels: (Array.isArray(fields.labels) ? fields.labels : []).join(", "),
    versions: (Array.isArray(fields.versions) ? fields.versions : []).map((item) => item.name).filter(Boolean).join(", "),
    reportLanguage: detectLanguage((fields.summary || "") + " " + description),
    indexedAt: new Date().toISOString()
  };
}

async function upsertIssues(issues) {
  if (!issues.length) return;
  for (let index = 0; index < issues.length; index += UPSERT_BATCH) {
    const batch = issues.slice(index, index + UPSERT_BATCH);
    const placeholders = batch.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
    const params = [];
    for (const item of batch) {
      params.push(
        item.key, item.summary, item.description, item.status, item.resolution,
        item.created, item.updated, item.votes, item.priorityRank, item.indexedAt
      );
    }
    await retry(async () => {
      await d1(
        "INSERT INTO issues (key, summary, description, status, resolution, created, updated, votes, priority_rank, indexed_at) "
        + "VALUES " + placeholders + " "
        + "ON CONFLICT(key) DO UPDATE SET summary=excluded.summary, description=excluded.description, status=excluded.status, resolution=excluded.resolution, created=excluded.created, updated=excluded.updated, votes=excluded.votes, priority_rank=excluded.priority_rank, indexed_at=excluded.indexed_at",
        params
      );
    }, `upsert ${batch.length} issues`);
  }
}

let processed = 0;
let stop = false;

async function syncWindow(start, end, depth = 0) {
  if (stop) return;
  const jql = `project = MC AND created >= "${toJqlDate(start)}" AND created < "${toJqlDate(end)}"`;
  const collected = [];
  let overflow = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await searchJql(jql, page);
    collected.push(...data.issues);
    if (data.isLast) break;
    if (page === MAX_PAGES - 1) overflow = true;
  }

  if (overflow) {
    const duration = end.getTime() - start.getTime();
    if (duration <= 60 * 1000) {
      log(`WARNING window ${jql} still overflows after splitting; indexing ${collected.length} issues`);
    } else {
      const middle = new Date(start.getTime() + duration / 2);
      log(`split window ${toJqlDate(start)} .. ${toJqlDate(end)} (${collected.length}+ issues)`);
      await syncWindow(start, middle, depth + 1);
      await syncWindow(middle, end, depth + 1);
      return;
    }
  }

  if (!collected.length) return;
  const mapped = collected.map(mapIssue);
  for (let index = 0; index < mapped.length; index += UPSERT_BATCH) {
    if (stop) return;
    await upsertIssues(mapped.slice(index, index + UPSERT_BATCH));
    processed += Math.min(UPSERT_BATCH, mapped.length - index);
    if (processed >= args.limit) {
      stop = true;
      log(`reached limit ${args.limit}`);
      return;
    }
  }
  if (processed % 500 < UPSERT_BATCH) log(`processed ${processed} issues`);
}

async function runBackfill() {
  let since = parseDate(args.since, new Date("2012-01-01T00:00:00Z"));
  const until = parseDate(args.until, new Date());

  if (args.resume) {
    const rows = await d1("SELECT MAX(created) AS max_created FROM issues");
    const maxCreated = rows[0] && rows[0].max_created;
    if (maxCreated) {
      const date = new Date(maxCreated);
      if (!Number.isNaN(date.getTime())) {
        since = new Date(date.getTime() - 24 * 60 * 60 * 1000);
        log(`resume from ${since.toISOString()}`);
      }
    }
  }

  const months = [];
  const cursor = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), 1));
  while (cursor < until) {
    const start = new Date(Math.max(cursor.getTime(), since.getTime()));
    const end = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    months.push([start, new Date(Math.min(end.getTime(), until.getTime()))]);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  log(`backfill ${months.length} months from ${since.toISOString()} to ${until.toISOString()}`);
  let index = 0;
  const workers = Array.from({ length: Math.max(1, args.concurrency) }, async () => {
    while (!stop) {
      const current = index;
      index += 1;
      if (current >= months.length) return;
      const [start, end] = months[current];
      log(`month ${current + 1}/${months.length}: ${toJqlDate(start)} .. ${toJqlDate(end)}`);
      await syncWindow(start, end);
    }
  });
  await Promise.all(workers);
  await d1("INSERT INTO sync_state(name, value) VALUES('last_backfill', ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", [new Date().toISOString()]);
}

async function runIncremental() {
  const until = parseDate(args.until, new Date());
  const since = parseDate(args.since, new Date(until.getTime() - 2 * 24 * 60 * 60 * 1000));
  log(`incremental ${since.toISOString()} .. ${until.toISOString()}`);
  await syncWindow(since, until);
  await d1("INSERT INTO sync_state(name, value) VALUES('last_incremental', ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", [new Date().toISOString()]);
}

async function runComments() {
  const rows = await d1(
    "SELECT key FROM issues WHERE comments_indexed_at IS NULL ORDER BY updated DESC LIMIT ?",
    [Math.max(1, args.commentsLimit)]
  );
  log(`comments: ${rows.length} issues`);
  let count = 0;
  let cursor = 0;
  const now = new Date().toISOString();

  async function worker() {
    while (cursor < rows.length) {
      const index = cursor;
      cursor += 1;
      const row = rows[index];
      try {
        const comments = await fetchComments(row.key);
        const text = comments.map((comment) => {
          if (comment.renderedBody) return htmlToText(comment.renderedBody);
          return adfToText(comment.body);
        }).filter(Boolean).join("\n").slice(0, 4000);
        await retry(async () => {
          await d1("UPDATE issues SET comments = ?, comments_indexed_at = ? WHERE key = ?", [text, now, row.key]);
        }, `comments upsert ${row.key}`);
        count += 1;
        if (count % 25 === 0) log(`comments indexed ${count}/${rows.length}`);
      } catch (error) {
        // Mark as attempted so a permanently failing issue does not block the queue.
        await d1("UPDATE issues SET comments_indexed_at = ? WHERE key = ?", [now, row.key]).catch(() => {});
        log(`comments failed ${row.key}: ${error.message}`);
      }
    }
  }

  const workers = Array.from({ length: Math.max(1, args.concurrency + 2) }, () => worker());
  await Promise.all(workers);
  log(`comments done: ${count}/${rows.length}`);
}

async function main() {
  if (!API_TOKEN) {
    console.error("CLOUDFLARE_API_TOKEN is required");
    process.exit(1);
  }
  if (args.mode === "backfill") await runBackfill();
  else if (args.mode === "comments") await runComments();
  else await runIncremental();
  log(`done, processed ${processed} issues`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
