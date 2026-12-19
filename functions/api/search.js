const SORTS = new Set(["relevance", "newest", "oldest", "updated", "priority"]);
const PAGE_SIZES = new Set([25, 50, 100]);

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*"
    }
  });
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, "\\$&");
}

function ftsQuery(tokens) {
  return tokens.map(function (token) {
    return '"' + String(token).replace(/"/g, '""') + '"';
  }).join(" ");
}

function shapeRow(row) {
  return {
    key: row.key,
    fields: {
      summary: row.summary,
      status: { name: row.status || "Open" },
      resolution: row.resolution ? { name: row.resolution } : null,
      created: row.created,
      updated: row.updated,
      customfield_10070: row.votes || 0,
      issuetype: { name: "Bug" }
    },
    _search: {
      mode: row.mode || null,
      score: row.score === undefined ? null : row.score,
      reportLanguage: row.report_language || null
    }
  };
}

function orderBy(sort, useFts) {
  switch (sort) {
    case "oldest":
      return "i.created ASC";
    case "updated":
      return "i.updated DESC";
    case "priority":
      return "i.priority_rank DESC, i.votes DESC, i.created DESC";
    case "relevance":
      return useFts ? "score ASC, i.created DESC" : "i.created DESC";
    case "newest":
    default:
      return "i.created DESC";
  }
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const query = (url.searchParams.get("q") || "").trim().slice(0, 200);
  const status = (url.searchParams.get("status") || "").trim();
  const resolution = (url.searchParams.get("resolution") || "").trim();
  const requestedSort = url.searchParams.get("sort") || "relevance";
  const sort = SORTS.has(requestedSort) ? requestedSort : "relevance";
  const page = Math.max(0, Math.min(10000, Number(url.searchParams.get("page")) || 0));
  const requestedLimit = Number(url.searchParams.get("limit")) || 25;
  const limit = PAGE_SIZES.has(requestedLimit) ? requestedLimit : 25;

  if (!query) {
    return json({ ok: false, error: "Missing search query." }, 400);
  }
  if (!context.env || !context.env.DB) {
    return json({ ok: false, error: "Search index is not configured." }, 503);
  }

  const db = context.env.DB;
  const exactKey = /^MC-\d+$/i.test(query) ? query.toUpperCase() : null;

  try {
    if (exactKey) {
      const row = await db.prepare(
        "SELECT key, summary, description, comments, status, resolution, created, updated, votes, priority_rank, report_language FROM issues WHERE key = ?"
      ).bind(exactKey).first();
      if (!row) {
        return json({ ok: true, total: 0, page: page, limit: limit, hasMore: false, mode: "exact", exactMiss: true, indexed: await countIndexed(db), issues: [] });
      }
      return json({
        ok: true,
        total: 1,
        page: 0,
        limit: limit,
        hasMore: false,
        mode: "exact",
        indexed: await countIndexed(db),
        issues: [shapeRow(row)]
      });
    }

    const tokens = query.split(/\s+/).filter(Boolean);
    const longTokens = tokens.filter(function (token) { return Array.from(token).length >= 3; });
    const shortTokens = tokens.filter(function (token) { return Array.from(token).length < 3; });
    const useFts = longTokens.length > 0;

    const filters = [];
    const params = [];

    let from = "issues i";
    if (useFts) {
      from = "issues_fts JOIN issues i ON i.rowid = issues_fts.rowid";
      filters.push("issues_fts MATCH ?");
      params.push(ftsQuery(longTokens));
    }

    for (const token of useFts ? shortTokens : tokens) {
      filters.push("(i.summary LIKE ? ESCAPE '\\' OR i.key LIKE ? ESCAPE '\\')");
      const pattern = "%" + escapeLike(token) + "%";
      params.push(pattern, pattern);
    }

    if (status) {
      filters.push("i.status = ?");
      params.push(status);
    }
    if (resolution) {
      filters.push("i.resolution = ?");
      params.push(resolution);
    }

    const where = filters.length ? "WHERE " + filters.join(" AND ") : "";
    const order = orderBy(sort, useFts);
    const countSql = "SELECT COUNT(*) AS total FROM " + from + " " + where;
    const countRow = await db.prepare(countSql).bind(...params).first();
    const total = Number(countRow && countRow.total) || 0;

    const dataParams = params.concat([limit, page * limit]);
    const scoreSelect = useFts ? "bm25(issues_fts, 10.0, 6.0, 2.0, 1.0) AS score" : "NULL AS score";
    const rows = await db.prepare(
      "SELECT i.key, i.summary, i.status, i.resolution, i.created, i.updated, i.votes, i.report_language, " + scoreSelect
      + " FROM " + from + " " + where + " ORDER BY " + order + " LIMIT ? OFFSET ?"
    ).bind(...dataParams).all();

    const issues = (rows.results || []).map(function (row) {
      const shaped = shapeRow(row);
      shaped._search.mode = useFts ? "fts" : "like";
      return shaped;
    });

    return json({
      ok: true,
      total: total,
      page: page,
      limit: limit,
      hasMore: page * limit + issues.length < total,
      mode: useFts ? "fts" : "like",
      indexed: await countIndexed(db),
      issues: issues
    });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500);
  }
}

async function countIndexed(db) {
  try {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM issues").first();
    return Number(row && row.n) || 0;
  } catch (error) {
    return 0;
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type, accept",
      "cache-control": "no-store"
    }
  });
}
