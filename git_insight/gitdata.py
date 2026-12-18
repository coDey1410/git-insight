"""Read-only access to a Git repository, returned as plain Python data.

Every function here runs `git` as a subprocess (never through a shell) and
only uses commands that do not change the repository.
"""

import collections
import datetime
import hashlib
import os
import re
import subprocess

US = "\x1f"  # field separator
RS = "\x1e"  # record separator

SHA_RE = re.compile(r"^[0-9a-fA-F]{4,64}$")
CONVENTIONAL_RE = re.compile(r"^(\w+)(\([^)]*\))?!?:\s")


class GitError(Exception):
    pass


class Repo:
    def __init__(self, path="."):
        path = os.path.abspath(path)
        try:
            top = self._run(path, ["rev-parse", "--show-toplevel"]).strip()
        except GitError:
            raise GitError("Not a Git repository: %s" % path)
        self.root = top
        self.git_dir = os.path.abspath(
            os.path.join(top, self.git("rev-parse", "--git-dir").strip()))
        self.common_dir = os.path.abspath(
            os.path.join(top, self.git("rev-parse", "--git-common-dir").strip()))

    # ------------------------------------------------------------------ util
    @staticmethod
    def _run(cwd, args, check=True):
        cmd = ["git", "-c", "core.quotepath=false", "-c", "color.ui=never"] + list(args)
        env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", LC_ALL="C")
        try:
            proc = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, env=env)
        except FileNotFoundError:
            raise GitError("git is not installed or not on PATH")
        if check and proc.returncode != 0:
            raise GitError(proc.stderr.decode("utf-8", "replace").strip()
                           or "git %s failed" % " ".join(args))
        return proc.stdout.decode("utf-8", "replace")

    def git(self, *args, check=True, cwd=None):
        return self._run(cwd or self.root, args, check=check)

    @property
    def name(self):
        return os.path.basename(self.root)

    def fingerprint(self):
        """Changes whenever a ref, HEAD, the index or a worktree changes."""
        parts = [
            self.git("for-each-ref", "--format=%(refname) %(objectname)", check=False),
            self.git("rev-parse", "HEAD", check=False),
            self.git("symbolic-ref", "-q", "HEAD", check=False),
            self.git("worktree", "list", "--porcelain", check=False),
            self.git("stash", "list", "--format=%H", check=False),
        ]
        return hashlib.sha1("\n".join(parts).encode()).hexdigest()

    # --------------------------------------------------------------- commits
    def head(self):
        sha = self.git("rev-parse", "--verify", "-q", "HEAD", check=False).strip()
        branch = self.git("symbolic-ref", "-q", "--short", "HEAD", check=False).strip()
        return {"sha": sha or None, "branch": branch or None, "detached": bool(sha) and not branch}

    def commits(self, max_count=3000, with_stats=True):
        fmt = RS + US.join(["%H", "%P", "%an", "%ae", "%at", "%cn", "%ct", "%s", "%D"])
        args = ["log", "--branches", "--remotes", "--tags", "--date-order",
                "-n", str(max_count), "--format=" + fmt]
        if with_stats:
            args += ["--numstat", "-M"]
        # HEAD may be unborn (empty repo) or detached; add it only if valid.
        if self.head()["sha"]:
            args.append("HEAD")
        out = self.git(*args, check=False)
        result = []
        for chunk in out.split(RS):
            if not chunk.strip():
                continue
            lines = chunk.split("\n")
            f = lines[0].split(US)
            if len(f) < 9:
                continue
            added = removed = 0
            files = []
            for line in lines[1:]:
                if not line.strip():
                    continue
                p = line.split("\t", 2)
                if len(p) != 3:
                    continue
                a = int(p[0]) if p[0].isdigit() else 0
                r = int(p[1]) if p[1].isdigit() else 0
                added += a
                removed += r
                files.append({"path": _rename_target(p[2]), "added": a, "removed": r,
                              "binary": p[0] == "-"})
            result.append({
                "hash": f[0],
                "parents": f[1].split() if f[1] else [],
                "author": f[2], "email": f[3], "time": int(f[4] or 0),
                "committer": f[5], "ctime": int(f[6] or 0),
                "subject": f[7],
                "refs": parse_refs(f[8]),
                "added": added, "removed": removed, "files": files,
            })
        return result

    def commit_detail(self, sha):
        if not SHA_RE.match(sha or ""):
            raise GitError("Invalid commit id")
        fmt = US.join(["%H", "%P", "%an", "%ae", "%at", "%cn", "%ce", "%ct", "%D", "%B"])
        out = self.git("show", "-s", "--format=" + fmt, sha)
        f = out.split(US, 9)
        full, parents = f[0], f[1].split()
        if parents:
            base = [parents[0], full]
            num = self.git("diff", "--numstat", "-M", *base)
            names = self.git("diff", "--name-status", "-M", *base)
        else:
            num = self.git("diff-tree", "--root", "-r", "--numstat", "-M", "--no-commit-id", full)
            names = self.git("diff-tree", "--root", "-r", "--name-status", "-M", "--no-commit-id", full)
        statuses = {}
        for line in names.splitlines():
            p = line.split("\t")
            if len(p) >= 2:
                statuses[p[-1]] = p[0][:1]
        files = []
        for line in num.splitlines():
            p = line.split("\t", 2)
            if len(p) != 3:
                continue
            path = _rename_target(p[2])
            files.append({"path": path, "added": int(p[0]) if p[0].isdigit() else 0,
                          "removed": int(p[1]) if p[1].isdigit() else 0,
                          "binary": p[0] == "-", "status": statuses.get(path, "M")})
        contained = self.git("branch", "-a", "--contains", full, "--format=%(refname:short)",
                             check=False).split()
        return {
            "hash": full, "parents": parents,
            "author": f[2], "email": f[3], "time": int(f[4]),
            "committer": f[5], "committerEmail": f[6], "ctime": int(f[7]),
            "refs": parse_refs(f[8]), "message": f[9].strip(),
            "files": files, "branches": contained,
            "added": sum(x["added"] for x in files),
            "removed": sum(x["removed"] for x in files),
        }

    # -------------------------------------------------------------- branches
    def default_branch(self, locals_):
        ref = self.git("symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD", check=False).strip()
        if ref.startswith("origin/") and ref[7:] in locals_:
            return ref[7:]
        for name in ("main", "master", "trunk", "develop"):
            if name in locals_:
                return name
        head = self.head()["branch"]
        if head:
            return head
        return sorted(locals_)[0] if locals_ else None

    def branches(self):
        fmt = US.join(["%(refname)", "%(refname:short)", "%(objectname)", "%(upstream:short)",
                       "%(upstream:track,nobracket)", "%(committerdate:unix)",
                       "%(authorname)", "%(subject)", "%(HEAD)", "%(symref)"])
        out = self.git("for-each-ref", "--format=" + fmt, "refs/heads", "refs/remotes")
        items = []
        for line in out.splitlines():
            f = line.split(US)
            if len(f) < 10 or f[9]:  # skip symbolic refs such as origin/HEAD
                continue
            remote = f[0].startswith("refs/remotes/")
            ahead = behind = 0
            gone = "gone" in f[4]
            m = re.search(r"ahead (\d+)", f[4])
            if m:
                ahead = int(m.group(1))
            m = re.search(r"behind (\d+)", f[4])
            if m:
                behind = int(m.group(1))
            items.append({
                "name": f[1], "ref": f[0], "sha": f[2], "remote": remote,
                "upstream": f[3] or None, "upstreamAhead": ahead, "upstreamBehind": behind,
                "upstreamGone": gone, "time": int(f[5] or 0), "author": f[6],
                "subject": f[7], "current": f[8] == "*",
            })
        locals_ = {b["name"] for b in items if not b["remote"]}
        default = self.default_branch(locals_)
        default_sha = next((b["sha"] for b in items if b["name"] == default and not b["remote"]), None)
        for b in items:
            b["default"] = (b["name"] == default and not b["remote"])
            b["ahead"] = b["behind"] = 0
            b["mergeBase"] = None
            b["merged"] = False
            if default_sha and not b["default"]:
                counts = self.git("rev-list", "--left-right", "--count",
                                  "%s...%s" % (default_sha, b["sha"]), check=False).split()
                if len(counts) == 2:
                    b["behind"], b["ahead"] = int(counts[0]), int(counts[1])
                b["mergeBase"] = self.git("merge-base", default_sha, b["sha"], check=False).strip() or None
                b["merged"] = b["ahead"] == 0
        return {"default": default, "items": items}

    # ------------------------------------------------------------- worktrees
    def worktrees(self):
        out = self.git("worktree", "list", "--porcelain", check=False)
        result = []
        for block in out.strip().split("\n\n"):
            if not block.strip():
                continue
            wt = {"path": None, "head": None, "branch": None, "detached": False,
                  "bare": False, "locked": False, "prunable": False}
            for line in block.splitlines():
                key, _, val = line.partition(" ")
                if key == "worktree":
                    wt["path"] = val
                elif key == "HEAD":
                    wt["head"] = val
                elif key == "branch":
                    wt["branch"] = val[len("refs/heads/"):] if val.startswith("refs/heads/") else val
                elif key == "detached":
                    wt["detached"] = True
                elif key == "bare":
                    wt["bare"] = True
                elif key == "locked":
                    wt["locked"] = val or True
                elif key == "prunable":
                    wt["prunable"] = val or True
            wt["main"] = not result
            wt["current"] = bool(wt["path"]) and os.path.realpath(wt["path"]) == os.path.realpath(self.root)
            wt["exists"] = bool(wt["path"]) and os.path.isdir(wt["path"])
            wt["changes"] = None
            if wt["exists"] and not wt["bare"]:
                st = self._run(wt["path"], ["status", "--porcelain"], check=False)
                wt["changes"] = len([l for l in st.splitlines() if l.strip()])
            result.append(wt)
        return result

    # ---------------------------------------------------------------- status
    def status(self):
        out = self.git("status", "--porcelain=v2", "--branch", "--untracked-files=all", check=False)
        st = {"branch": None, "oid": None, "upstream": None, "ahead": 0, "behind": 0,
              "staged": [], "unstaged": [], "untracked": [], "conflicted": []}
        for line in out.splitlines():
            if line.startswith("# branch.oid "):
                v = line[13:]
                st["oid"] = None if v == "(initial)" else v
            elif line.startswith("# branch.head "):
                v = line[14:]
                st["branch"] = None if v == "(detached)" else v
            elif line.startswith("# branch.upstream "):
                st["upstream"] = line[18:]
            elif line.startswith("# branch.ab "):
                m = re.match(r"# branch\.ab \+(\d+) -(\d+)", line)
                if m:
                    st["ahead"], st["behind"] = int(m.group(1)), int(m.group(2))
            elif line.startswith("1 "):
                p = line.split(" ", 8)
                _add_change(st, p[1], p[8])
            elif line.startswith("2 "):
                p = line.split(" ", 9)
                path, _, orig = p[9].partition("\t")
                _add_change(st, p[1], path, orig)
            elif line.startswith("u "):
                p = line.split(" ", 10)
                st["conflicted"].append({"path": p[10], "code": p[1]})
            elif line.startswith("? "):
                st["untracked"].append({"path": line[2:], "code": "?"})
        st["clean"] = not (st["staged"] or st["unstaged"] or st["untracked"] or st["conflicted"])
        return st

    # ------------------------------------------------------------- the rest
    def tags(self):
        fmt = US.join(["%(refname:short)", "%(objectname)", "%(*objectname)", "%(objecttype)",
                       "%(creatordate:unix)", "%(subject)", "%(taggername)"])
        out = self.git("for-each-ref", "--sort=-creatordate", "--format=" + fmt, "refs/tags", check=False)
        tags = []
        for line in out.splitlines():
            f = line.split(US)
            if len(f) < 7:
                continue
            tags.append({"name": f[0], "commit": f[2] or f[1], "annotated": f[3] == "tag",
                         "time": int(f[4] or 0), "subject": f[5], "tagger": f[6]})
        return tags

    def stashes(self):
        out = self.git("stash", "list", "--format=" + US.join(["%gd", "%H", "%ct", "%gs"]), check=False)
        res = []
        for line in out.splitlines():
            f = line.split(US)
            if len(f) == 4:
                res.append({"ref": f[0], "hash": f[1], "time": int(f[2] or 0), "message": f[3]})
        return res

    def remotes(self):
        out = self.git("remote", "-v", check=False)
        rem = collections.OrderedDict()
        for line in out.splitlines():
            p = line.split()
            if len(p) >= 3:
                r = rem.setdefault(p[0], {"name": p[0], "fetch": None, "push": None})
                r["fetch" if "fetch" in p[2] else "push"] = _strip_credentials(p[1])
        return list(rem.values())

    def config_summary(self):
        def get(key):
            return self.git("config", "--get", key, check=False).strip() or None
        return {"userName": get("user.name"), "userEmail": get("user.email"),
                "gitVersion": self.git("--version").strip().replace("git version ", "")}

    def tracked_files(self):
        out = self.git("ls-files", "-z", check=False)
        return [p for p in out.split("\0") if p]

    def repo_size(self):
        out = self.git("count-objects", "-v", check=False)
        vals = {}
        for line in out.splitlines():
            k, _, v = line.partition(":")
            vals[k.strip()] = v.strip()
        kib = int(vals.get("size", 0) or 0) + int(vals.get("size-pack", 0) or 0)
        return {"bytes": kib * 1024,
                "objects": int(vals.get("count", 0) or 0) + int(vals.get("in-pack", 0) or 0),
                "packs": int(vals.get("packs", 0) or 0)}


