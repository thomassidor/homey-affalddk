"""Keep one GitHub issue, labelled "upstream", in step with what is left to port from upstream.

Usage:  python -I scripts/upstream_watch.py <path-to-affalddk-checkout> [--dry-run]

Run by .github/workflows/upstream-watch.yml. Needs the gh CLI, and origin's main and v* branches
fetched. --dry-run prints what it would do to the issues and changes nothing.

What counts as handled is the synced commit in lib/affalddk/data/upstream.json:

  on main             Done. An open issue with nothing else left is closed.
  on a release branch (v*) with a commit in the last 30 days
                      Not reported anew. An issue that is already open stays open until main has the
                      sync, because the sync can be run before the porting by hand is finished.
  in a closed issue   Not reported again, with one exception: commits that were synced on a release
                      branch which then was deleted or went quiet without reaching main. To know
                      them, the closed issue's text gets a hidden note while the branch is active.
"""
import json
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves it out
from upstream_changes import MARKER, ROOT, Commit, bullet, commits_since, git, link, render  # noqa: E402

LABEL = 'upstream'
TITLE = 'Upstream changes to evaluate'
ACTIVE_DAYS = 30
BOX = re.compile(r'^- \[([ xX])\] .*?/commit/([0-9a-f]{40})\)', re.M)
WAITING = re.compile(r'\n*<!-- upstream-watch: on (\S+), not on main: ([0-9a-f ]+) -->')


class Issue(NamedTuple):
    number: int
    open: bool
    body: str

    @property
    def listed(self) -> set[str]:
        """Commits with a checkbox: the ones this issue asks to evaluate."""
        return {sha for _, sha in BOX.findall(self.body)}

    @property
    def ticked(self) -> set[str]:
        return {sha for tick, sha in BOX.findall(self.body) if tick != ' '}

    @property
    def waiting(self) -> dict[str, str]:
        return {sha: branch for branch, shas in WAITING.findall(self.body) for sha in shas.split()}


class GitHub:
    """The repository's upstream issues, through the gh CLI."""

    def __init__(self, dry_run: bool = False):
        self.dry_run = dry_run

    def _gh(self, *args: str, body: str | None = None) -> str:
        return subprocess.run(['gh', *args], input=body, stdout=subprocess.PIPE, text=True, check=True).stdout

    def _write(self, *args: str, body: str) -> None:
        if self.dry_run:
            print(f'--- would run: gh {" ".join(args)}\n{body}')
        else:
            self._gh(*args, '--body-file', '-', body=body)

    def issues(self) -> list[Issue]:
        found = json.loads(self._gh('issue', 'list', '--label', LABEL, '--state', 'all', '--limit', '1000',
                                    '--json', 'number,state,body'))
        return [Issue(i['number'], i['state'] == 'OPEN', i['body'].replace('\r\n', '\n')) for i in found]

    def create(self, body: str) -> None:
        if not self.dry_run:
            self._gh('label', 'create', LABEL, '--force', '--color', '0e8a16',
                     '--description', 'Changes in briis/affalddk to evaluate')
        self._write('issue', 'create', '--title', TITLE, '--label', LABEL, body=body)

    def edit(self, number: int, body: str) -> None:
        self._write('issue', 'edit', str(number), body=body)

    def comment(self, number: int, body: str) -> None:
        self._write('issue', 'comment', str(number), body=body)

    def close(self, number: int, comment: str) -> None:
        self.comment(number, comment)
        if not self.dry_run:
            self._gh('issue', 'close', str(number))


def synced_commit(repo: Path, ref: str) -> str | None:
    try:
        return json.loads(git(repo, 'show', f'{ref}:{MARKER}'))['commit']
    except (subprocess.CalledProcessError, ValueError, KeyError):
        return None


