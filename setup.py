"""Compatibility shim so older pip versions (e.g. the pip 21 bundled with macOS) install correctly."""
from setuptools import setup

setup(
    name="git-insight",
    version="0.1.0",
    description="Interactive web dashboard for any Git repo: commit graph, branches, worktrees, status and statistics",
    python_requires=">=3.9",
    packages=["git_insight"],
    package_data={"git_insight": ["web/*"]},
    entry_points={"console_scripts": ["git-insight = git_insight.cli:main"]},
)