# ---------------------------------------------------------------------- helpers
def parse_refs(decor):
    refs = []
    for part in [p.strip() for p in decor.split(",") if p.strip()]:
        if part.startswith("HEAD -> "):
            refs.append({"type": "head", "name": "HEAD"})
            refs.append({"type": "branch", "name": part[8:]})
        elif part == "HEAD":
            refs.append({"type": "head", "name": "HEAD"})
        elif part.startswith("tag: "):
            refs.append({"type": "tag", "name": part[5:]})
        elif part.endswith("/HEAD"):
            continue
        elif "/" in part and not part.startswith("refs/"):
            # Could be a remote branch (origin/x) or a local branch named a/b.
            refs.append({"type": "maybe-remote", "name": part})
        else:
            refs.append({"type": "branch", "name": part})
    return refs


def _rename_target(path):
    """numstat renames look like 'a/{old => new}/c' or 'old => new'."""
    if " => " not in path:
        return path
    m = re.match(r"^(.*)\{(.*) => (.*)\}(.*)$", path)
    if m:
        return (m.group(1) + m.group(3) + m.group(4)).replace("//", "/")
    return path.split(" => ", 1)[1]


def _add_change(st, xy, path, orig=None):
    x, y = xy[0], xy[1]
    if x != ".":
        st["staged"].append({"path": path, "code": x, "from": orig})
    if y != ".":
        st["unstaged"].append({"path": path, "code": y, "from": orig})


