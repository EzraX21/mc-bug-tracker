#!/usr/bin/env python3
"""Serve the static app locally and provide a /api/stats endpoint.

The production site uses a Cloudflare Pages Function for /api/stats. This
small server mirrors that endpoint so local development has the same shape.
"""

import concurrent.futures
import datetime
import http.server
import json
import os
import socketserver
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
PORT = int(os.environ.get("PORT", "8000"))

MIRROR_BASE = "https://mojira.dev/api/v1/issues"
PROJECT = "MC"
USER_AGENT = "Mozilla/5.0 (compatible; MCBugTracker/1.0; +https://github.com/EzraX21/mc-bug-tracker)"

RESOLUTIONS = [
    "Unresolved",
    "Fixed",
    "Duplicate",
    "Invalid",
    "Incomplete",
    "Works As Intended",
    "Won't Fix",
    "Awaiting Response",
    "Cannot Reproduce",
]
STATUSES = ["Open", "Resolved", "Reopened", "Closed"]
CONFIRMATIONS = ["Unconfirmed", "Confirmed", "Plausible", "Community Consensus", "Ready to Implement"]


def mirror_url(params):
    query = {"project": PROJECT, "limit": "1"}
    query.update(params or {})
    return MIRROR_BASE + "?" + urllib.parse.urlencode(query)


def fetch_mirror(params):
    request = urllib.request.Request(
        mirror_url(params),
        headers={"Accept": "application/json", "User-Agent": USER_AGENT},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        data = json.loads(response.read().decode("utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("total_count"), int):
        raise ValueError("Mirror response did not include total_count")
    return data


def fetch_count(value, param_name):
    try:
        data = fetch_mirror({param_name: value})
        return value, data["total_count"]
    except Exception:
        return value, None


def build_stats():
    total_data = fetch_mirror({})
    results = {"resolution": {}, "status": {}, "confirmation": {}}
    errors = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        jobs = []
        for group, values in (
            ("resolution", RESOLUTIONS),
            ("status", STATUSES),
            ("confirmation", CONFIRMATIONS),
        ):
            for value in values:
                jobs.append((group, value, executor.submit(fetch_count, value, group)))

        for group, value, future in jobs:
            _, count = future.result()
            if isinstance(count, int):
                results[group][value] = count
            else:
                errors.append(f"{group}:{value}")

    issues = total_data.get("issues") or []
    return {
        "ok": True,
        "fetchedAt": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
        "total": total_data["total_count"],
        "resolutions": results["resolution"],
        "statuses": results["status"],
        "confirmations": results["confirmation"],
        "latestKey": issues[0].get("key") if issues else None,
        "errors": errors,
    }


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC, **kwargs)

    def do_GET(self):
        if urllib.parse.urlparse(self.path).path == "/api/stats":
            try:
                payload = build_stats()
                status = 200
            except Exception as error:
                payload = {"ok": False, "error": str(error)}
                status = 502
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    with Server(("127.0.0.1", PORT), Handler) as httpd:
        print(f"Serving public/ at http://127.0.0.1:{PORT}")
        print("Press Ctrl+C to stop.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopping.")


if __name__ == "__main__":
    main()
