const TARGETS = new Set(["zh", "en", "ja", "de", "fr"]);
const MODEL = "@cf/meta/m2m100-1.2b";
const CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_TEXTS = 40;
const MAX_TEXT_LENGTH = 6000;
const MAX_SEGMENT_LENGTH = 1500;

// Segments that must never be translated: code, issue keys, URLs, versions, commands.
const PROTECTED_PATTERNS = [
  /```[\s\S]*?```/g,
  /`[^`\n]*`/g,
  /\bMC-\d+\b/gi,
  /\bhttps?:\/\/[^\s<>"')]+/gi,
  /\b\d{2}w\d{2}[a-z]\b/gi,
  /\b[ab]\d+\.\d+(?:\.\d+)?\b/gi,
  /\b\d+\.\d+(?:\.\d+)?(?:[-+][A-Za-z0-9.-]+)?\b/g,
  /@[pares](?:\[[^\]]*\])?/gi,
  /#[a-z0-9_:-]+/gi,
  /\/(?:[a-z_]+)(?:\s+[^\s.,;:]+)?/gi
];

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

/**
 * Split text into alternating plain / protected segments so that protected
 * parts are re-inserted verbatim and only plain prose is sent to the model.
 */
function segment(text) {
  const source = String(text);
  const ranges = [];

  for (const pattern of PROTECTED_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      if (!match[0]) {
        pattern.lastIndex += 1;
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
      if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
    }
  }

  if (!ranges.length) return [{ text: source, protected: false }];

  ranges.sort(function (a, b) { return a[0] - b[0]; });
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push(range.slice());
    }
  }

  const segments = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: source.slice(cursor, start), protected: false });
    segments.push({ text: source.slice(start, end), protected: true });
    cursor = end;
  }
  if (cursor < source.length) segments.push({ text: source.slice(cursor), protected: false });

  return segments;
}

async function hashKey(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map(function (byte) {
    return byte.toString(16).padStart(2, "0");
  }).join("");
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async function () {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function translateSegment(context, text, source, target) {
  const trimmed = text.trim();
  if (!trimmed) return { text, cached: true };

  const cacheKey = "tr:" + source + ":" + target + ":" + await hashKey(trimmed);
  const cache = context.env.TRANSLATIONS;

  if (cache) {
    const hit = await cache.get(cacheKey);
    if (hit) return { text: text.replace(trimmed, hit), cached: true };
  }

  const result = await context.env.AI.run(MODEL, {
    text: trimmed,
    source_lang: source,
    target_lang: target
  });

  const translated = result && (result.translated_text || result.response || result.text);
  if (!translated || !String(translated).trim()) {
    throw new Error("The translation model returned no text.");
  }

  const output = text.replace(trimmed, String(translated));
  if (cache) {
    await cache.put(cacheKey, String(translated), { expirationTtl: CACHE_TTL_SECONDS });
  }
  return { text: output, cached: false };
}

async function translateOne(context, text, source, target) {
  if (!text || !text.trim()) return { text: text || "", cached: true };
  if (source === target) return { text, cached: true };

  const segments = segment(text);
  const translatable = segments
    .map(function (item, index) { return { item, index }; })
    .filter(function (entry) { return !entry.item.protected && entry.item.text.trim().length > 1; });

  if (!translatable.length) return { text, cached: true };

  const results = await mapWithConcurrency(translatable, 4, function (entry) {
    return translateSegment(context, entry.item.text, source, target);
  });

  const output = segments.map(function (item) { return item.text; });
  translatable.forEach(function (entry, position) {
    output[entry.index] = results[position].text;
  });

  return {
    text: output.join(""),
    cached: results.every(function (item) { return item.cached; })
  };
}

export async function onRequestPost(context) {
  if (!context.env || !context.env.AI) {
    return json({ ok: false, error: "Workers AI binding is not available." }, 503);
  }

  let body;
  try {
    body = await context.request.json();
  } catch (error) {
    return json({ ok: false, error: "Invalid JSON body." }, 400);
  }

  const target = String(body.target || "").toLowerCase();
  const source = String(body.source || "en").toLowerCase();
  const texts = Array.isArray(body.texts) ? body.texts : [body.text];

  if (!TARGETS.has(target)) {
    return json({ ok: false, error: "Unsupported target language." }, 400);
  }
  if (!Array.isArray(texts) || !texts.length) {
    return json({ ok: false, error: "No text to translate." }, 400);
  }
  if (texts.length > MAX_TEXTS) {
    return json({ ok: false, error: "Too many text segments in one request." }, 400);
  }
  if (texts.some(function (text) { return typeof text !== "string" || text.length > MAX_TEXT_LENGTH; })) {
    return json({ ok: false, error: "A text segment is too long." }, 400);
  }

  try {
    const results = await mapWithConcurrency(texts, 3, function (text) {
      return translateOne(context, text, source, target);
    });
    return json({
      ok: true,
      provider: "workers-ai",
      model: MODEL,
      translations: results.map(function (item) { return item.text; }),
      cached: results.map(function (item) { return item.cached; })
    });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 502);
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, accept",
      "cache-control": "no-store"
    }
  });
}
