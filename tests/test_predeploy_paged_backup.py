"""Offline pre-deployment runner selection. Never invoke a provider or live store."""
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from scripts.architecture import predeploy_backup as backup


PIN = '53d727e168110084471f4c988fa25b02aebc8b9b'
SQL = 'curator-app/migrations/0008_fixture.sql'
BUNDLE = 'curator-app/src/fixture-migration.json'
CONFIG = 'curator-app/wrangler.example.jsonc'
PAGED = 'scripts/architecture/paged-backup.mjs'
PRIVATE = 'scripts/architecture/private-backup.mjs'


class PredeployPagedBackupTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(backup, 'ROOT', self.root))
        self.files = {
            SQL: b'CREATE TABLE fixture (id TEXT);\n', BUNDLE: b'{"version":1}\n',
            CONFIG: json.dumps({'vars': {'CURATOR_LOGIN': 'fixture'}}).encode(),
            PRIVATE: b'deployed exact runner', PAGED: b'wrong runner from the archive',
        }
        for name, data in self.files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        (self.root / PAGED).write_bytes(b'trusted paged runner')
        self.invocations = []

    def preserve(self, commit=PIN):
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode='w') as archive:
            for name, data in self.files.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))

        def execute(command, **kwargs):
            if command[0] == 'git':
                self.assertEqual(command, ['git', 'cat-file', '-e', commit + '^{commit}'])
                return subprocess.CompletedProcess(command, 0)
            self.assertEqual(command[:2], ['node', '--import'])
            self.assertEqual(command[4:], ['capture', 'output'])
            self.assertEqual(kwargs['env']['GITHUB_SHA'], commit)
            self.assertTrue(kwargs['check'])
            runner = Path(command[3])
            self.invocations.append((runner, runner.read_bytes(), Path(kwargs['cwd']).resolve()))

        with patch.object(backup, 'current_commit', return_value=commit), \
                patch.object(subprocess, 'run', side_effect=execute), \
                patch.object(subprocess, 'check_output', return_value=stream.getvalue()) as archive:
            backup.preserve('output')
            archive.assert_called_once_with(['git', 'archive', '--format=tar', commit], stderr=subprocess.DEVNULL)

    def test_exact_pin_with_matching_schema_uses_only_trusted_current_runner(self):
        self.preserve()
        self.assertEqual(len(self.invocations), 1)
        path, data, _ = self.invocations[0]
        self.assertEqual(path, self.root / PAGED)
        self.assertEqual(data, b'trusted paged runner')

    def test_other_commit_uses_the_deployed_runner_even_when_schemas_differ(self):
        self.files[SQL] = b'previous version'
        (self.root / PAGED).unlink()
        self.preserve(PIN[:-1] + '0')
        path, data, deployed = self.invocations[0]
        self.assertEqual(path, deployed / PRIVATE)
        self.assertEqual(data, b'deployed exact runner')

    def test_changed_bytes_extra_or_missing_files_and_curator_drift_stop_before_node(self):
        for path, data in [(SQL, self.files[SQL] + b' '), (BUNDLE, self.files[BUNDLE] + b' '),
                           ('curator-app/migrations/0009_new.sql', b'new'),
                           ('curator-app/src/new-migration.json', b'{}'),
                           (CONFIG, b'{"vars":{"CURATOR_LOGIN":"another"}}'),
                           (SQL, None), (BUNDLE, None), (CONFIG, None)]:
            with self.subTest(path=path, missing=data is None), patch.dict(self.files):
                if data is None:
                    del self.files[path]
                else:
                    self.files[path] = data
                with self.assertRaises(RuntimeError):
                    self.preserve()
                self.assertEqual(self.invocations, [])

    def test_missing_trusted_runner_cannot_fall_back_to_archived_or_default_code(self):
        (self.root / PAGED).unlink()
        with self.assertRaisesRegex(RuntimeError, 'predeploy_backup_not_supported'):
            self.preserve()
        self.assertEqual(self.invocations, [])
