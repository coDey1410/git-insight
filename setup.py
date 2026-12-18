"""Compatibility shim for old pip/setuptools (e.g. the pip 21 bundled with macOS),
which ignore the [project] table in pyproject.toml. Modern tools read pyproject.toml."""
import re

from setuptools import setup

with open("git_insight/__init__.py") as fh:
    VERSION = re.search(r'__version__ = "([^"]+)"', fh.read()).group(1)

setup(
    name="git-insight",
    version=VERSION,
    python_requires=">=3.9",
    packages=["git_insight", "git_insight.web"],
    package_data={"git_insight": ["web/*"]},
    entry_points={"console_scripts": ["git-insight = git_insight.cli:main"]},
)
