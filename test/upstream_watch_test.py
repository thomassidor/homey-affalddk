"""Tests for scripts/upstream_watch.py, on throwaway git repositories and a made-up GitHub.

Run:  python3 test/upstream_watch_test.py
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'scripts'))
from upstream_changes import MARKER  # noqa: E402
from upstream_watch import ACTIVE_DAYS, Issue, watch  # noqa: E402

NOW = 1_800_000_000
DAY = 86400
API = 'custom_components/affalddk/pyaffalddk/api.py'
CONST = 'custom_components/affalddk/pyaffalddk/const.py'


class FakeGitHub:
    def __init__(self):
        self.all: dict[int, Issue] = {}
        self.log: list[tuple] = []  # what was done since the last run started

    def issues(self):
        return list(self.all.values())

    def create(self, body):
        n = len(self.all) + 1
        self.all[n] = Issue(n, True, body)
        self.log.append(('create', n))

    def edit(self, number, body):
        self.all[number] = self.all[number]._replace(body=body)
        self.log.append(('edit', number))

    def comment(self, number, body):
        self.log.append(('comment', number, body))

    def close(self, number, comment):
        self.all[number] = self.all[number]._replace(open=False)
        self.log.append(('close', number, comment))


class WatchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.up, self.repo = Path(tmp.name, 'up'), Path(tmp.name, 'repo')
        for r in (self.up, self.repo):
            r.mkdir()
            self.git(r, 'init', '-q', '-b', 'main')
        self.gh = FakeGitHub()
        self.base = self.upstream('First', API)
        self.sync('main', self.base)

    def git(self, repo, *args, at=NOW):
        env = {**os.environ, 'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_SYSTEM': os.devnull,
               'GIT_COMMITTER_DATE': f'{at} +0000', 'GIT_AUTHOR_DATE': f'{at} +0000'}
        for who in ('AUTHOR', 'COMMITTER'):
            env |= {f'GIT_{who}_NAME': 'Test', f'GIT_{who}_EMAIL': 'test@example.com'}
        return subprocess.run(['git', '-C', str(repo), *args], env=env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def upstream(self, subject, path):
        """A new commit in upstream."""
        f = self.up / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(subject)
        self.git(self.up, 'add', '.')
        self.git(self.up, 'commit', '-q', '-m', subject)
        return self.git(self.up, 'rev-parse', 'HEAD')

    def sync(self, branch, commit, at=NOW):
        """Record commit as synced on a branch of ours, and push it."""
        f = self.repo / MARKER
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps({'commit': commit}))
        self.git(self.repo, 'add', '.')
        self.git(self.repo, 'commit', '-q', '--allow-empty', '-m', f'Sync {branch}', at=at)
        self.git(self.repo, 'update-ref', f'refs/remotes/origin/{branch}', 'HEAD')

    def drop(self, branch):
        self.git(self.repo, 'update-ref', '-d', f'refs/remotes/origin/{branch}')

    def run_watch(self, now=NOW):
        """One run of the workflow: what it did to the issues, without the texts."""
        self.gh.log = []
        self.report = watch(self.repo, self.up, self.gh, now)
        return [entry[:2] for entry in self.gh.log]

    def user_closes(self, n):
        self.gh.all[n] = self.gh.all[n]._replace(open=False)

    def user_ticks(self, n, sha):
        issue = self.gh.all[n]
        lines = [l.replace('- [ ]', '- [x]') if sha in l else l for l in issue.body.split('\n')]
        self.gh.all[n] = issue._replace(body='\n'.join(lines))

    # What happened: #1 handled on v1.3.0, closed, and the same two commits came back as #3.

    def test_handled_on_a_release_branch_is_not_reported_again(self):
        self.upstream('Fix Ikast-Brande (#491)', API)
        head = self.upstream('Add Papir & Plast (#494)', CONST)
        self.assertEqual(self.run_watch(), [('create', 1)])
        self.sync('v1.3.0', head)
        self.user_closes(1)
        self.assertEqual(self.run_watch(), [('edit', 1)])  # only the hidden note
        self.assertFalse(self.gh.all[1].open)
        self.assertEqual(self.run_watch(), [])
        self.sync('main', head)
        self.assertEqual(self.run_watch(), [])
        self.assertEqual(len(self.gh.all), 1)

    def test_open_issue_is_closed_once_main_has_the_sync(self):
        head = self.upstream('Fix', API)
        self.run_watch()
        self.sync('main', head)
        self.assertEqual(self.run_watch(), [('close', 1)])
        self.assertIn(head[:7], self.gh.log[0][2])
        self.assertEqual(self.run_watch(), [])

    def test_open_issue_is_closed_when_only_ignored_commits_are_left(self):
        head = self.upstream('Fix', API)
        self.run_watch()
        self.sync('main', head)
        self.upstream('Bump something', '.github/workflows/ci.yml')
        self.assertEqual(self.run_watch(), [('close', 1)])

    def test_synced_before_any_issue_was_opened(self):
        self.sync('v2.0.0', self.upstream('Fix', API))
        self.assertEqual(self.run_watch(), [])

    # Release branches that don't make it.

    def test_open_issue_stays_open_while_the_sync_is_only_on_a_branch(self):
        head = self.upstream('Fix', API)
        self.run_watch()
        self.sync('v2.0.0', head)
        self.assertEqual(self.run_watch(), [('edit', 1)])  # moved to "Synced on v2.0.0", no comment
        self.assertIn('Synced on `v2.0.0`', self.gh.all[1].body)
        self.assertTrue(self.gh.all[1].open)
        self.assertEqual(self.run_watch(), [])

    def test_quiet_branch_does_not_hide_a_change(self):
        self.sync('v2.0.0', self.upstream('Fix', API))
        self.assertEqual(self.run_watch(NOW + ACTIVE_DAYS * DAY), [])
        self.assertEqual(self.run_watch(NOW + (ACTIVE_DAYS + 1) * DAY), [('create', 1)])

    def test_dropped_branch_brings_a_closed_change_back_once(self):
        head = self.upstream('Fix', API)
        self.run_watch()
        self.sync('v2.0.0', head)
        self.user_closes(1)
        self.run_watch()
        self.drop('v2.0.0')
        self.assertEqual(self.run_watch(), [('create', 2)])
        self.assertIn('was synced on `v2.0.0` (#1), but never reached main', self.gh.all[2].body)
        self.assertEqual(self.run_watch(), [])
        self.user_closes(2)
        self.assertEqual(self.run_watch(), [])

    def test_other_branches_and_unknown_commits_do_not_count(self):
        head = self.upstream('Fix', API)
        self.sync('task-1', head)
        self.sync('vacation', head)
        self.sync('v2.0.0', '0' * 40)
        self.assertEqual(self.run_watch(), [('create', 1)])

    # Closed issues.

    def test_closed_without_a_sync_is_not_reported_again(self):
        self.upstream('Not for us', API)
        self.run_watch()
        self.user_closes(1)
        self.assertEqual(self.run_watch(), [])
        new = self.upstream('Another', CONST)
        self.assertEqual(self.run_watch(), [('create', 2)])
        self.assertEqual(self.gh.all[2].listed, {new})
        self.assertIn('closed in #1', self.gh.all[2].body)
        self.assertEqual(self.run_watch(), [])

    # Ticks and comments.

    def test_ticks_survive_and_only_new_commits_are_commented(self):
        first = self.upstream('First fix', API)
        self.run_watch()
        self.user_ticks(1, first)
        self.assertEqual(self.run_watch(), [])
        self.upstream('Bump something', '.github/workflows/ci.yml')
        self.assertEqual(self.run_watch(), [('edit', 1)])
        self.assertEqual(self.gh.all[1].ticked, {first})
        second = self.upstream('Second fix', API)
        self.assertEqual(self.run_watch(), [('edit', 1), ('comment', 1)])
        self.assertIn('Second fix', self.gh.log[1][2])
        self.assertNotIn('First fix', self.gh.log[1][2])
        self.assertEqual(self.gh.all[1].ticked, {first})
        self.assertEqual(self.gh.all[1].listed, {first, second})
        self.sync('v2.0.0', second)
        self.run_watch()
        self.assertEqual(self.gh.all[1].ticked, {first})


if __name__ == '__main__':
    unittest.main()