def _strip_credentials(url):
    return re.sub(r"(https?://)[^/@]+@", r"\1", url)


def _local_day(ts):
    return datetime.datetime.fromtimestamp(ts).date()


def classify_refs(commits, branch_names):
    """Resolve 'maybe-remote' decorations using the real list of local branches."""
    for c in commits:
        for r in c["refs"]:
            if r["type"] == "maybe-remote":
                r["type"] = "branch" if r["name"] in branch_names else "remote"
    return commits


# ------------------------------------------------------------------------ stats
EXT_LANG = {
    "py": "Python", "js": "JavaScript", "mjs": "JavaScript", "cjs": "JavaScript", "jsx": "JavaScript",
    "ts": "TypeScript", "tsx": "TypeScript", "java": "Java", "kt": "Kotlin", "go": "Go",
    "rs": "Rust", "rb": "Ruby", "php": "PHP", "c": "C", "h": "C/C++ header", "cc": "C++",
    "cpp": "C++", "hpp": "C++", "cs": "C#", "swift": "Swift", "m": "Objective-C", "scala": "Scala",
    "sh": "Shell", "bash": "Shell", "zsh": "Shell", "html": "HTML", "htm": "HTML", "css": "CSS",
    "scss": "SCSS", "less": "Less", "vue": "Vue", "svelte": "Svelte", "md": "Markdown",
    "rst": "reStructuredText", "txt": "Text", "json": "JSON", "yml": "YAML", "yaml": "YAML",
    "toml": "TOML", "xml": "XML", "sql": "SQL", "dart": "Dart", "lua": "Lua", "r": "R",
    "ipynb": "Jupyter", "dockerfile": "Docker", "png": "Images", "jpg": "Images", "jpeg": "Images",
    "gif": "Images", "svg": "SVG", "ico": "Images", "webp": "Images", "lock": "Lockfiles",
}


