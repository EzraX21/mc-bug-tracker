/* global window, fetch, URL, AbortController */
(function () {
  "use strict";

  const OFFICIAL_BASE = "https://bugs.mojang.com/api";
  const MIRROR_BASE = "https://mojira.dev/api/v1/issues";
  const PROJECT = "MC";

  const RESOLUTIONS = [
    "Unresolved",
    "Fixed",
    "Duplicate",
    "Invalid",
    "Incomplete",
    "Works As Intended",
    "Won't Fix",
    "Awaiting Response",
    "Cannot Reproduce"
  ];

  const STATUSES = ["Open", "Resolved", "Reopened", "Closed"];
  const CONFIRMATIONS = ["Unconfirmed", "Confirmed", "Plausible", "Community Consensus", "Ready to Implement"];

  function jqlString(value) {
    return '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  }

  function buildJql(state) {
    const parts = ["project = " + PROJECT];
    const query = String(state.query || "").trim();
    if (query) {
      if (/^MC-\d+$/i.test(query)) parts.push("key = " + query.toUpperCase());
      else parts.push("text ~ " + jqlString(query));
    }
    if (state.status) parts.push("status = " + jqlString(state.status));
    if (state.resolution) {
      if (state.resolution === "Unresolved") parts.push("resolution is EMPTY");
      else parts.push("resolution = " + jqlString(state.resolution));
    }
    return parts.join(" AND ");
  }

  function sortToParams(sort) {
    switch (sort) {
      case "oldest":
        return { sortField: "created", sortAsc: true };
      case "updated":
        return { sortField: "updated", sortAsc: false };
      case "priority":
        return { sortField: "priority", sortAsc: false };
      case "relevance":
      case "newest":
      default:
        return { sortField: "created", sortAsc: false };
    }
  }

  async function requestJson(url, options) {
    const response = await fetch(url, Object.assign({ cache: "no-store" }, options || {}));
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (error) {
      throw new Error("Unexpected response from " + url + " (HTTP " + response.status + ")");
    }
    if (!response.ok) {
      const message = (data && (data.message || data.error || data.detail)) || "HTTP " + response.status;
      throw new Error(message);
    }
    return data;
  }

  async function searchIssues(options) {
    const payload = {
      advanced: true,
      search: options.jql,
      project: PROJECT,
      isForge: false,
      filter: "all",
      page: options.page || 0,
      maxResults: options.maxResults || 50,
      sortField: options.sortField || "created",
      sortAsc: options.sortAsc === true
    };
    if (options.nextPageToken) payload.nextPageToken = options.nextPageToken;

    const data = await requestJson(OFFICIAL_BASE + "/jql-search-post", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: options.signal
    });

    if (!data || !Array.isArray(data.issues)) {
      throw new Error("The official API returned an unexpected response.");
    }
    return data;
  }

  async function getIssue(key) {
    const data = await searchIssues({
      jql: "key = " + String(key).toUpperCase(),
      page: 0,
      maxResults: 1,
      sortField: "created",
      sortAsc: false
    });
    return data.issues[0] || null;
  }

  async function getComments(key) {
    const data = await requestJson(OFFICIAL_BASE + "/issue-comment-get", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ issueKey: key })
    });
    return Array.isArray(data) ? data : [];
  }

  async function searchIndexed(options) {
    const params = new URLSearchParams();
    params.set("q", options.query || "");
    params.set("sort", options.sort || "relevance");
    params.set("page", String(options.page || 0));
    params.set("limit", String(options.limit || 25));
    if (options.status) params.set("status", options.status);
    if (options.resolution) params.set("resolution", options.resolution);
    const data = await requestJson("/api/search?" + params.toString(), {
      headers: { Accept: "application/json" }
    });
    if (!data || !Array.isArray(data.issues)) {
      throw new Error("The search endpoint returned an unexpected response.");
    }
    return data;
  }

  async function translateTexts(texts, source, target) {
    if (!Array.isArray(texts) || !texts.length) return [];
    const output = [];
    for (let offset = 0; offset < texts.length; offset += 40) {
      const chunk = texts.slice(offset, offset + 40);
      const data = await requestJson("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ texts: chunk, source, target })
      });
      if (!data || data.ok !== true || !Array.isArray(data.translations)) {
        throw new Error((data && data.error) || "Translation failed.");
      }
      output.push(...data.translations);
    }
    return output;
  }

  function mirrorUrl(params) {
    const url = new URL(MIRROR_BASE);
    url.searchParams.set("project", PROJECT);
    url.searchParams.set("limit", "1");
    for (const [key, value] of Object.entries(params || {})) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }

  async function fetchMirror(params) {
    const data = await requestJson(mirrorUrl(params), {
      headers: { Accept: "application/json" }
    });
    if (!data || typeof data.total_count !== "number") {
      throw new Error("The mirror did not return a total_count.");
    }
    return data;
  }

  async function fetchCounts(values, paramName) {
    const results = await Promise.all(values.map(async function (value) {
      try {
        const data = await fetchMirror({ [paramName]: value });
        return { value, count: data.total_count };
      } catch (error) {
        return { value, error: error.message || String(error) };
      }
    }));

    const counts = {};
    const errors = [];
    for (const result of results) {
      if (typeof result.count === "number") counts[result.value] = result.count;
      else errors.push(paramName + ":" + result.value);
    }
    return { counts, errors };
  }

  async function fetchStatsFromMirror() {
    const totalData = await fetchMirror({});
    const [resolutions, statuses, confirmations] = await Promise.all([
      fetchCounts(RESOLUTIONS, "resolution"),
      fetchCounts(STATUSES, "status"),
      fetchCounts(CONFIRMATIONS, "confirmation")
    ]);

    return {
      ok: true,
      fetchedAt: new Date().toISOString(),
      total: totalData.total_count,
      resolutions: resolutions.counts,
      statuses: statuses.counts,
      confirmations: confirmations.counts,
      latestKey: totalData.issues && totalData.issues[0] ? totalData.issues[0].key : null,
      errors: resolutions.errors.concat(statuses.errors, confirmations.errors)
    };
  }

  async function fetchStats() {
    try {
      const response = await fetch("/api/stats", {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      if (response.ok) {
        const contentType = response.headers.get("content-type") || "";
        if (contentType.indexOf("application/json") !== -1) {
          const data = await response.json();
          if (data && data.ok) return data;
        }
      }
    } catch (error) {
      /* Fall back to the browser-side aggregation for local development. */
    }
    return fetchStatsFromMirror();
  }

  function deriveStats(data) {
    const resolutions = data.resolutions || {};
    const fixed = Number(resolutions.Fixed || 0);
    const unresolved = Number(resolutions.Unresolved || 0);
    const real = fixed + unresolved;
    const total = Number(data.total || 0);
    const noise = Math.max(0, total - real);
    const fixRate = real > 0 ? fixed / real : 0;
    const noiseRate = total > 0 ? noise / total : 0;

    const sortedResolutions = RESOLUTIONS.map(function (name) {
      return { name, count: Number(resolutions[name] || 0) };
    }).sort(function (a, b) { return b.count - a.count; });

    const excludedResolutions = sortedResolutions.filter(function (item) {
      return item.name !== "Fixed" && item.name !== "Unresolved";
    });

    const statusList = STATUSES.map(function (name) {
      return { name, count: Number((data.statuses || {})[name] || 0) };
    }).sort(function (a, b) { return b.count - a.count; });

    const confirmationList = CONFIRMATIONS.map(function (name) {
      return { name, count: Number((data.confirmations || {})[name] || 0) };
    }).sort(function (a, b) { return b.count - a.count; });

    return {
      total,
      fixed,
      unresolved,
      real,
      noise,
      fixRate,
      noiseRate,
      sortedResolutions,
      excludedResolutions,
      statusList,
      confirmationList
    };
  }

  function detectReportLanguage(text) {
    const sample = String(text || "").trim();
    if (!sample) return "unknown";
    if (/[\u3040-\u30ff]/.test(sample)) return "ja";
    if (/[\uac00-\ud7af]/.test(sample)) return "ko";
    if (/[\u4e00-\u9fff]/.test(sample)) return "zh";
    if (/[\u0400-\u04ff]/.test(sample)) return "ru";
    if (/[\u0600-\u06ff]/.test(sample)) return "other";

    const lower = sample.toLowerCase();
    const stopwords = {
      en: ["the", "and", "is", "are", "with", "when", "this", "that", "from", "have", "not", "but", "for", "you", "can", "will", "was", "were", "been", "after", "before", "while", "using", "does", "into", "than"],
      de: ["der", "die", "das", "und", "ist", "nicht", "mit", "wenn", "dies", "dass", "von", "haben", "aber", "für", "kann", "wird", "war", "wurden", "nach", "vor", "beim", "ein", "eine", "einen", "dem", "den", "des", "im", "zu", "auf", "als"],
      fr: ["le", "la", "les", "et", "est", "ne", "pas", "avec", "quand", "cette", "que", "dans", "pour", "vous", "peut", "sera", "était", "ont", "après", "avant", "pendant", "une", "un", "des", "du", "au", "aux", "sur", "par", "plus", "mais"],
      es: ["el", "la", "los", "las", "y", "es", "no", "con", "cuando", "esta", "que", "en", "por", "para", "puede", "será", "era", "han", "después", "antes", "durante", "una", "un", "del", "al", "sobre", "pero", "más"]
    };

    const scores = { en: 0, de: 0, fr: 0, es: 0 };
    for (const [lang, words] of Object.entries(stopwords)) {
      for (const word of words) {
        if (new RegExp("\\b" + word + "\\b", "i").test(lower)) scores[lang] += 1;
      }
    }

    let best = "en";
    let bestScore = 0;
    for (const [lang, score] of Object.entries(scores)) {
      if (score > bestScore) {
        best = lang;
        bestScore = score;
      }
    }
    return bestScore > 0 ? best : "en";
  }

  window.MCBApi = {
    PROJECT,
    RESOLUTIONS,
    STATUSES,
    CONFIRMATIONS,
    buildJql,
    sortToParams,
    searchIssues,
    searchIndexed,
    translateTexts,
    getIssue,
    getComments,
    fetchStats,
    fetchStatsFromMirror,
    deriveStats,
    detectReportLanguage
  };
})();