def on_release_branches(repo: Path, src: Path, base: str, now: float) -> dict[str, str]:
    """Upstream commits synced on an active release branch but not on main: sha -> branch."""
    out: dict[str, str] = {}
    refs = git(repo, 'for-each-ref', '--format=%(refname:lstrip=3) %(committerdate:unix)', 'refs/remotes/origin/v*')
    for line in refs.splitlines():
        branch, committed = line.split()
        if not re.match(r'v\d', branch) or now - int(committed) > ACTIVE_DAYS * 86400:
            continue
        synced = synced_commit(repo, f'origin/{branch}')
        try:
            # Only what upstream's main branch has: HEAD is what the report compares with.
            git(src, 'merge-base', '--is-ancestor', synced or '', 'HEAD')
        except subprocess.CalledProcessError:
            print(f'{branch}: synced commit {synced} is not in upstream, branch not counted')
            continue
        for sha in git(src, 'rev-list', f'{base}..{synced}').split():
            out.setdefault(sha, branch)
    return out


def with_waiting(body: str, waiting: dict[str, str]) -> str:
    """The issue text with the hidden note about commits that are only on a release branch."""
    body = WAITING.sub('', body).rstrip('\n') + '\n'
    for branch in sorted(set(waiting.values())):
        shas = ' '.join(sorted(sha for sha, b in waiting.items() if b == branch))
        body += f'\n<!-- upstream-watch: on {branch}, not on main: {shas} -->\n'
    return body


def watch(repo: Path, src: Path, github: GitHub, now: float) -> str:
    """Bring the issues up to date. Returns what was done, in Markdown."""
    base = synced_commit(repo, 'origin/main')
    if not base:
        raise SystemExit(f'No synced commit in {MARKER} on origin/main')
    head = git(src, 'rev-parse', 'HEAD').strip()
    commits = commits_since(src, base)
    relevant = [c for c in commits if c.kind != 'ignored']

    issues = sorted(github.issues(), key=lambda i: i.number, reverse=True)
    opened = [i for i in issues if i.open]
    last_closed: dict[str, Issue] = {}  # commit -> the newest closed issue that asked about it
    for issue in reversed(issues):
        if not issue.open:
            last_closed.update(dict.fromkeys(issue.listed, issue))

    if not relevant:
        for issue in opened:
            github.close(issue.number, f'Nothing left to evaluate: `main` is synced with upstream up to {link(base)}'
                         + ('.' if base == head else ', and nothing after it affects this app.'))
        return (render(base, head, commits)
                + ''.join(f'\nClosed #{i.number}: nothing left to evaluate.\n' for i in opened))

    current = opened[0] if opened else None
    asked = current.listed if current else set()
    on_branch = on_release_branches(repo, src, base, now)
    waiting: dict[str, str] = {}    # synced on an active release branch
    evaluated: dict[str, int] = {}  # in a closed issue, and not lost with a release branch
    notes: dict[str, str] = {}
    todo: list[Commit] = []
    for c in relevant:
        last = last_closed.get(c.sha)
        if c.sha in on_branch:
            waiting[c.sha] = on_branch[c.sha]
            continue
        if last and c.sha in last.waiting:
            notes[c.sha] = f'was synced on `{last.waiting[c.sha]}` (#{last.number}), but never reached main'
        elif last and c.sha not in asked:
            evaluated[c.sha] = last.number
            continue
        todo.append(c)

    # Remember on the closed issues what is only on a release branch, in case the branch is dropped.
    for issue in {last_closed[sha] for sha in waiting if sha in last_closed and sha not in asked}:
        known = issue.waiting | {sha: b for sha, b in waiting.items() if last_closed.get(sha) == issue}
        if known != issue.waiting:
            github.edit(issue.number, with_waiting(issue.body, known))

    body = with_waiting(render(base, head, commits, ticked=current.ticked if current else set(),
                               waiting=waiting, evaluated=evaluated, notes=notes), waiting)
    if current:
        if body.strip() == current.body.strip():
            return f'{body}\n#{current.number} is up to date.\n'
        github.edit(current.number, body)
        new = [c for c in todo if c.sha not in asked]
        if new:
            github.comment(current.number, '\n'.join(['New upstream commits:', '', *[bullet(c) for c in new]]) + '\n')
        return f'{body}\nUpdated #{current.number}, {len(new)} new to evaluate.\n'
    if todo:
        github.create(body)
        return f'{body}\nOpened a new issue.\n'
    return f'{body}\nNothing new to evaluate, no issue opened.\n'


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--dry-run']
    if len(args) != 1:
        sys.exit(__doc__)
    print(watch(ROOT, Path(args[0]), GitHub('--dry-run' in sys.argv), time.time()))
