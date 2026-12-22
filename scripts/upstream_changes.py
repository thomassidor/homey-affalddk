"""List upstream commits since the last sync, triaged by what they mean for this port.

Usage:  python -I scripts/upstream_changes.py <path-to-affalddk-checkout> [--out FILE]

Reads the synced commit from lib/affalddk/data/upstream.json and prints a Markdown
report of newer upstream commits (git only, no upstream code is run):

  provider  pyaffalddk code: port by hand
  data      fraction names, municipalities, i18n, icons, fixtures: re-run sync_upstream.py
  ignored   Home Assistant integration, CI, docs

Exit code 0 = something to look at, 3 = nothing relevant (only ignored commits or none).
The weekly .github/workflows/upstream-watch.yml turns the report into an issue, with upstream_watch.py.
"""
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import NamedTuple

ROOT = Path(__file__).resolve().parent.parent
MARKER = 'lib/affalddk/data/upstream.json'
UPSTREAM = 'https://github.com/briis/affalddk'
COMP = 'custom_components/affalddk/'
LIB = COMP + 'pyaffalddk/'
DATA_FILES = {LIB + 'const.py', LIB + 'municipalities.py', LIB + 'supported_items.json'}
DATA_DIRS = (COMP + 'i18n/', COMP + 'images/', 'tests/data/')


class Commit(NamedTuple):
    sha: str
    date: str
    subject: str
    kind: str
    touched: str


def git(src: Path, *args: str) -> str:
    return subprocess.run(['git', '-C', str(src), *args], capture_output=True, text=True, check=True).stdout


def kind(path: str) -> str:
    if path in DATA_FILES or path.startswith(DATA_DIRS):
        return 'data'
    if path.startswith(LIB) and path.endswith('.py'):
        return 'provider'
    return 'ignored'


def safe(subject: str) -> str:
    """Upstream text goes into an issue here: link PR refs upstream, don't ping anyone."""
    subject = re.sub(r'#(\d+)', rf'[#\1]({UPSTREAM}/pull/\1)', subject)
    return subject.replace('@', '@​').replace('<', '&lt;')


def commits_since(src: Path, base: str) -> list[Commit]:
    """Upstream commits after base, oldest first, without merges."""
    log = git(src, 'log', '--reverse', '--no-merges', '--format=%x00%H%x09%cs%x09%s', '--name-only', f'{base}..HEAD')
    out = []
    for entry in filter(None, log.split('\0')):
        header, *files = [l for l in entry.splitlines() if l]
        sha, date, subject = header.split('\t', 2)
        kinds = {kind(f) for f in files} or {'ignored'}
        k = 'provider' if 'provider' in kinds else 'data' if 'data' in kinds else 'ignored'
        touched = ', '.join(f'`{f.removeprefix(LIB).removeprefix(COMP)}`' for f in files if kind(f) == k)
        out.append(Commit(sha, date, subject, k, touched if k != 'ignored' else ''))
    return out


def link(sha: str) -> str:
    return f'[{sha[:7]}]({UPSTREAM}/commit/{sha})'


def bullet(c: Commit, box: str = '', note: str = '') -> str:
    return (f'- {box}{c.date} {link(c.sha)} {safe(c.subject)}'
            + (f' ({c.touched})' if c.touched else '') + (f' - {note}' if note else ''))


def render(base: str, head: str, commits: list[Commit], *, ticked=frozenset(),
           waiting: dict[str, str] | None = None, evaluated: dict[str, int] | None = None,
           notes: dict[str, str] | None = None) -> str:
    """The Markdown report. The keyword arguments are upstream_watch.py's: ticked commits, commits
    synced on a release branch (sha -> branch), commits evaluated in a closed issue (sha -> number)."""
    waiting, evaluated, notes = waiting or {}, evaluated or {}, notes or {}
    if base == head:
        return f'No new upstream commits since the last sync ({link(base)}).\n'

    def boxes(cs: list[Commit]) -> list[str]:
        return [bullet(c, '[x] ' if c.sha in ticked else '[ ] ', notes.get(c.sha, '')) for c in cs]

    relevant = [c for c in commits if c.kind != 'ignored']
    todo = [c for c in relevant if c.sha not in waiting and c.sha not in evaluated]
    provider = [c for c in todo if c.kind == 'provider']
    data = [c for c in todo if c.kind == 'data']
    ignored = [c for c in commits if c.kind == 'ignored']

    md = [f'Upstream [briis/affalddk]({UPSTREAM}) has moved from {link(base)} (last sync) to {link(head)}. '
          f'[Full diff]({UPSTREAM}/compare/{base[:7]}...{head[:7]})', '']
    if provider:
        md += ['### Provider code: port by hand', 'Compare with `lib/affalddk/` and port what applies.', '',
               *boxes(provider), '']
    if data:
        md += ['### Data: re-run the sync', '```bash',
               'python -I scripts/sync_upstream.py ../affalddk && npm test', '```', '', *boxes(data), '']
    for branch in sorted(set(waiting.values())):
        md += [f'### Synced on `{branch}`, not on main yet', '',
               *boxes([c for c in relevant if waiting.get(c.sha) == branch]), '']
    if evaluated:
        md += ['<details><summary>Evaluated earlier, not synced</summary>', '',
               *[bullet(c, note=f'closed in #{evaluated[c.sha]}') for c in relevant if c.sha in evaluated],
               '', '</details>', '']
    if ignored:
        md += [f'<details><summary>Ignored (Home Assistant, CI, docs): {len(ignored)} commits</summary>', '',
               *[bullet(c) for c in ignored], '', '</details>', '']
    if relevant:
        md += ['When done, run the sync (it updates `lib/affalddk/data/upstream.json`). '
               'The issue is closed by itself once that is on main.']
    else:
        md += ['Nothing that affects this app.']
    return '\n'.join(md) + '\n'


def main(src: Path, out: Path | None) -> int:
    base = json.loads((ROOT / MARKER).read_text())['commit']
    commits = commits_since(src, base)
    text = render(base, git(src, 'rev-parse', 'HEAD').strip(), commits)
    if out:
        out.write_text(text, encoding='utf-8')
    else:
        sys.stdout.write(text)
    return 0 if any(c.kind != 'ignored' for c in commits) else 3


if __name__ == '__main__':
    args = sys.argv[1:]
    out = Path(args[args.index('--out') + 1]) if '--out' in args else None
    sys.exit(main(Path(args[0]), out))
