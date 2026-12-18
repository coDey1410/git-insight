import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.request

from git_insight.gitdata import Repo, classify_refs, compute_stats, parse_refs, _rename_target
from git_insight.server import serve


def sh(cwd, *args, env=None):
    e = dict(os.environ, GIT_AUTHOR_NAME="Ada", GIT_AUTHOR_EMAIL="ada@example.com",
             GIT_COMMITTER_NAME="Ada", GIT_COMMITTER_EMAIL="ada@example.com")
    if env:
        e.update(env)
    subprocess.run(["git"] + list(args), cwd=cwd, check=True, env=e,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def write(path, text):
    with open(path, "w") as f:
        f.write(text)


class RepoFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.root = os.path.join(cls.tmp, "demo")
        os.makedirs(cls.root)
        r = cls.root
        sh(r, "init", "-q", "-b", "main")
        write(os.path.join(r, "a.py"), "print(1)\n")
        sh(r, "add", ".")
        sh(r, "commit", "-q", "-m", "feat: first")
        sh(r, "checkout", "-q", "-b", "feature")
        write(os.path.join(r, "b.js"), "x\ny\n")
        sh(r, "add", ".")
        sh(r, "commit", "-q", "-m", "fix: second", env={"GIT_AUTHOR_NAME": "Bob", "GIT_AUTHOR_EMAIL": "bob@example.com"})
        sh(r, "checkout", "-q", "main")
        write(os.path.join(r, "a.py"), "print(2)\nprint(3)\n")
        sh(r, "commit", "-q", "-am", "chore: third")
        sh(r, "merge", "-q", "--no-ff", "-m", "Merge feature", "feature")
        sh(r, "tag", "-a", "v1.0", "-m", "release")
        sh(r, "branch", "wip")
        cls.wt = os.path.join(cls.tmp, "demo-wt")
        sh(r, "worktree", "add", "-q", cls.wt, "wip")
        write(os.path.join(cls.wt, "new.txt"), "hello\n")
        # dirty main worktree: one staged, one modified, one untracked
        write(os.path.join(r, "staged.md"), "s\n")
        sh(r, "add", "staged.md")
        write(os.path.join(r, "a.py"), "changed\n")
        write(os.path.join(r, "untracked file.txt"), "u\n")
        cls.repo = Repo(r)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)


class TestGitData(RepoFixture):
    def test_commits_and_graph(self):
        commits = self.repo.commits()
        self.assertEqual(len(commits), 4)
        merge = commits[0]
        self.assertEqual(merge["subject"], "Merge feature")
        self.assertEqual(len(merge["parents"]), 2)
        types = {r["type"] for r in merge["refs"]}
        self.assertIn("head", types)
        self.assertIn("tag", types)
        first = [c for c in commits if c["subject"] == "feat: first"][0]
        self.assertEqual(first["added"], 1)
        self.assertEqual(first["files"][0]["path"], "a.py")

    def test_status(self):
        st = self.repo.status()
        self.assertEqual(st["branch"], "main")
        self.assertEqual([f["path"] for f in st["staged"]], ["staged.md"])
        self.assertEqual([f["path"] for f in st["unstaged"]], ["a.py"])
        self.assertIn("untracked file.txt", [f["path"] for f in st["untracked"]])
        self.assertFalse(st["clean"])

    def test_branches(self):
        b = self.repo.branches()
        self.assertEqual(b["default"], "main")
        by = {x["name"]: x for x in b["items"]}
        self.assertTrue(by["main"]["current"])
        self.assertTrue(by["feature"]["merged"])
        self.assertEqual(by["feature"]["ahead"], 0)
        self.assertEqual(by["main"]["ahead"], 0)

    def test_worktrees(self):
        wts = self.repo.worktrees()
        self.assertEqual(len(wts), 2)
        self.assertTrue(wts[0]["main"])
        other = wts[1]
        self.assertEqual(other["branch"], "wip")
        self.assertEqual(other["changes"], 1)

    def test_tags_and_detail(self):
        tags = self.repo.tags()
        self.assertEqual(tags[0]["name"], "v1.0")
        self.assertTrue(tags[0]["annotated"])
        head = self.repo.head()["sha"]
        d = self.repo.commit_detail(head)
        self.assertEqual(d["hash"], head)
        self.assertEqual(len(d["parents"]), 2)
        self.assertIn("b.js", [f["path"] for f in d["files"]])
        with self.assertRaises(Exception):
            self.repo.commit_detail("not-a-sha; rm -rf /")

    def test_stats(self):
        commits = self.repo.commits()
        b = self.repo.branches()
        classify_refs(commits, {x["name"] for x in b["items"]})
        s = compute_stats(self.repo, commits, b, self.repo.tags(), self.repo.stashes(), self.repo.worktrees())
        t = s["totals"]
        self.assertEqual(t["commits"], 4)
        self.assertEqual(t["merges"], 1)
        self.assertEqual(t["contributors"], 2)
        self.assertEqual(sum(sum(r) for r in s["heatmap"]), 4)
        kinds = {k["type"]: k["commits"] for k in s["commitTypes"]}
        self.assertEqual(kinds["feat"], 1)
        self.assertEqual(kinds["fix"], 1)

    def test_server(self):
        repo, httpd = serve(self.root, port=7590)
        th = threading.Thread(target=httpd.serve_forever, daemon=True)
        th.start()
        try:
            port = httpd.server_address[1]
            data = json.load(urllib.request.urlopen("http://127.0.0.1:%d/api/all" % port))
            self.assertEqual(data["summary"]["name"], "demo")
            self.assertEqual(len(data["graph"]), 4)
            html = urllib.request.urlopen("http://127.0.0.1:%d/" % port).read()
            self.assertIn(b"git-insight", html)
            with self.assertRaises(urllib.error.HTTPError):
                urllib.request.urlopen("http://127.0.0.1:%d/../server.py" % port)
            req = urllib.request.Request("http://127.0.0.1:%d/api/all" % port, headers={"Host": "evil.com"})
            with self.assertRaises(urllib.error.HTTPError):
                urllib.request.urlopen(req)
        finally:
            httpd.shutdown()
            httpd.server_close()


class TestHelpers(unittest.TestCase):
    def test_parse_refs(self):
        refs = parse_refs("HEAD -> main, origin/main, tag: v1, origin/HEAD")
        self.assertEqual([r["type"] for r in refs], ["head", "branch", "maybe-remote", "tag"])

    def test_rename(self):
        self.assertEqual(_rename_target("src/{a.py => b.py}"), "src/b.py")
        self.assertEqual(_rename_target("old.txt => new.txt"), "new.txt")


if __name__ == "__main__":
    unittest.main()
