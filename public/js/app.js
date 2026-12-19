/* global window, document, location, history, URLSearchParams, AbortController */
(function () {
  "use strict";

  const I18N = window.MCBI18N;
  const API = window.MCBApi;
  const ADF = window.MCADF;
  const t = I18N.t;
  const escapeHtml = I18N.escapeHtml;

  const GITHUB_URL = "https://github.com/EzraX21/mc-bug-tracker";
  const OFFICIAL_BROWSE = "https://bugs.mojang.com/browse/MC/issues/";
  const PAGE_SIZES = [25, 50, 100];
  const SORTS = ["relevance", "newest", "oldest", "updated", "priority"];
  const COMMENT_LIMIT = 20;
  const ATTACHMENT_LIMIT = 8;

  const state = {
    lang: "en",
    route: { name: "issues", params: new URLSearchParams() },
    nav: { fromList: false },
    translations: {},
    list: {
      query: "",
      status: "",
      resolution: "",
      sort: "newest",
      pageSize: 25,
      page: 0,
      tokens: [null],
      issues: [],
      isLast: false,
      nextPageToken: null,
      loading: false,
      initialized: false,
      error: null,
      fetchedAt: null,
      requestId: 0,
      controller: null,
      mode: "browse",
      searchTotal: null,
      searchIndexed: null,
      indexFallback: false
    },
    stats: {
      data: null,
      loading: false,
      error: null,
      fetchedAt: null,
      requestId: 0
    },
    issue: {
      key: null,
      data: null,
      comments: null,
      commentsError: null,
      loading: false,
      error: null,
      requestId: 0,
      commentsExpanded: false,
      attachmentsExpanded: false,
      translation: null
    }
  };

  function formatNumber(value) {
    return I18N.formatNumber(value);
  }

  function formatPercent(value) {
    return new Intl.NumberFormat(I18N.getLocale(), { style: "percent", maximumFractionDigits: 1 }).format(value || 0);
  }

  function formatBytes(value) {
    const size = Number(value);
    if (!Number.isFinite(size) || size <= 0) return "—";
    if (size < 1024) return size + " B";
    if (size < 1024 * 1024) return (size / 1024).toFixed(1) + " KB";
    return (size / (1024 * 1024)).toFixed(1) + " MB";
  }

  function percentOf(value, denominator) {
    if (!denominator || denominator <= 0) return 0;
    return Math.max(0, Math.min(100, (Number(value || 0) / denominator) * 100));
  }

  function classSlug(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function safeUrl(value) {
    const url = String(value || "").trim();
    if (/^https?:\/\//i.test(url)) return url;
    return "";
  }

  function parseHash() {
    const raw = (location.hash || "#/issues").replace(/^#/, "");
    const parts = raw.split("?");
    const path = parts[0] || "/issues";
    const params = new URLSearchParams(parts[1] || "");
    if (path === "/stats") return { name: "stats", params };
    if (path.indexOf("/issue/") === 0) {
      let key = path.slice("/issue/".length);
      try { key = decodeURIComponent(key); } catch (error) { /* keep raw */ }
      return { name: "issue", key: key, params };
    }
    return { name: "issues", params };
  }

  function validStatus(value) {
    return API.STATUSES.includes(value) ? value : "";
  }

  function validResolution(value) {
    return API.RESOLUTIONS.includes(value) ? value : "";
  }

  function validSort(value) {
    return SORTS.includes(value) ? value : "";
  }

  function validSize(value) {
    const number = Number(value);
    return PAGE_SIZES.includes(number) ? number : "";
  }

  function applyHashToState() {
    if (state.route.name !== "issues") return false;
    const params = state.route.params;
    const query = params.get("q") || "";
    const next = {
      query: query,
      status: validStatus(params.get("status")),
      resolution: validResolution(params.get("resolution")),
      sort: validSort(params.get("sort")) || (query ? "relevance" : "newest"),
      pageSize: validSize(params.get("size")) || 25
    };
    const changed = next.query !== state.list.query
      || next.status !== state.list.status
      || next.resolution !== state.list.resolution
      || next.sort !== state.list.sort
      || next.pageSize !== state.list.pageSize;
    state.list.query = next.query;
    state.list.status = next.status;
    state.list.resolution = next.resolution;
    state.list.sort = next.sort;
    state.list.pageSize = next.pageSize;
    return changed;
  }

  function updateHash() {
    if (state.route.name !== "issues") return;
    const params = new URLSearchParams();
    if (state.list.query) params.set("q", state.list.query);
    if (state.list.status) params.set("status", state.list.status);
    if (state.list.resolution) params.set("resolution", state.list.resolution);
    if (state.list.sort !== "newest") params.set("sort", state.list.sort);
    if (state.list.pageSize !== 25) params.set("size", String(state.list.pageSize));
    const query = params.toString();
    const hash = "#/issues" + (query ? "?" + query : "");
    if (location.hash !== hash) history.replaceState(null, "", hash);
    state.route = parseHash();
  }

  function resetList() {
    const list = state.list;
    if (list.controller) {
      try { list.controller.abort(); } catch (error) { /* ignore */ }
      list.controller = null;
    }
    list.page = 0;
    list.tokens = [null];
    list.issues = [];
    list.isLast = false;
    list.nextPageToken = null;
    list.loading = false;
    list.initialized = false;
    list.error = null;
    list.fetchedAt = null;
    list.requestId += 1;
    list.mode = "browse";
    list.searchTotal = null;
    list.searchIndexed = null;
    list.indexFallback = false;
  }

  function adjustSortForQuery() {
    if (state.list.query.trim()) {
      if (state.list.sort === "newest") state.list.sort = "relevance";
    } else if (state.list.sort === "relevance") {
      state.list.sort = "newest";
    }
    const select = document.getElementById("filter-sort");
    if (select) select.value = state.list.sort;
  }

  function resetIssue(key) {
    state.issue = {
      key: key,
      data: null,
      comments: null,
      commentsError: null,
      loading: false,
      error: null,
      requestId: state.issue.requestId + 1,
      commentsExpanded: false,
      attachmentsExpanded: false,
      translation: null
    };
  }

  function statusBadge(name) {
    if (!name) return "";
    return '<span class="badge status status-' + classSlug(name) + '">' + escapeHtml(I18N.statusLabel(name)) + "</span>";
  }

  function resolutionBadge(name) {
    const value = name || "Unresolved";
    return '<span class="badge resolution res-' + classSlug(value) + '">' + escapeHtml(I18N.resolutionLabel(value)) + "</span>";
  }

  function confirmationBadge(name) {
    if (!name) return "";
    return '<span class="badge confirmation">' + escapeHtml(I18N.confirmationLabel(name)) + "</span>";
  }

  function typeBadge(name) {
    if (!name) return "";
    return '<span class="badge type-badge">' + escapeHtml(I18N.typeLabel(name)) + "</span>";
  }

  function reportLanguageBadge(code) {
    const title = t("issue.reportLanguage") + " (" + t("issue.estimated") + ")";
    return '<span class="badge lang-badge" title="' + escapeHtml(title) + '">' + escapeHtml(I18N.reportLanguageLabel(code)) + "</span>";
  }

  function statCard(kind, label, value, sub, foot) {
    return '<article class="stat-card stat-' + kind + '">'
      + '<div class="stat-label">' + escapeHtml(label) + "</div>"
      + '<div class="stat-value">' + escapeHtml(value) + "</div>"
      + '<div class="stat-sub">' + escapeHtml(sub) + "</div>"
      + (foot ? '<div class="stat-foot">' + foot + "</div>" : "")
      + "</article>";
  }

  function barList(items, denominator) {
    if (!items.length) return '<p class="muted">' + escapeHtml(t("common.noData")) + "</p>";
    return '<div class="bar-list">' + items.map(function (item) {
      const width = percentOf(item.count, denominator);
      return '<div class="bar-row">'
        + '<div class="bar-label">' + escapeHtml(item.label) + "</div>"
        + '<div class="bar-track" role="img" aria-label="' + escapeHtml(item.label + ": " + formatNumber(item.count)) + '">'
        + '<div class="bar-fill ' + item.color + '" style="width:' + width.toFixed(2) + '%"></div>'
        + "</div>"
        + '<div class="bar-value">' + formatNumber(item.count) + '<span class="bar-percent">' + width.toFixed(1) + "%</span></div>"
        + "</div>";
    }).join("") + "</div>";
  }

  function resolutionColor(name) {
    switch (name) {
      case "Fixed": return "color-fixed";
      case "Unresolved": return "color-open";
      case "Duplicate": return "color-duplicate";
      case "Invalid": return "color-invalid";
      case "Incomplete": return "color-incomplete";
      case "Works As Intended": return "color-wai";
      case "Won't Fix": return "color-wontfix";
      case "Awaiting Response": return "color-awaiting";
      case "Cannot Reproduce": return "color-cannot";
      default: return "color-neutral";
    }
  }

  function statusColor(name) {
    switch (name) {
      case "Open": return "color-status-open";
      case "Resolved": return "color-status-resolved";
      case "Reopened": return "color-status-reopened";
      case "Closed": return "color-status-closed";
      default: return "color-neutral";
    }
  }

  function confirmationColor(name) {
    switch (name) {
      case "Confirmed": return "color-fixed";
      case "Plausible": return "color-wai";
      case "Community Consensus": return "color-duplicate";
      case "Ready to Implement": return "color-cannot";
      default: return "color-neutral";
    }
  }

  function renderHeader() {
    const header = document.getElementById("site-header");
    if (!header) return;
    const issuesActive = state.route.name === "issues" || state.route.name === "issue";
    const statsActive = state.route.name === "stats";
    header.innerHTML = '<div class="header-inner">'
      + '<a class="brand" href="#/issues" aria-label="' + escapeHtml(t("brand.title")) + '">'
      + '<img class="brand-icon" src="assets/mc_icon.png" alt="" width="36" height="36">'
      + '<span class="brand-text"><span class="brand-title">' + escapeHtml(t("brand.title")) + '</span>'
      + '<span class="brand-subtitle">' + escapeHtml(t("brand.subtitle")) + "</span></span></a>"
      + '<nav class="main-nav" aria-label="' + escapeHtml(t("a11y.nav")) + '">'
      + '<a class="nav-link' + (issuesActive ? " active" : "") + '" href="#/issues"' + (issuesActive ? ' aria-current="page"' : "") + ">" + escapeHtml(t("nav.issues")) + "</a>"
      + '<a class="nav-link' + (statsActive ? " active" : "") + '" href="#/stats"' + (statsActive ? ' aria-current="page"' : "") + ">" + escapeHtml(t("nav.stats")) + "</a>"
      + "</nav>"
      + '<div class="header-actions">'
      + '<span class="unofficial-badge">' + escapeHtml(t("brand.unofficial")) + "</span>"
      + '<label class="language-picker">'
      + '<span class="sr-only">' + escapeHtml(t("a11y.language")) + "</span>"
      + '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c2.6 2.4 4 5.5 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.5-4-9s1.4-6.6 4-9Z"></path></svg>'
      + '<select id="language-select" aria-label="' + escapeHtml(t("a11y.language")) + '">'
      + I18N.SUPPORTED.map(function (code) {
        return '<option value="' + code + '"' + (code === state.lang ? " selected" : "") + ">" + escapeHtml(I18N.languageLabel(code)) + "</option>";
      }).join("")
      + "</select></label></div></div>";

    const select = document.getElementById("language-select");
    if (select) {
      select.addEventListener("change", function (event) {
        const lang = I18N.setLanguage(event.target.value);
        state.lang = lang;
        state.translations = {};
        if (state.issue.translation) state.issue.translation = null;
        document.documentElement.lang = I18N.htmlLang(lang);
        renderHeader();
        renderFooter();
        renderCurrentView();
      });
    }
  }

  function renderFooter() {
    const footer = document.getElementById("site-footer");
    if (!footer) return;
    footer.innerHTML = '<div class="footer-inner">'
      + '<div class="footer-main"><strong>' + escapeHtml(t("brand.title")) + "</strong><span>" + escapeHtml(t("footer.disclaimer")) + "</span></div>"
      + '<div class="footer-links"><span>' + escapeHtml(t("footer.data")) + "</span>"
      + '<a href="' + GITHUB_URL + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(t("footer.github")) + "</a></div>"
      + "</div>";
  }

  function renderIssuesShell() {
    const app = document.getElementById("app");
    if (!app) return;
    const list = state.list;
    const statusOptions = [["", t("filters.all")]].concat(API.STATUSES.map(function (name) {
      return [name, I18N.statusLabel(name)];
    }));
    const resolutionOptions = [["", t("filters.all")]].concat(API.RESOLUTIONS.map(function (name) {
      return [name, I18N.resolutionLabel(name)];
    }));
    const sortOptions = SORTS.map(function (name) {
      return [name, t("sort." + name)];
    });
    const sizeOptions = PAGE_SIZES.map(function (size) {
      return [String(size), String(size)];
    });

    function options(items, current) {
      return items.map(function (item) {
        return '<option value="' + escapeHtml(item[0]) + '"' + (String(item[0]) === String(current) ? " selected" : "") + ">" + escapeHtml(item[1]) + "</option>";
      }).join("");
    }

    app.innerHTML = '<section class="view issues-view">'
      + '<div class="hero">'
      + '<div class="hero-copy"><span class="eyebrow">' + escapeHtml(t("project.name")) + "</span>"
      + "<h1>" + escapeHtml(t("nav.issues")) + "</h1>"
      + "<p>" + escapeHtml(t("list.officialNote")) + "</p></div>"
      + '<div class="hero-badges"><span class="pill">' + escapeHtml(t("stats.live")) + '</span><span class="pill">' + escapeHtml(t("stats.noCache")) + '</span><span class="pill">' + escapeHtml(t("stats.javaOnly")) + "</span></div>"
      + "</div>"
      + '<form id="search-form" class="search-form" role="search">'
      + '<label class="sr-only" for="search-input">' + escapeHtml(t("a11y.search")) + "</label>"
      + '<div class="search-input-wrap"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m16.5 16.5 4 4"></path></svg>'
      + '<input id="search-input" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="' + escapeHtml(t("search.placeholder")) + '" value="' + escapeHtml(list.query) + '"></div>'
      + '<button class="btn btn-primary" type="submit">' + escapeHtml(t("search.button")) + "</button></form>"
      + '<div class="filters">'
      + '<label class="field"><span>' + escapeHtml(t("filters.status")) + '</span><select id="filter-status">' + options(statusOptions, list.status) + "</select></label>"
      + '<label class="field"><span>' + escapeHtml(t("filters.resolution")) + '</span><select id="filter-resolution">' + options(resolutionOptions, list.resolution) + "</select></label>"
      + '<label class="field"><span>' + escapeHtml(t("filters.sort")) + '</span><select id="filter-sort">' + options(sortOptions, list.sort) + "</select></label>"
      + '<label class="field field-small"><span>' + escapeHtml(t("filters.pageSize")) + '</span><select id="filter-size">' + options(sizeOptions, String(list.pageSize)) + "</select></label>"
      + '<div class="filter-actions"><button id="reset-filters" class="btn btn-ghost" type="button">' + escapeHtml(t("filters.reset")) + "</button>"
      + '<button id="refresh-issues" class="btn btn-ghost" type="button">' + escapeHtml(t("list.refresh")) + "</button></div>"
      + "</div>"
      + '<div id="issue-results" class="issue-results" aria-live="polite" aria-label="' + escapeHtml(t("a11y.results")) + '"></div>'
      + "</section>";

    const form = document.getElementById("search-form");
    const input = document.getElementById("search-input");
    if (form && input) {
      let timer = null;
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (timer) clearTimeout(timer);
        const value = input.value;
        if (value !== state.list.query) {
          state.list.query = value;
          adjustSortForQuery();
          resetList();
          updateHash();
        }
        loadIssues();
      });
      input.addEventListener("input", function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          if (input.value === state.list.query) return;
          state.list.query = input.value;
          adjustSortForQuery();
          resetList();
          updateHash();
          loadIssues();
        }, 450);
      });
    }

    const statusSelect = document.getElementById("filter-status");
    if (statusSelect) {
      statusSelect.addEventListener("change", function (event) {
        if (state.list.status === event.target.value) return;
        state.list.status = event.target.value;
        resetList();
        updateHash();
        loadIssues();
      });
    }
    const resolutionSelect = document.getElementById("filter-resolution");
    if (resolutionSelect) {
      resolutionSelect.addEventListener("change", function (event) {
        if (state.list.resolution === event.target.value) return;
        state.list.resolution = event.target.value;
        resetList();
        updateHash();
        loadIssues();
      });
    }
    const sortSelect = document.getElementById("filter-sort");
    if (sortSelect) {
      sortSelect.addEventListener("change", function (event) {
        if (state.list.sort === event.target.value) return;
        state.list.sort = event.target.value;
        resetList();
        updateHash();
        loadIssues();
      });
    }
    const sizeSelect = document.getElementById("filter-size");
    if (sizeSelect) {
      sizeSelect.addEventListener("change", function (event) {
        const size = Number(event.target.value);
        if (state.list.pageSize === size) return;
        state.list.pageSize = size;
        resetList();
        updateHash();
        loadIssues();
      });
    }
    const resetButton = document.getElementById("reset-filters");
    if (resetButton) {
      resetButton.addEventListener("click", function () {
        resetFilters();
      });
    }
    const refreshButton = document.getElementById("refresh-issues");
    if (refreshButton) {
      refreshButton.addEventListener("click", function () {
        loadIssues();
      });
    }

    if (state.list.initialized) renderIssueResults();
    else loadIssues();
  }

  function resetFilters() {
    state.list.query = "";
    state.list.status = "";
    state.list.resolution = "";
    state.list.sort = "newest";
    state.list.pageSize = 25;
    resetList();
    updateHash();
    renderIssuesShell();
  }

  async function loadIssues() {
    const list = state.list;
    if (list.controller) {
      try { list.controller.abort(); } catch (error) { /* ignore */ }
    }
    const controller = new AbortController();
    list.controller = controller;
    const requestId = list.requestId + 1;
    list.requestId = requestId;
    list.initialized = true;
    list.loading = true;
    list.error = null;
    list.indexFallback = false;

    const query = list.query.trim();

    if (query) {
      if (state.route.name === "issues") renderIssueResults();
      try {
        const data = await API.searchIndexed({
          query: query,
          status: list.status,
          resolution: list.resolution,
          sort: list.sort,
          page: list.page,
          limit: list.pageSize
        });
        if (requestId !== list.requestId) return;
        if (Number(data.indexed) > 0) {
          if (!data.exactMiss) {
            list.issues = data.issues || [];
            list.mode = "search";
            list.searchTotal = Number(data.total) || 0;
            list.searchIndexed = Number(data.indexed) || 0;
            list.isLast = !data.hasMore;
            list.nextPageToken = null;
            list.loading = false;
            list.fetchedAt = new Date().toISOString();
            if (state.route.name === "issues") renderIssueResults();
            return;
          }
          // Exact MC key that is not in the partial index: let the official
          // tracker resolve it so old issues remain directly addressable.
        } else {
          list.indexFallback = true;
        }
      } catch (searchError) {
        if (searchError && searchError.name === "AbortError") return;
        list.indexFallback = true;
      }
    }

    // Official tracker path: used for browsing and as a fallback when the
    // search index is unavailable or still being backfilled.
    if (list.mode === "search") list.page = 0;
    list.mode = "browse";
    list.searchTotal = null;
    if (list.page > 8 && !list.tokens[list.page]) list.page = 8;

    if (state.route.name === "issues") renderIssueResults();

    try {
      const sort = API.sortToParams(list.sort);
      const data = await API.searchIssues({
        jql: API.buildJql(list),
        page: list.page,
        maxResults: list.pageSize,
        sortField: sort.sortField,
        sortAsc: sort.sortAsc,
        nextPageToken: list.tokens[list.page],
        signal: controller.signal
      });
      if (requestId !== list.requestId) return;
      list.issues = data.issues || [];
      list.isLast = data.isLast === true;
      list.nextPageToken = data.nextPageToken || null;
      if (data.nextPageToken) list.tokens[list.page + 1] = data.nextPageToken;
      else delete list.tokens[list.page + 1];
      list.loading = false;
      list.fetchedAt = new Date().toISOString();
      if (state.route.name === "issues") renderIssueResults();
    } catch (error) {
      if (error && error.name === "AbortError") return;
      if (requestId !== list.requestId) return;
      list.loading = false;
      list.error = (error && error.message) || t("list.error");
      if (state.route.name === "issues") renderIssueResults();
    }
  }

  function issueSkeleton(count) {
    let html = '<div class="skeleton-list">';
    for (let index = 0; index < count; index += 1) {
      html += '<div class="issue-row skeleton-row"><div class="skeleton skeleton-key"></div>'
        + '<div class="skeleton-main"><div class="skeleton skeleton-title"></div><div class="skeleton skeleton-meta"></div></div></div>';
    }
    return html + "</div>";
  }

  function renderIssueResults() {
    const container = document.getElementById("issue-results");
    if (!container) return;
    const list = state.list;

    if (list.loading) {
      container.innerHTML = issueSkeleton(6);
      return;
    }

    if (list.error) {
      container.innerHTML = '<div class="state state-error"><div class="state-icon">!</div>'
        + "<h2>" + escapeHtml(t("list.error")) + "</h2>"
        + "<p>" + escapeHtml(list.error) + "</p>"
        + '<button class="btn btn-primary" type="button" data-action="retry-issues">' + escapeHtml(t("common.retry")) + "</button></div>";
      return;
    }

    if (!list.issues.length) {
      container.innerHTML = '<div class="state state-empty"><div class="state-icon">⌕</div>'
        + "<h2>" + escapeHtml(t("list.empty")) + "</h2>"
        + "<p>" + escapeHtml(t("list.emptyHint")) + "</p>"
        + '<button class="btn btn-ghost" type="button" data-action="reset-filters">' + escapeHtml(t("filters.reset")) + "</button></div>";
      return;
    }

    const isSearch = list.mode === "search";
    const rows = list.issues.map(function (issue) {
      const fields = issue.fields || {};
      const status = fields.status && fields.status.name;
      const resolution = fields.resolution && fields.resolution.name;
      const votes = fields.customfield_10070;
      const originalSummary = fields.summary || "";
      const reportLang = API.detectReportLanguage(originalSummary);
      const translation = state.translations[issue.key];
      const summary = translation && translation.summary && translation.summary.showing
        ? translation.summary.translated
        : originalSummary;
      const translationSource = normalizeTranslationSource(reportLang);
      const canTranslate = Boolean(translation && translation.summary) || (translationSource !== state.lang && reportLang !== "unknown");
      const translateLabel = translation && translation.summary
        ? (translation.summary.showing ? t("translate.original") : t("translate.translation"))
        : t("translate.action");
      return '<article class="issue-row" data-issue-key="' + escapeHtml(issue.key) + '" tabindex="0" role="link">'
        + '<div class="issue-key">' + escapeHtml(issue.key) + "</div>"
        + '<div class="issue-main"><div class="issue-summary">' + escapeHtml(summary) + "</div>"
        + '<div class="issue-meta">'
        + statusBadge(status)
        + resolutionBadge(resolution)
        + reportLanguageBadge(reportLang)
        + '<span class="meta-item">' + escapeHtml(t("issue.created")) + " " + escapeHtml(I18N.formatDate(fields.created)) + "</span>"
        + (votes !== null && votes !== undefined ? '<span class="meta-item">' + escapeHtml(t("issue.votes")) + " " + escapeHtml(formatNumber(votes)) + "</span>" : "")
        + "</div></div>"
        + (canTranslate
          ? '<button class="translate-btn" type="button" data-action="translate-summary" data-key="' + escapeHtml(issue.key) + '" aria-label="' + escapeHtml(translateLabel + " " + issue.key) + '">' + escapeHtml(translateLabel) + "</button>"
          : "")
        + '<div class="issue-arrow" aria-hidden="true">→</div>'
        + "</article>";
    }).join("");

    const canPrev = list.page > 0;
    const canNext = isSearch ? !list.isLast : (!list.isLast && (list.page < 8 || Boolean(list.nextPageToken)));
    const limitReached = !isSearch && !list.isLast && list.page >= 8 && !list.nextPageToken;
    const metaText = isSearch && list.searchTotal !== null
      ? t("list.showingOf", { count: formatNumber(list.issues.length), total: formatNumber(list.searchTotal) })
      : t("list.showing", { count: formatNumber(list.issues.length) });
    container.innerHTML = (list.indexFallback ? '<div class="notice notice-warning">' + escapeHtml(t("list.searchFallback")) + "</div>" : "")
      + '<div class="results-meta"><span>' + escapeHtml(metaText) + "</span>"
      + (list.fetchedAt ? "<span>" + escapeHtml(t("list.updated", { time: I18N.formatDateTime(list.fetchedAt) })) + "</span>" : "")
      + "</div>"
      + '<div class="issue-list">' + rows + "</div>"
      + '<nav class="pagination" aria-label="' + escapeHtml(t("a11y.pagination")) + '">'
      + '<button class="btn btn-ghost" type="button" data-page-action="prev"' + (canPrev ? "" : " disabled") + ">" + escapeHtml(t("list.prev")) + "</button>"
      + '<span class="page-indicator">' + escapeHtml(t("list.page", { page: list.page + 1 })) + "</span>"
      + '<button class="btn btn-ghost" type="button" data-page-action="next"' + (canNext ? "" : " disabled") + ">" + escapeHtml(t("list.next")) + "</button>"
      + "</nav>"
      + (limitReached ? '<p class="results-note">' + escapeHtml(t("list.pageLimit")) + "</p>" : "");
  }

  function renderStatsShell() {
    const app = document.getElementById("app");
    if (!app) return;
    app.innerHTML = '<section class="view stats-view">'
      + '<div class="stats-header">'
      + '<div class="stats-title"><span class="eyebrow">' + escapeHtml(t("project.name")) + "</span>"
      + "<h1>" + escapeHtml(t("stats.title")) + "</h1>"
      + "<p>" + escapeHtml(t("stats.subtitle")) + "</p></div>"
      + '<div class="stats-actions"><span id="stats-updated" class="stats-updated"></span>'
      + '<button id="stats-refresh" class="btn btn-primary" type="button">' + escapeHtml(t("stats.refresh")) + "</button></div>"
      + "</div>"
      + '<div id="stats-content" class="stats-content"></div>'
      + "</section>";

    const refresh = document.getElementById("stats-refresh");
    if (refresh) {
      refresh.addEventListener("click", function () {
        loadStats();
      });
    }
    if (state.stats.data) renderStatsContent();
    else if (state.stats.error) renderStatsContent();
    else loadStats();
  }

  async function loadStats() {
    const stats = state.stats;
    const requestId = stats.requestId + 1;
    stats.requestId = requestId;
    stats.loading = true;
    stats.error = null;
    renderStatsContent();

    try {
      const data = await API.fetchStats();
      if (requestId !== stats.requestId) return;
      stats.data = data;
      stats.loading = false;
      stats.fetchedAt = data.fetchedAt || new Date().toISOString();
      if (state.route.name === "stats") renderStatsContent();
    } catch (error) {
      if (requestId !== stats.requestId) return;
      stats.loading = false;
      stats.error = (error && error.message) || t("stats.error");
      if (state.route.name === "stats") renderStatsContent();
    }
  }

  function statsSkeleton() {
    let cards = '<div class="stat-grid">';
    for (let index = 0; index < 4; index += 1) {
      cards += '<div class="stat-card"><div class="skeleton skeleton-label"></div><div class="skeleton skeleton-number"></div><div class="skeleton skeleton-line"></div></div>';
    }
    cards += "</div>";
    return cards
      + '<div class="stats-grid"><div class="panel"><div class="skeleton skeleton-heading"></div><div class="skeleton skeleton-block"></div></div>'
      + '<div class="panel"><div class="skeleton skeleton-heading"></div><div class="skeleton skeleton-block"></div></div></div>';
  }

  function renderStatsContent() {
    const container = document.getElementById("stats-content");
    if (!container) return;
    const stats = state.stats;
    const updated = document.getElementById("stats-updated");
    const refresh = document.getElementById("stats-refresh");

    if (updated) {
      if (stats.loading && stats.data) updated.textContent = t("stats.refreshing");
      else if (stats.fetchedAt) updated.textContent = t("stats.lastUpdated", { time: I18N.formatDateTime(stats.fetchedAt) });
      else updated.textContent = "";
    }
    if (refresh) {
      refresh.disabled = stats.loading;
      refresh.textContent = stats.loading ? t("stats.refreshing") : t("stats.refresh");
    }

    if (stats.loading && !stats.data) {
      container.innerHTML = statsSkeleton();
      return;
    }
    if (stats.error && !stats.data) {
      container.innerHTML = '<div class="state state-error"><div class="state-icon">!</div>'
        + "<h2>" + escapeHtml(t("stats.error")) + "</h2>"
        + "<p>" + escapeHtml(stats.error) + "</p>"
        + '<button class="btn btn-primary" type="button" data-action="retry-stats">' + escapeHtml(t("common.retry")) + "</button></div>";
      return;
    }
    if (!stats.data) {
      container.innerHTML = '<div class="state state-empty"><div class="state-icon">∅</div><h2>' + escapeHtml(t("stats.noData")) + "</h2></div>";
      return;
    }

    const data = stats.data;
    const derived = API.deriveStats(data);
    const total = derived.total;
    const fixedWidth = percentOf(derived.fixed, total);
    const unresolvedWidth = percentOf(derived.unresolved, total);
    const noiseWidth = percentOf(derived.noise, total);

    const resolutionItems = resolutionItemsFor(derived.sortedResolutions);
    const excludedItems = resolutionItemsFor(derived.excludedResolutions);
    const statusItems = derived.statusList.map(function (item) {
      return { label: I18N.statusLabel(item.name), count: item.count, color: statusColor(item.name) };
    });
    const confirmationItems = derived.confirmationList.map(function (item) {
      return { label: I18N.confirmationLabel(item.name), count: item.count, color: confirmationColor(item.name) };
    });

    container.innerHTML = ""
      + (data.errors && data.errors.length ? '<div class="notice notice-warning">' + escapeHtml(t("stats.partial")) + "</div>" : "")
      + '<div class="stat-grid">'
      + statCard("total", t("stats.total"), formatNumber(total), t("stats.totalSub", { project: t("project.name") }),
        '<span>' + escapeHtml(t("stats.range")) + "</span><strong>" + escapeHtml(t("stats.rangeValue", { first: "MC-1", last: data.latestKey || "—" })) + "</strong>")
      + statCard("real", t("stats.real"), formatNumber(derived.real), t("stats.realSub"),
        escapeHtml(t("stats.fixedOfReal", { fixed: formatNumber(derived.fixed), real: formatNumber(derived.real) })))
      + statCard("fixed", t("stats.fixed"), formatNumber(derived.fixed), t("stats.fixedSub"),
        escapeHtml(t("stats.percentOfReal", { percent: formatPercent(derived.fixRate) })))
      + statCard("excluded", t("stats.excluded"), formatNumber(derived.noise), t("stats.excludedSub"),
        escapeHtml(t("stats.percentOfTotal", { percent: formatPercent(derived.noiseRate) })))
      + "</div>"
      + '<section class="panel fix-panel">'
      + '<div class="panel-head"><div><h2>' + escapeHtml(t("stats.fixRate")) + '</h2><p class="panel-sub">' + escapeHtml(t("stats.fixRateSub")) + "</p></div>"
      + '<span class="big-percent">' + escapeHtml(formatPercent(derived.fixRate)) + "</span></div>"
      + '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(derived.fixRate * 100) + '"><div class="progress-fill" style="width:' + (derived.fixRate * 100).toFixed(2) + '%"></div></div>'
      + '<div class="fix-summary"><span>' + escapeHtml(t("stats.fixedOfReal", { fixed: formatNumber(derived.fixed), real: formatNumber(derived.real) })) + "</span>"
      + "<span>" + escapeHtml(t("stats.openOfReal", { open: formatNumber(derived.unresolved) })) + "</span></div>"
      + "</section>"
      + '<div class="stats-grid">'
      + '<section class="panel"><h2>' + escapeHtml(t("stats.totalComposition")) + "</h2>"
      + '<div class="composition" role="img" aria-label="' + escapeHtml(t("stats.totalComposition")) + '">'
      + '<span class="composition-segment color-fixed" style="width:' + fixedWidth.toFixed(2) + '%"></span>'
      + '<span class="composition-segment color-open" style="width:' + unresolvedWidth.toFixed(2) + '%"></span>'
      + '<span class="composition-segment color-noise" style="width:' + noiseWidth.toFixed(2) + '%"></span>'
      + "</div>"
      + '<div class="legend">'
      + '<span><i class="legend-dot color-fixed"></i>' + escapeHtml(t("stats.legendFixed")) + " " + formatNumber(derived.fixed) + "</span>"
      + '<span><i class="legend-dot color-open"></i>' + escapeHtml(t("stats.legendOpen")) + " " + formatNumber(derived.unresolved) + "</span>"
      + '<span><i class="legend-dot color-noise"></i>' + escapeHtml(t("stats.legendNoise")) + " " + formatNumber(derived.noise) + "</span>"
      + "</div>"
      + '<div class="panel-foot">' + (data.latestKey
        ? escapeHtml(t("stats.latest")) + ': <a href="#/issue/' + encodeURIComponent(data.latestKey) + '">' + escapeHtml(data.latestKey) + "</a>"
        : "") + "</div>"
      + "</section>"
      + '<section class="panel"><h2>' + escapeHtml(t("stats.realBreakdown")) + '</h2><p class="panel-sub">' + escapeHtml(t("stats.realSub")) + "</p>"
      + barList([
        { label: I18N.resolutionLabel("Fixed"), count: derived.fixed, color: "color-fixed" },
        { label: I18N.resolutionLabel("Unresolved"), count: derived.unresolved, color: "color-open" }
      ], derived.real)
      + "</section>"
      + "</div>"
      + '<section class="panel"><h2>' + escapeHtml(t("stats.resolutionBreakdown")) + "</h2>" + barList(resolutionItems, total) + "</section>"
      + '<div class="stats-grid">'
      + '<section class="panel"><h2>' + escapeHtml(t("stats.statusBreakdown")) + "</h2>" + barList(statusItems, total) + "</section>"
      + '<section class="panel"><h2>' + escapeHtml(t("stats.confirmationBreakdown")) + '</h2>' + barList(confirmationItems, total)
      + '<p class="panel-note">' + escapeHtml(t("stats.confirmationNote")) + "</p></section>"
      + "</div>"
      + '<section class="panel"><h2>' + escapeHtml(t("stats.noiseBreakdown")) + "</h2>" + barList(excludedItems, derived.noise) + "</section>"
      + '<section class="panel"><h2>' + escapeHtml(t("stats.definitionTitle")) + "</h2>"
      + '<ul class="definition-list">'
      + "<li>" + escapeHtml(t("stats.definitionTotal")) + "</li>"
      + "<li>" + escapeHtml(t("stats.definitionReal")) + "</li>"
      + "<li>" + escapeHtml(t("stats.definitionFixed")) + "</li>"
      + "<li>" + escapeHtml(t("stats.definitionLanguage")) + "</li>"
      + "</ul></section>"
      + '<section class="panel sources-panel"><h2>' + escapeHtml(t("stats.sourcesTitle")) + "</h2>"
      + "<p>" + escapeHtml(t("stats.sourcesBody")) + "</p>"
      + '<div class="source-badges"><span class="pill">' + escapeHtml(t("stats.sourceOfficial")) + '</span>'
      + '<span class="pill">' + escapeHtml(t("stats.sourceMirror")) + '</span>'
      + '<span class="pill">' + escapeHtml(t("stats.live")) + '</span>'
      + '<span class="pill">' + escapeHtml(t("stats.noCache")) + '</span>'
      + '<span class="pill">' + escapeHtml(t("stats.javaOnly")) + "</span></div></section>";

    ADF.enhance(container);
  }

  function resolutionItemsFor(items) {
    return items.map(function (item) {
      return { label: I18N.resolutionLabel(item.name), count: item.count, color: resolutionColor(item.name) };
    });
  }

  function renderIssueShell(key) {
    const app = document.getElementById("app");
    if (!app) return;
    app.innerHTML = '<section class="view issue-view">'
      + '<div class="issue-view-bar"><button class="btn btn-ghost btn-back" type="button" data-action="back-to-issues">'
      + '<span aria-hidden="true">←</span> ' + escapeHtml(t("issue.back")) + "</button></div>"
      + '<div id="issue-content" class="issue-content"></div>'
      + "</section>";

    if (state.issue.key === key && (state.issue.data || state.issue.loading || state.issue.error)) {
      renderIssueContent();
    } else {
      loadIssue(key);
    }
  }

  async function loadIssue(key) {
    resetIssue(key);
    state.issue.loading = true;
    if (state.route.name === "issue" && state.route.key === key) renderIssueContent();
    const requestId = state.issue.requestId;

    const results = await Promise.allSettled([API.getIssue(key), API.getComments(key)]);
    if (requestId !== state.issue.requestId) return;

    state.issue.loading = false;
    const issueResult = results[0];
    const commentsResult = results[1];

    if (issueResult.status === "fulfilled") {
      state.issue.data = issueResult.value;
      if (!state.issue.data) state.issue.error = "not-found";
    } else {
      state.issue.error = (issueResult.reason && issueResult.reason.message) || t("issue.error");
    }

    if (commentsResult.status === "fulfilled") {
      state.issue.comments = commentsResult.value;
    } else {
      state.issue.comments = [];
      state.issue.commentsError = (commentsResult.reason && commentsResult.reason.message) || t("issue.error");
    }

    if (state.route.name === "issue" && state.route.key === key) renderIssueContent();
  }

  function renderIssueContent() {
    const container = document.getElementById("issue-content");
    if (!container) return;
    const issue = state.issue;

    if (issue.loading && !issue.data) {
      container.innerHTML = '<div class="issue-skeleton"><div class="skeleton skeleton-heading"></div><div class="skeleton skeleton-block"></div><div class="skeleton skeleton-block"></div></div>';
      return;
    }
    if (issue.error) {
      const notFound = issue.error === "not-found";
      container.innerHTML = '<div class="state state-error"><div class="state-icon">!</div>'
        + "<h2>" + escapeHtml(notFound ? t("issue.notFound") : t("issue.error")) + "</h2>"
        + "<p>" + escapeHtml(notFound ? t("issue.notFoundHint") : issue.error) + "</p>"
        + '<button class="btn btn-primary" type="button" data-action="retry-issue">' + escapeHtml(t("common.retry")) + "</button></div>";
      return;
    }
    if (!issue.data) {
      container.innerHTML = "";
      return;
    }

    container.innerHTML = renderIssueDetail(issue.data, issue.comments || []);
    ADF.enhance(container);
  }

  function renderIssueDetail(issue, comments) {
    const fields = issue.fields || {};
    const status = fields.status && fields.status.name;
    const resolution = fields.resolution && fields.resolution.name;
    const summary = fields.summary || issue.key;
    const reportLang = API.detectReportLanguage(summary + " " + (ADF.textFromAdf(fields.description) || ""));
    const translationSource = normalizeTranslationSource(reportLang);
    const descriptionHtml = ADF.renderDescription(issue);
    const environmentHtml = ADF.renderRichValue(fields.environment);
    const translation = state.issue.translation;
    const showingTranslation = Boolean(translation && translation.showing && translation.summary);
    const summaryText = showingTranslation ? translation.summary.translated : summary;
    const descriptionToShow = showingTranslation && translation.description ? translation.description.translated : descriptionHtml;
    const translatedBodies = showingTranslation && translation.commentBodies ? translation.commentBodies : {};
    const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
    const attachments = Array.isArray(fields.attachment) ? fields.attachment : [];
    const labels = Array.isArray(fields.labels) ? fields.labels : [];
    const versions = Array.isArray(fields.versions) ? fields.versions : [];
    const fixVersions = Array.isArray(fields.fixVersions) ? fields.fixVersions : [];
    const components = Array.isArray(fields.components) ? fields.components : [];

    function chips(values) {
      if (!values.length) return "—";
      return values.map(function (value) {
        return '<span class="chip">' + escapeHtml(value) + "</span>";
      }).join(" ");
    }

    function detailRow(label, valueHtml) {
      return "<dt>" + escapeHtml(label) + "</dt><dd>" + (valueHtml || "—") + "</dd>";
    }

    const details = '<dl class="detail-list">'
      + detailRow(t("issue.type"), escapeHtml(I18N.typeLabel(fields.issuetype && fields.issuetype.name)))
      + detailRow(t("issue.status"), statusBadge(status))
      + detailRow(t("issue.resolution"), resolutionBadge(resolution))
      + detailRow(t("issue.confirmation"), confirmationBadge(fields.customfield_10054 && fields.customfield_10054.value))
      + detailRow(t("issue.priority"), escapeHtml(plainValue(fields.customfield_10049)))
      + detailRow(t("issue.category"), escapeHtml(plainValue(fields.customfield_10055)))
      + detailRow(t("issue.area"), escapeHtml(plainValue(fields.customfield_10051)))
      + detailRow(t("issue.created"), escapeHtml(I18N.formatDateTime(fields.created)))
      + detailRow(t("issue.updated"), escapeHtml(I18N.formatDateTime(fields.updated)))
      + detailRow(t("issue.resolved"), escapeHtml(I18N.formatDateTime(fields.resolutiondate)))
      + detailRow(t("issue.reporter"), escapeHtml((fields.reporter && fields.reporter.displayName) || t("issue.unknown")))
      + detailRow(t("issue.assignee"), escapeHtml((fields.assignee && fields.assignee.displayName) || t("issue.unknown")))
      + detailRow(t("issue.votes"), escapeHtml(fields.customfield_10070 !== null && fields.customfield_10070 !== undefined ? formatNumber(fields.customfield_10070) : "—"))
      + detailRow(t("issue.labels"), chips(labels))
      + detailRow(t("issue.affected"), chips(versions.map(function (version) { return version.name; })))
      + detailRow(t("issue.fixedIn"), chips(fixVersions.map(function (version) { return version.name; })))
      + detailRow(t("issue.components"), chips(components.map(function (component) { return component.name; })))
      + "</dl>";

    const linkRows = links.map(function (link) {
      const type = link.type || {};
      const other = link.outwardIssue || link.inwardIssue;
      if (!other) return "";
      const outward = Boolean(link.outwardIssue);
      let label = outward ? (type.outward || type.name) : (type.inward || type.name);
      if (type.name === "Duplicate") label = outward ? t("issue.duplicates") : t("issue.duplicatedBy");
      const otherFields = other.fields || {};
      const otherStatus = otherFields.status && otherFields.status.name;
      return '<div class="linked-row">'
        + '<div class="linked-direction">' + escapeHtml(label || t("issue.related")) + "</div>"
        + '<a class="linked-key" href="#/issue/' + encodeURIComponent(other.key) + '">' + escapeHtml(other.key) + "</a>"
        + '<div class="linked-summary">' + escapeHtml(otherFields.summary || "") + "</div>"
        + statusBadge(otherStatus)
        + "</div>";
    }).filter(Boolean).join("");

    const visibleComments = state.issue.commentsExpanded ? comments : comments.slice(0, COMMENT_LIMIT);
    const commentRows = visibleComments.map(function (comment) {
      const author = comment.author || {};
      const name = author.displayName || author.name || t("issue.anonymous");
      const avatar = safeUrl(author.avatarUrls && (author.avatarUrls["48x48"] || author.avatarUrls["24x24"]));
      const originalBody = commentBodyHtml(comment);
      const body = translatedBodies[comment.id] || originalBody;
      const initial = escapeHtml(String(name).slice(0, 1).toUpperCase());
      return '<article class="comment">'
        + '<div class="comment-head">'
        + (avatar ? '<img class="avatar" src="' + escapeHtml(avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="avatar avatar-fallback">' + initial + "</span>")
        + '<div><div class="comment-author">' + escapeHtml(name) + '</div><div class="comment-date">' + escapeHtml(I18N.formatDateTime(comment.created)) + "</div></div>"
        + "</div>"
        + '<div class="comment-body">' + body + "</div>"
        + "</article>";
    }).join("");

    const commentsPanel = '<section class="content-panel"><h2>' + escapeHtml(t("issue.comments"))
      + (comments.length ? ' <span class="count">' + formatNumber(comments.length) + "</span>" : "") + "</h2>"
      + (state.issue.commentsError ? '<div class="notice notice-warning">' + escapeHtml(state.issue.commentsError) + "</div>" : "")
      + (comments.length
        ? '<div class="comments-list">' + commentRows + "</div>"
          + (comments.length > COMMENT_LIMIT
            ? '<div class="panel-actions"><button class="btn btn-ghost" type="button" data-action="' + (state.issue.commentsExpanded ? "collapse-comments" : "expand-comments") + '">'
              + escapeHtml(state.issue.commentsExpanded ? t("issue.showLess") : t("issue.showAll", { count: formatNumber(comments.length) })) + "</button></div>"
            : "")
        : '<p class="muted">' + escapeHtml(t("issue.noComments")) + "</p>")
      + "</section>";

    const visibleAttachments = state.issue.attachmentsExpanded ? attachments : attachments.slice(0, ATTACHMENT_LIMIT);
    const attachmentRows = visibleAttachments.map(function (attachment) {
      const href = "https://bugs.mojang.com/api/issue-attachment-get?attachmentId=" + encodeURIComponent(attachment.id);
      return '<a class="attachment-row" href="' + href + '" target="_blank" rel="noopener noreferrer">'
        + '<span class="attachment-name">' + escapeHtml(attachment.filename || "attachment") + "</span>"
        + '<span class="attachment-meta">' + escapeHtml(formatBytes(attachment.size)) + " · " + escapeHtml(I18N.formatDate(attachment.created)) + "</span>"
        + "</a>";
    }).join("");

    const attachmentsPanel = '<section class="panel"><h2>' + escapeHtml(t("issue.attachments"))
      + (attachments.length ? ' <span class="count">' + formatNumber(attachments.length) + "</span>" : "") + "</h2>"
      + (attachments.length
        ? '<div class="attachment-list">' + attachmentRows + "</div>"
          + (attachments.length > ATTACHMENT_LIMIT
            ? '<div class="panel-actions"><button class="btn btn-ghost" type="button" data-action="' + (state.issue.attachmentsExpanded ? "collapse-attachments" : "expand-attachments") + '">'
              + escapeHtml(state.issue.attachmentsExpanded ? t("issue.showLess") : t("issue.showAll", { count: formatNumber(attachments.length) })) + "</button></div>"
            : "")
        : '<p class="muted">' + escapeHtml(t("issue.noAttachments")) + "</p>")
      + "</section>";

    const linksPanel = '<section class="panel"><h2>' + escapeHtml(t("issue.links")) + "</h2>"
      + (links.length ? '<div class="linked-list">' + linkRows + "</div>" : '<p class="muted">' + escapeHtml(t("issue.noLinks")) + "</p>")
      + "</section>";

    const environmentPanel = environmentHtml
      ? '<section class="panel"><h2>' + escapeHtml(t("issue.environment")) + '</h2><div class="issue-description">' + environmentHtml + "</div></section>"
      : "";

    const translationButton = (function () {
      if (translation && translation.loading) {
        return '<button class="btn btn-ghost btn-small translate-btn" type="button" data-action="translate-issue" disabled>' + escapeHtml(t("translate.loading")) + "</button>";
      }
      if (translation && translation.summary) {
        return '<button class="btn btn-ghost btn-small translate-btn" type="button" data-action="translate-issue">'
          + escapeHtml(translation.showing ? t("translate.original") : t("translate.translation")) + "</button>";
      }
      if (translationSource !== state.lang && reportLang !== "unknown") {
        return '<button class="btn btn-ghost btn-small translate-btn" type="button" data-action="translate-issue">'
          + escapeHtml(t("translate.issueAction")) + "</button>";
      }
      return "";
    })();

    return '<div class="issue-head">'
      + '<div class="issue-key-line"><span class="issue-key">' + escapeHtml(issue.key) + "</span>"
      + typeBadge(fields.issuetype && fields.issuetype.name) + statusBadge(status) + resolutionBadge(resolution) + reportLanguageBadge(reportLang)
      + translationButton
      + '<a class="btn btn-ghost btn-small" href="' + OFFICIAL_BROWSE + encodeURIComponent(issue.key) + '" target="_blank" rel="noopener noreferrer">'
      + escapeHtml(t("issue.openMojira")) + ' <span aria-hidden="true">↗</span></a></div>'
      + "<h1>" + escapeHtml(summaryText) + (showingTranslation ? ' <span class="translation-badge">' + escapeHtml(t("translate.translation")) + "</span>" : "") + "</h1>"
      + '<p class="issue-original-note">' + escapeHtml(showingTranslation ? t("translate.note") : t("issue.originalLanguage")) + "</p>"
      + (translation && translation.error ? '<div class="notice notice-warning">' + escapeHtml(t("translate.error")) + "</div>" : "")
      + "</div>"
      + '<div class="issue-layout">'
      + '<div class="issue-main-column">'
      + '<section class="content-panel"><h2>' + escapeHtml(t("issue.description")) + "</h2>"
      + '<div class="issue-description">' + (descriptionToShow || '<p class="muted">' + escapeHtml(t("issue.noDescription")) + "</p>") + "</div></section>"
      + commentsPanel
      + "</div>"
      + '<aside class="issue-sidebar">'
      + '<section class="panel"><h2>' + escapeHtml(t("issue.details")) + "</h2>" + details + "</section>"
      + linksPanel
      + attachmentsPanel
      + environmentPanel
      + "</aside></div>";
  }

  function normalizeTranslationSource(code) {
    if (!code || code === "unknown" || code === "other") return "en";
    return code;
  }

  function commentBodyHtml(comment) {
    if (typeof comment.renderedBody === "string" && comment.renderedBody.trim()) {
      return ADF.sanitizeHtml(comment.renderedBody);
    }
    return ADF.renderRichValue(comment.body);
  }

  function collectTranslatableTextNodes(root, target) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("code, pre, script, style, textarea, [data-no-translate], .adf-media")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) target.push(walker.currentNode);
  }

  function findIssueRow(key) {
    return Array.from(document.querySelectorAll("[data-issue-key]")).find(function (element) {
      return element.getAttribute("data-issue-key") === key;
    }) || null;
  }

  function updateSummaryRow(key) {
    const row = findIssueRow(key);
    if (!row) return;
    const translation = state.translations[key];
    if (!translation || !translation.summary) return;
    const summaryElement = row.querySelector(".issue-summary");
    if (summaryElement) {
      summaryElement.textContent = translation.summary.showing ? translation.summary.translated : translation.summary.original;
    }
    const button = row.querySelector('[data-action="translate-summary"]');
    if (button) {
      button.disabled = false;
      button.textContent = translation.summary.showing ? t("translate.original") : t("translate.translation");
      button.setAttribute("aria-label", button.textContent + " " + key);
    }
  }

  async function handleTranslateSummary(key) {
    const existing = state.translations[key];
    if (existing && existing.summary) {
      existing.summary.showing = !existing.summary.showing;
      updateSummaryRow(key);
      return;
    }

    const row = findIssueRow(key);
    if (!row) return;
    const summaryElement = row.querySelector(".issue-summary");
    const button = row.querySelector('[data-action="translate-summary"]');
    const original = summaryElement ? summaryElement.textContent : "";
    if (!original.trim()) return;

    const source = normalizeTranslationSource(API.detectReportLanguage(original));
    const target = state.lang;
    if (source === target) return;

    if (button) {
      button.disabled = true;
      button.textContent = t("translate.loading");
    }

    try {
      const translations = await API.translateTexts([original], source, target);
      state.translations[key] = {
        summary: {
          original: original,
          translated: translations[0],
          showing: true,
          source: source,
          target: target
        }
      };
      updateSummaryRow(key);
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = t("translate.action");
        button.title = t("translate.error");
      }
    }
  }

  async function handleTranslateIssue() {
    const issue = state.issue.data;
    if (!issue) return;

    const existing = state.issue.translation;
    if (existing && existing.loading) return;
    if (existing && existing.summary) {
      existing.showing = !existing.showing;
      if (state.translations[issue.key] && state.translations[issue.key].summary) {
        state.translations[issue.key].summary.showing = existing.showing;
      }
      updateSummaryRow(issue.key);
      renderIssueContent();
      return;
    }

    state.issue.translation = { loading: true, showing: false, error: null };
    renderIssueContent();

    try {
      const fields = issue.fields || {};
      const summary = fields.summary || issue.key;
      const descriptionHtml = ADF.renderDescription(issue);
      const comments = state.issue.comments || [];
      const commentsForTranslation = comments.slice(0, COMMENT_LIMIT);
      const source = normalizeTranslationSource(API.detectReportLanguage(summary + " " + (ADF.textFromAdf(fields.description) || "")));
      const target = state.lang;

      const descriptionContainer = document.createElement("div");
      descriptionContainer.innerHTML = descriptionHtml;
      const commentContainers = commentsForTranslation.map(function (comment) {
        const container = document.createElement("div");
        container.innerHTML = commentBodyHtml(comment);
        return container;
      });

      const nodes = [];
      collectTranslatableTextNodes(descriptionContainer, nodes);
      commentContainers.forEach(function (container) {
        collectTranslatableTextNodes(container, nodes);
      });

      // Bound the number of model calls for very long issues.
      const limitedNodes = nodes.slice(0, 100);
      const texts = limitedNodes.map(function (node) { return node.nodeValue; });
      const translatedTexts = texts.length ? await API.translateTexts(texts, source, target) : [];
      limitedNodes.forEach(function (node, index) {
        if (translatedTexts[index] !== undefined) node.nodeValue = translatedTexts[index];
      });

      const summaryTranslations = await API.translateTexts([summary], source, target);
      const translatedCommentBodies = {};
      commentsForTranslation.forEach(function (comment, index) {
        translatedCommentBodies[comment.id] = commentContainers[index].innerHTML;
      });

      state.issue.translation = {
        loading: false,
        showing: true,
        error: null,
        source: source,
        target: target,
        summary: { original: summary, translated: summaryTranslations[0] || summary },
        description: { original: descriptionHtml, translated: descriptionContainer.innerHTML },
        commentBodies: translatedCommentBodies
      };
      state.translations[issue.key] = {
        summary: {
          original: summary,
          translated: summaryTranslations[0] || summary,
          showing: true,
          source: source,
          target: target
        }
      };
      updateSummaryRow(issue.key);
      renderIssueContent();
    } catch (error) {
      state.issue.translation = {
        loading: false,
        showing: false,
        error: (error && error.message) || t("translate.error")
      };
      renderIssueContent();
    }
  }

  function plainValue(value) {
    if (value === null || value === undefined || value === "") return "—";
    if (Array.isArray(value)) return value.map(plainValue).join(", ");
    if (typeof value === "object") {
      if (value.value !== undefined) return plainValue(value.value);
      if (value.name !== undefined) return plainValue(value.name);
      if (value.displayName !== undefined) return plainValue(value.displayName);
      return "—";
    }
    return String(value);
  }

  function openIssue(key) {
    state.nav.fromList = true;
    location.hash = "#/issue/" + encodeURIComponent(key);
  }

  function handleAction(action, element) {
    if (!action) return;
    if (action === "retry-issues") {
      loadIssues();
    } else if (action === "retry-stats") {
      loadStats();
    } else if (action === "retry-issue") {
      if (state.route.name === "issue") loadIssue(state.route.key);
    } else if (action === "back-to-issues") {
      if (state.nav.fromList) history.back();
      else location.hash = "#/issues";
    } else if (action === "reset-filters") {
      resetFilters();
    } else if (action === "expand-comments") {
      state.issue.commentsExpanded = true;
      renderIssueContent();
    } else if (action === "collapse-comments") {
      state.issue.commentsExpanded = false;
      renderIssueContent();
    } else if (action === "expand-attachments") {
      state.issue.attachmentsExpanded = true;
      renderIssueContent();
    } else if (action === "collapse-attachments") {
      state.issue.attachmentsExpanded = false;
      renderIssueContent();
    } else if (action === "translate-summary") {
      const key = element && element.getAttribute("data-key");
      if (key) handleTranslateSummary(key);
    } else if (action === "translate-issue") {
      handleTranslateIssue();
    }
  }

  function handlePage(action) {
    const list = state.list;
    const isSearch = list.mode === "search";
    const canNext = isSearch ? !list.isLast : (!list.isLast && (list.page < 8 || Boolean(list.nextPageToken)));
    if (action === "prev" && list.page > 0) {
      list.page -= 1;
      loadIssues();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (action === "next" && canNext) {
      list.page += 1;
      loadIssues();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function renderCurrentView() {
    if (state.route.name === "stats") {
      document.title = t("stats.title") + " · " + t("brand.title");
      renderStatsShell();
    } else if (state.route.name === "issue") {
      document.title = state.route.key + " · " + t("brand.title");
      renderIssueShell(state.route.key);
    } else {
      document.title = t("nav.issues") + " · " + t("brand.title");
      renderIssuesShell();
    }
  }

  function onHashChange() {
    const next = parseHash();
    const previousName = state.route.name;
    state.route = next;

    if (next.name !== "issue") state.nav.fromList = false;
    if (next.name === "issue" && previousName === "issue") state.nav.fromList = false;
    if (next.name === "issue" && state.issue.key !== next.key) resetIssue(next.key);
    if (next.name === "issues") {
      const changed = applyHashToState();
      if (changed) resetList();
    }

    window.scrollTo({ top: 0, behavior: "auto" });
    renderHeader();
    renderCurrentView();

    if (previousName === "issue" && next.name !== "issue") {
      /* The list view restores its in-memory page when returning. */
    }
  }

  function init() {
    state.lang = I18N.applyLanguage(I18N.detectLanguage());
    document.documentElement.lang = I18N.htmlLang(state.lang);
    state.route = parseHash();
    if (!location.hash) {
      history.replaceState(null, "", "#/issues");
      state.route = parseHash();
    }
    applyHashToState();

    const app = document.getElementById("app");
    if (app) {
      app.addEventListener("click", function (event) {
        const actionElement = event.target.closest("[data-action]");
        if (actionElement) {
          handleAction(actionElement.getAttribute("data-action"), actionElement);
          return;
        }
        const issueRow = event.target.closest("[data-issue-key]");
        if (issueRow) {
          openIssue(issueRow.getAttribute("data-issue-key"));
          return;
        }
        const pageButton = event.target.closest("[data-page-action]");
        if (pageButton) handlePage(pageButton.getAttribute("data-page-action"));
      });
      app.addEventListener("keydown", function (event) {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.target.closest("button, a, input, select, textarea")) return;
        const issueRow = event.target.closest("[data-issue-key]");
        if (!issueRow) return;
        event.preventDefault();
        openIssue(issueRow.getAttribute("data-issue-key"));
      });
    }

    window.addEventListener("hashchange", onHashChange);
    renderHeader();
    renderFooter();
    renderCurrentView();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
