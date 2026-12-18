import argparse
import sys
import threading
import webbrowser

from . import __version__
from .gitdata import GitError
from .server import serve


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="git-insight",
        description="Open an interactive web dashboard for a Git repository: "
                    "commit graph, branches, worktrees, status and statistics.")
    ap.add_argument("path", nargs="?", default=".", help="path inside a Git repository (default: .)")
    ap.add_argument("-p", "--port", type=int, default=7420, help="port to listen on (default: 7420)")
    ap.add_argument("--host", default="127.0.0.1", help="interface to bind (default: 127.0.0.1)")
    ap.add_argument("-n", "--max-commits", type=int, default=3000,
                    help="newest commits to load (default: 3000)")
    ap.add_argument("--no-browser", action="store_true", help="do not open a browser")
    ap.add_argument("-V", "--version", action="version", version="git-insight " + __version__)
    args = ap.parse_args(argv)

    try:
        repo, httpd = serve(args.path, args.host, args.port, args.max_commits)
    except (GitError, OSError) as e:
        print("git-insight: %s" % e, file=sys.stderr)
        return 1

    url = "http://%s:%d/" % ("localhost" if args.host in ("127.0.0.1", "0.0.0.0") else args.host,
                             httpd.server_address[1])
    print("git-insight %s" % __version__)
    print("  repo : %s" % repo.root)
    print("  open : %s" % url)
    print("  (Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
