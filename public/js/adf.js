/* global window, document, DOMParser */
(function () {
  "use strict";

  const ALLOWED_TAGS = [
    "p", "br", "strong", "b", "em", "i", "u", "s", "code", "pre", "blockquote",
    "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "a", "img", "hr",
    "table", "thead", "tbody", "tr", "th", "td", "span", "div", "sub", "sup",
    "details", "summary", "del", "ins"
  ];

  const ALLOWED_ATTR = [
    "href", "src", "alt", "title", "class", "target", "rel", "colspan", "rowspan",
    "open", "width", "height"
  ];

  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function sanitizeUrl(value) {
    const url = String(value || "").trim();
    if (!url) return "";
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url) || url.startsWith("/")) return url;
    return "";
  }

  function sanitizeHtml(html) {
    const raw = String(html === null || html === undefined ? "" : html);
    if (!raw) return "";
    if (window.DOMPurify) {
      return window.DOMPurify.sanitize(raw, {
        ALLOWED_TAGS: ALLOWED_TAGS,
        ALLOWED_ATTR: ALLOWED_ATTR,
        FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select"],
        FORBID_ATTR: ["style", "onerror", "onclick", "onload", "onmouseover"],
        ALLOW_DATA_ATTR: false
      });
    }
    // Safe text-only fallback when DOMPurify is unavailable.
    return escapeHtml(raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
  }

  function enhance(root) {
    if (!root) return;
    root.querySelectorAll("a[href]").forEach(function (link) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    });
    root.querySelectorAll("img").forEach(function (image) {
      image.setAttribute("loading", "lazy");
      image.setAttribute("referrerpolicy", "no-referrer");
    });
  }

  function renderText(node) {
    let html = escapeHtml(node.text || "");
    const marks = Array.isArray(node.marks) ? node.marks : [];
    for (const mark of marks) {
      if (!mark || !mark.type) continue;
      if (mark.type === "strong") html = "<strong>" + html + "</strong>";
      else if (mark.type === "em") html = "<em>" + html + "</em>";
      else if (mark.type === "code") html = "<code>" + html + "</code>";
      else if (mark.type === "strike") html = "<s>" + html + "</s>";
      else if (mark.type === "underline") html = "<u>" + html + "</u>";
      else if (mark.type === "link") {
        const href = sanitizeUrl(mark.attrs && mark.attrs.href);
        if (href) html = '<a href="' + escapeHtml(href) + '">' + html + "</a>";
      }
    }
    return html;
  }

  function children(node) {
    return (Array.isArray(node.content) ? node.content : []).map(renderNode).join("");
  }

  function textOf(node) {
    if (!node || typeof node !== "object") return "";
    if (node.type === "text") return node.text || "";
    if (Array.isArray(node.content)) return node.content.map(textOf).join("");
    return "";
  }

  function mediaPlaceholder(node) {
    const content = Array.isArray(node.content) ? node.content : [];
    const media = content.find(function (item) { return item && item.type === "media"; });
    const url = sanitizeUrl(media && media.attrs && media.attrs.url);
    if (url) {
      return '<a class="adf-media" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">[media]</a>';
    }
    return '<span class="adf-media">[media]</span>';
  }

  function renderNode(node) {
    if (!node || typeof node !== "object") return "";
    switch (node.type) {
      case "doc":
        return children(node);
      case "paragraph":
        return "<p>" + children(node) + "</p>";
      case "heading": {
        const level = Math.min(6, Math.max(1, Number(node.attrs && node.attrs.level) || 2));
        return "<h" + level + ">" + children(node) + "</h" + level + ">";
      }
      case "text":
        return renderText(node);
      case "hardBreak":
        return "<br>";
      case "bulletList":
        return "<ul>" + children(node) + "</ul>";
      case "orderedList": {
        const start = Number(node.attrs && node.attrs.order) || 1;
        return '<ol start="' + start + '">' + children(node) + "</ol>";
      }
      case "listItem":
        return "<li>" + children(node) + "</li>";
      case "codeBlock":
        return "<pre><code>" + escapeHtml(textOf(node)) + "</code></pre>";
      case "blockquote":
        return "<blockquote>" + children(node) + "</blockquote>";
      case "rule":
        return "<hr>";
      case "table":
        return '<div class="adf-table-wrap"><table>' + children(node) + "</table></div>";
      case "tableRow":
        return "<tr>" + children(node) + "</tr>";
      case "tableHeader":
        return "<th>" + children(node) + "</th>";
      case "tableCell":
        return "<td>" + children(node) + "</td>";
      case "panel":
        return '<div class="adf-panel">' + children(node) + "</div>";
      case "expand": {
        const title = escapeHtml((node.attrs && node.attrs.title) || "");
        return "<details><summary>" + title + "</summary>" + children(node) + "</details>";
      }
      case "mediaSingle":
      case "mediaGroup":
      case "media":
        return mediaPlaceholder(node);
      case "inlineCard":
      case "blockCard": {
        const url = sanitizeUrl(node.attrs && node.attrs.url);
        const label = escapeHtml(url || textOf(node) || "[card]");
        if (url) return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>";
        return label;
      }
      case "mention":
        return '<span class="adf-mention">@' + escapeHtml((node.attrs && (node.attrs.text || node.attrs.id)) || "user") + "</span>";
      case "emoji":
        return "<span>" + escapeHtml((node.attrs && (node.attrs.text || node.attrs.shortName)) || "") + "</span>";
      case "status":
        return '<span class="adf-status">' + escapeHtml((node.attrs && node.attrs.text) || "") + "</span>";
      case "date": {
        const timestamp = Number(node.attrs && node.attrs.timestamp);
        if (!Number.isFinite(timestamp)) return "";
        try {
          return "<span>" + escapeHtml(new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(timestamp))) + "</span>";
        } catch (error) {
          return "<span>" + escapeHtml(String(timestamp)) + "</span>";
        }
      }
      case "taskList":
        return '<ul class="adf-task-list">' + children(node) + "</ul>";
      case "taskItem": {
        const done = node.attrs && node.attrs.state === "DONE";
        return "<li>" + (done ? "☑ " : "☐ ") + children(node) + "</li>";
      }
      case "decisionList":
        return '<div class="adf-decision-list">' + children(node) + "</div>";
      case "decisionItem":
        return '<div class="adf-decision">' + children(node) + "</div>";
      case "placeholder":
        return '<span class="muted">' + escapeHtml((node.attrs && node.attrs.text) || "") + "</span>";
      default:
        return children(node);
    }
  }

  function renderDescription(issue) {
    const rendered = issue && issue.renderedFields && issue.renderedFields.description;
    if (typeof rendered === "string" && rendered.trim()) return sanitizeHtml(rendered);
    const adf = issue && issue.fields && issue.fields.description;
    if (adf && typeof adf === "object") return sanitizeHtml(renderNode(adf));
    if (typeof adf === "string" && adf.trim()) return sanitizeHtml(adf);
    return "";
  }

  function renderRichValue(value) {
    if (value === null || value === undefined || value === "") return "";
    if (typeof value === "string") {
      return sanitizeHtml("<p>" + escapeHtml(value).replace(/\n/g, "<br>") + "</p>");
    }
    if (Array.isArray(value)) return value.map(renderRichValue).join("");
    if (typeof value === "object") {
      if (value.type === "doc" || Array.isArray(value.content)) return sanitizeHtml(renderNode(value));
      const text = value.value || value.name || value.displayName || value.text;
      if (text) return sanitizeHtml("<p>" + escapeHtml(text) + "</p>");
    }
    return "";
  }

  function textFromAdf(node) {
    if (!node) return "";
    if (typeof node === "string") return node;
    if (typeof node !== "object") return "";
    if (node.type === "text") return node.text || "";
    const parts = [];
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        const text = textFromAdf(child);
        if (text) parts.push(text);
      }
    }
    const blockTypes = ["paragraph", "heading", "listItem", "blockquote", "codeBlock", "tableCell", "tableHeader", "panel", "expand", "decisionItem", "taskItem"];
    if (blockTypes.includes(node.type)) return parts.join(" ") + "\n";
    return parts.join(" ");
  }

  function htmlToText(html) {
    const raw = String(html || "");
    if (!raw) return "";
    if (typeof DOMParser !== "undefined") {
      const doc = new DOMParser().parseFromString(raw, "text/html");
      return (doc.body && doc.body.textContent) || "";
    }
    return raw.replace(/<[^>]*>/g, " ");
  }

  window.MCADF = {
    escapeHtml,
    sanitizeUrl,
    sanitizeHtml,
    enhance,
    renderNode,
    renderDescription,
    renderRichValue,
    textFromAdf,
    htmlToText
  };
})();
