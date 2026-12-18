"""Local HTTP server: JSON API over gitdata.Repo plus the static web app."""

import json
import mimetypes
import os
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__
from .gitdata import GitError, Repo, classify_refs, compute_stats

WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}


class Snapshot:
    """Caches the expensive data and rebuilds it only when the repo changes."""

    def __init__(self, repo, max_commits):
        self.repo = repo
        self.max_commits = max_commits
        self.lock = threading.Lock()
        self.fp = None
        self.data = None

    def get(self):
        fp = self.repo.fingerprint()
        with self.lock:
            if self.data is None or fp != self.fp:
                self.data = self._build()
                self.fp = fp
            return self.data

    def _build(self):
        r = self.repo
        t0 = time.time()
        branches = r.branches()
        names = {b["name"] for b in branches["items"] if not b["remote"]}
        commits = classify_refs(r.commits(self.max_commits), names)
        tags = r.tags()
        stashes = r.stashes()
        worktrees = r.worktrees()
        stats = compute_stats(r, commits, branches, tags, stashes, worktrees)
        graph = [{k: c[k] for k in ("hash", "parents", "author", "email", "time",
                                    "subject", "refs", "added", "removed")} for c in commits]
        return {
            "summary": {
                "name": r.name, "root": r.root, "head": r.head(),
                "remotes": r.remotes(), "config": r.config_summary(),
                "truncated": len(commits) >= self.max_commits,
                "maxCommits": self.max_commits, "version": __version__,
                "builtIn": round(time.time() - t0, 3),
            },
            "graph": graph, "branches": branches, "worktrees": worktrees,
            "tags": tags, "stashes": stashes, "stats": stats,
        }


def make_handler(repo, snapshot):
    class Handler(BaseHTTPRequestHandler):
        server_version = "git-insight/" + __version__

        def log_message(self, fmt, *args):  # keep the terminal quiet
            pass

        def _send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, obj, code=200):
            self._send(code, json.dumps(obj).encode(), "application/json; charset=utf-8")

        def do_GET(self):
            host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
            if host not in ALLOWED_HOSTS:  # blocks DNS-rebinding from other sites
                return self._json({"error": "forbidden host"}, 403)
            path = urllib.parse.urlparse(self.path).path
            try:
                if path.startswith("/api/"):
                    return self._api(path[5:])
                return self._static(path)
            except GitError as e:
                return self._json({"error": str(e)}, 400)
            except Exception as e:  # pragma: no cover - surfaced to the UI
                return self._json({"error": "internal error: %s" % e}, 500)

        def _api(self, name):
            if name == "fingerprint":
                return self._json({"fp": repo.fingerprint()})
            if name == "status":
                return self._json(repo.status())
            if name.startswith("commit/"):
                return self._json(repo.commit_detail(name[7:]))
            snap = snapshot.get()
            if name == "all":
                out = dict(snap)
                out["status"] = repo.status()
                out["fp"] = snapshot.fp
                return self._json(out)
            mapping = {"summary": "summary", "graph": "graph", "branches": "branches",
                       "worktrees": "worktrees", "stats": "stats", "tags": "tags",
                       "stashes": "stashes"}
            if name in mapping:
                return self._json(snap[mapping[name]])
            return self._json({"error": "unknown endpoint"}, 404)

        def _static(self, path):
            if path in ("", "/"):
                path = "/index.html"
            full = os.path.realpath(os.path.join(WEB_DIR, path.lstrip("/")))
            if not full.startswith(os.path.realpath(WEB_DIR) + os.sep) or not os.path.isfile(full):
                return self._send(404, b"Not found", "text/plain")
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype.endswith("javascript"):
                ctype += "; charset=utf-8"
            with open(full, "rb") as fh:
                self._send(200, fh.read(), ctype)

    return Handler


def serve(path=".", host="127.0.0.1", port=7420, max_commits=3000):
    repo = Repo(path)
    snapshot = Snapshot(repo, max_commits)
    handler = make_handler(repo, snapshot)
    last_err = None
    for p in range(port, port + 20):
        try:
            httpd = ThreadingHTTPServer((host, p), handler)
            httpd.daemon_threads = True
            return repo, httpd
        except OSError as e:
            last_err = e
    raise OSError("No free port from %d to %d: %s" % (port, port + 19, last_err))
