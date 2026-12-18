# git-insight

[![CI](https://github.com/coDey1410/git-insight/actions/workflows/ci.yml/badge.svg)](https://github.com/coDey1410/git-insight/actions/workflows/ci.yml)

An interactive web dashboard for **any Git repository**. Run one command inside a repo — from VS Code, JetBrains, Xcode, or a plain terminal — and a page opens in your browser showing your commits, status, branches and worktrees as real graphs, plus A-to-Z statistics.

No dependencies: Python 3.9+ and `git`. Works offline. Read-only — it never changes your repo.

## Features

**Overview**
- Current branch, HEAD, upstream ahead/behind, totals at a glance
- Live working-tree status: staged, unstaged, untracked and conflicted files
- Recent commits, a mini branch map and a 26-week activity calendar

**Commit graph**
- Every branch in its own coloured lane, curved fork and merge edges, branch / tag / remote / HEAD labels
- Drag to pan, Ctrl/⌘ + wheel or the +/− buttons to zoom
- Click any commit for the full message, author, parents, branches that contain it, and changed files with +/− bars
- Filter by text, author, or branch / tag (highlights only commits reachable from it)

**Branches & worktrees**
- Force-directed map: the default branch in the centre, each branch linked with its ahead/behind count, remote branches linked to what tracks them, worktrees attached to the branch they have checked out (with their uncommitted-change count)
- Drag nodes, pan, zoom, toggle remotes / worktrees / merged branches
- Branch and worktree tables (upstream, merged state, locked / prunable worktrees)

**Statistics**
- Commits, merges, contributors, lines added / removed, net lines, average commit size
- Commits over time (daily / weekly / monthly by repo age), weekday × hour heatmap, by weekday, by hour
- Lines added vs removed per month
- Top contributors (commits, share, lines, first/last commit)
- Most-changed files, files by type, conventional-commit types (feat, fix, docs…)
- Active days, longest and current streak, busiest day, biggest commit, repo age, `.git` size
- Tags, stashes, remotes and config

**Live** — the page refreshes on its own when you commit, switch branches, stage files or add a worktree. Light and dark themes.

## Install

```bash
pipx install git-insight       # recommended
# or
pip install git-insight
```

From a clone of this repo, without installing:

```bash
python3 -m git_insight /path/to/repo
```

If you use `pip install --user` with macOS's built-in Python, the command lands in `~/Library/Python/3.9/bin`. Add it to your PATH once:

```bash
echo 'export PATH="$HOME/Library/Python/3.9/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
```

Because the command is named `git-insight`, Git also picks it up as a subcommand: `git insight` works too.

## Use

```bash
cd path/to/your/repo
git-insight
```

Options:

| Option | Meaning |
| --- | --- |
| `path` | Any folder inside a repo (default: current folder) |
| `-p, --port` | Port (default 7420; the next free one is used if busy) |
| `-n, --max-commits` | Newest commits to load (default 3000) |
| `--no-browser` | Don't open a browser automatically |
| `--host` | Interface to bind (default 127.0.0.1) |

## How it works

`git_insight/gitdata.py` runs read-only `git` commands (`log`, `for-each-ref`, `status --porcelain=v2`, `worktree list --porcelain`, …) and turns them into JSON. `git_insight/server.py` serves that JSON at `/api/*` plus the single-page app in `git_insight/web/` (vanilla JS + hand-drawn SVG, no external libraries). Data is cached and rebuilt only when refs, HEAD, worktrees or stashes change.

The server listens on `127.0.0.1` only and rejects requests with a foreign `Host` header.

## Development

```bash
python3 -m unittest
```

See [CHANGELOG.md](CHANGELOG.md) for changes and [RELEASING.md](RELEASING.md) for how releases are published.

## License

MIT
