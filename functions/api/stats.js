const MIRROR_BASE = "https://mojira.dev/api/v1/issues";
const PROJECT = "MC";
const USER_AGENT = "Mozilla/5.0 (compatible; MCBugTracker/1.0; +https://github.com/EzraX21/mc-bug-tracker)";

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

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*"
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: BASE_HEADERS });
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
  const response = await fetch(mirrorUrl(params), {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    cf: { cacheTtl: 0, cacheEverything: false }
  });
  if (!response.ok) {
    throw new Error("Mirror request failed with HTTP " + response.status);
  }
  const data = await response.json();
  if (!data || typeof data.total_count !== "number") {
    throw new Error("Mirror response did not include total_count");
  }
  return data;
}

async function fetchCounts(values, paramName) {
  const results = await Promise.all(values.map(async (value) => {
    try {
      const data = await fetchMirror({ [paramName]: value });
      return { value, count: data.total_count };
    } catch (error) {
      return { value, error: error instanceof Error ? error.message : String(error) };
    }
  }));

  const counts = {};
  const errors = [];
  for (const result of results) {
    if (typeof result.count === "number") counts[result.value] = result.count;
    else errors.push(`${paramName}:${result.value}`);
  }
  return { counts, errors };
}

export async function onRequestGet() {
  try {
    const totalData = await fetchMirror({});
    const [resolutions, statuses, confirmations] = await Promise.all([
      fetchCounts(RESOLUTIONS, "resolution"),
      fetchCounts(STATUSES, "status"),
      fetchCounts(CONFIRMATIONS, "confirmation")
    ]);

    return jsonResponse({
      ok: true,
      fetchedAt: new Date().toISOString(),
      total: totalData.total_count,
      resolutions: resolutions.counts,
      statuses: statuses.counts,
      confirmations: confirmations.counts,
      latestKey: totalData.issues && totalData.issues[0] ? totalData.issues[0].key : null,
      errors: resolutions.errors.concat(statuses.errors, confirmations.errors)
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : "Unknown error"
    }, 502);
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
