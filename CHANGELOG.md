# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-19

First public release.

### Added
- `git-insight` command (also runs as `git insight`) that serves a local web dashboard for any Git repository.
- **Overview**: current branch, HEAD, upstream ahead/behind, live working-tree status (staged, unstaged, untracked, conflicted), recent commits, mini branch map and a 26-week activity calendar.
- **Commit graph**: coloured branch lanes with curved fork/merge edges, branch / tag / remote / HEAD labels, pan and zoom, commit details with changed files, and filters by text, author and branch or tag.
- **Branches & worktrees map**: force-directed graph of branches around the default branch with ahead/behind counts, remote tracking links, and worktrees with their uncommitted-change counts; branch and worktree tables.
- **Statistics**: commits over time, weekday × hour heatmap, lines added vs removed, contributors, most-changed files, file types, conventional-commit types, streaks, busiest day, biggest commit, repo age and size, tags, stashes and remotes.
- Live refresh when the repository changes, light and dark themes.
- Zero dependencies: Python 3.9+ and Git only; binds to 127.0.0.1 and rejects foreign `Host` headers.