def file_kind(path):
    base = os.path.basename(path).lower()
    if base == "dockerfile":
        return "Docker"
    if base in ("makefile", "gnumakefile"):
        return "Makefile"
    if "." not in base.strip("."):
        return "Other"
    ext = base.rsplit(".", 1)[1]
    return EXT_LANG.get(ext, "." + ext)


def compute_stats(repo, commits, branches, tags, stashes, worktrees):
    now = datetime.datetime.now()
    n = len(commits)
    contributors = {}
    by_day = collections.Counter()
    by_month = collections.Counter()
    heat = [[0] * 24 for _ in range(7)]
    by_hour = [0] * 24
    by_weekday = [0] * 7
    churn = {}
    kinds = collections.Counter()
    lines_month = collections.defaultdict(lambda: [0, 0])
    merges = 0
    total_added = total_removed = 0
    subject_len = 0
    biggest = None

    for c in commits:
        dt = datetime.datetime.fromtimestamp(c["time"])
        key = c["email"].lower() or c["author"]
        p = contributors.get(key)
        if not p:
            p = contributors[key] = {"name": c["author"], "email": c["email"], "commits": 0,
                                     "added": 0, "removed": 0, "first": c["time"], "last": c["time"]}
        p["commits"] += 1
        p["added"] += c["added"]
        p["removed"] += c["removed"]
        p["first"] = min(p["first"], c["time"])
        if c["time"] >= p["last"]:
            p["last"] = c["time"]
            p["name"] = c["author"]
        by_day[dt.date().isoformat()] += 1
        by_month[dt.strftime("%Y-%m")] += 1
        heat[dt.weekday()][dt.hour] += 1
        by_hour[dt.hour] += 1
        by_weekday[dt.weekday()] += 1
        lm = lines_month[dt.strftime("%Y-%m")]
        lm[0] += c["added"]
        lm[1] += c["removed"]
        if len(c["parents"]) > 1:
            merges += 1
        total_added += c["added"]
        total_removed += c["removed"]
        subject_len += len(c["subject"])
        size = c["added"] + c["removed"]
        if biggest is None or size > biggest["size"]:
            biggest = {"hash": c["hash"], "subject": c["subject"], "size": size}
        m = CONVENTIONAL_RE.match(c["subject"])
        kinds[m.group(1).lower() if m else "other"] += 1
        for f in c["files"]:
            e = churn.setdefault(f["path"], {"path": f["path"], "commits": 0, "added": 0, "removed": 0})
            e["commits"] += 1
            e["added"] += f["added"]
            e["removed"] += f["removed"]

    days = sorted(by_day)
    longest = current = 0
    if days:
        run = 1
        longest = 1
        prev = datetime.date.fromisoformat(days[0])
        for d in days[1:]:
            d = datetime.date.fromisoformat(d)
            run = run + 1 if (d - prev).days == 1 else 1
            longest = max(longest, run)
            prev = d
        # current streak counts back from today (or yesterday)
        day = now.date()
        if day.isoformat() not in by_day:
            day -= datetime.timedelta(days=1)
        while day.isoformat() in by_day:
            current += 1
            day -= datetime.timedelta(days=1)

    files = repo.tracked_files()
    by_kind = collections.Counter()
    bytes_kind = collections.Counter()
    total_bytes = 0
    for path in files:
        k = file_kind(path)
        by_kind[k] += 1
        try:
            s = os.path.getsize(os.path.join(repo.root, path))
        except OSError:
            s = 0
        bytes_kind[k] += s
        total_bytes += s

    first = min((c["time"] for c in commits), default=None)
    last = max((c["time"] for c in commits), default=None)
    age_days = (now - datetime.datetime.fromtimestamp(first)).days + 1 if first else 0
    busiest = by_day.most_common(1)[0] if by_day else None
    locals_ = [b for b in branches["items"] if not b["remote"]]

    return {
        "totals": {
            "commits": n, "merges": merges, "contributors": len(contributors),
            "linesAdded": total_added, "linesRemoved": total_removed,
            "files": len(files), "workingTreeBytes": total_bytes,
            "localBranches": len(locals_),
            "remoteBranches": len(branches["items"]) - len(locals_),
            "mergedBranches": len([b for b in locals_ if b["merged"] and not b["default"]]),
            "tags": len(tags), "stashes": len(stashes), "worktrees": len(worktrees),
            "activeDays": len(by_day), "ageDays": age_days,
            "firstCommit": first, "lastCommit": last,
            "avgCommitsPerDay": round(n / age_days, 2) if age_days else 0,
            "avgCommitsPerActiveDay": round(n / len(by_day), 2) if by_day else 0,
            "avgLinesPerCommit": round((total_added + total_removed) / n, 1) if n else 0,
            "avgSubjectLength": round(subject_len / n, 1) if n else 0,
            "longestStreak": longest, "currentStreak": current,
            "busiestDay": {"date": busiest[0], "commits": busiest[1]} if busiest else None,
            "biggestCommit": biggest,
        },
        "size": repo.repo_size(),
        "contributors": sorted(contributors.values(), key=lambda p: -p["commits"]),
        "byDay": dict(by_day),
        "byMonth": [{"month": k, "commits": by_month[k]} for k in sorted(by_month)],
        "linesByMonth": [{"month": k, "added": v[0], "removed": v[1]} for k, v in sorted(lines_month.items())],
        "heatmap": heat, "byHour": by_hour, "byWeekday": by_weekday,
        "topFiles": sorted(churn.values(), key=lambda e: (-e["commits"], -(e["added"] + e["removed"])))[:20],
        "fileKinds": [{"kind": k, "files": v, "bytes": bytes_kind[k]} for k, v in by_kind.most_common()],
        "commitTypes": [{"type": k, "commits": v} for k, v in kinds.most_common()],
    }
