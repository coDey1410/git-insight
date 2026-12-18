# Releasing git-insight

## One-time setup

1. **Create the GitHub repo** (public) and push:
   ```bash
   git remote add origin https://github.com/coDey1410/git-insight.git
   git push -u origin main
   ```
2. **Fill in the project URLs** in `pyproject.toml` (the commented `[project.urls]` block) and, optionally, an `authors = [{ name = "..." }]` line. Commit and push.
3. **Check the name on PyPI.** `git-insight` is unused, but a project named `gitinsight` exists and PyPI may refuse names that differ only by punctuation. If the first upload is rejected, rename the `name` field (e.g. `git-insight-web`) — the command can stay `git-insight`.
4. **Register a Trusted Publisher on PyPI** (no API tokens needed):
   - Sign in at <https://pypi.org> (enable 2FA).
   - Go to *Your account → Publishing → Add a new pending publisher*.
   - PyPI project name: `git-insight` · Owner: `coDey1410` · Repository: `git-insight` · Workflow: `release.yml` · Environment: `pypi`.
5. **Create the `pypi` environment on GitHub**: repo *Settings → Environments → New environment → `pypi`*. Optionally add yourself as a required reviewer so every upload waits for your click.

## Each release

1. Update `__version__` in `git_insight/__init__.py`.
2. Move the `## [Unreleased]` notes in `CHANGELOG.md` under a new `## [x.y.z] - YYYY-MM-DD` heading.
3. Commit, tag and push:
   ```bash
   git commit -am "Release vX.Y.Z"
   git tag vX.Y.Z
   git push origin main --tags
   ```
4. The **Release** workflow checks the tag matches the version, runs the tests, builds, uploads to PyPI and creates a GitHub release with the changelog notes.

Users then install with:
```bash
pipx install git-insight      # or: pip install git-insight
```

## Test a build locally

```bash
python3 -m venv /tmp/gi-venv && /tmp/gi-venv/bin/pip install build twine
/tmp/gi-venv/bin/python -m build
/tmp/gi-venv/bin/twine check --strict dist/*
```
