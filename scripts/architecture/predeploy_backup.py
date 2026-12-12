"""Preserve the deployed archive before installation, with one pinned recovery path."""
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

from scripts.enrichment.service_client import current_commit

ROOT = Path(__file__).resolve().parents[2]
PAGED_DEPLOYMENT = '53d727e168110084471f4c988fa25b02aebc8b9b'


def _migration_files(root):
    files = {}
    for pattern in ('curator-app/migrations/**/*.sql', 'curator-app/src/*migration.json'):
        matches = list(root.glob(pattern))
        if not matches:
            raise RuntimeError('predeploy_migration_inventory_missing')
        for path in matches:
            if not path.is_file() or path.resolve() != path:
                raise RuntimeError('predeploy_migration_path_invalid')
            files[path.relative_to(root)] = path.read_bytes()
    return files


def _curator(root):
    path = root / 'curator-app/wrangler.example.jsonc'
    if not path.is_file() or path.resolve() != path:
        raise RuntimeError('predeploy_curator_config_invalid')
    login = json.loads(path.read_text(encoding='utf-8'))['vars']['CURATOR_LOGIN']
    if not isinstance(login, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}', login):
        raise RuntimeError('predeploy_curator_config_invalid')
    return login


def _backup_runner(commit, deployed):
    # This one deployment cannot build its monolithic catalogue. Never use
    # the recovery reader for another revision or across a schema change.
    runner = deployed / 'scripts/architecture/private-backup.mjs'
    if commit == PAGED_DEPLOYMENT:
        if _migration_files(deployed) != _migration_files(ROOT) or _curator(deployed) != _curator(ROOT):
            raise RuntimeError('predeploy_paged_backup_incompatible')
        runner = ROOT / 'scripts/architecture/paged-backup.mjs'
    if not runner.is_file() or runner.resolve() != runner:
        raise RuntimeError('predeploy_backup_not_supported')
    return runner


def preserve(output):
    commit = current_commit()
    if not re.fullmatch(r'[a-f0-9]{40}', commit):
        raise RuntimeError('predeploy_backup_version_invalid')
    exists = subprocess.run(['git', 'cat-file', '-e', commit + '^{commit}'],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if exists.returncode:
        subprocess.run(['git', 'fetch', '--no-tags', '--depth=1', 'origin', commit],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    data = subprocess.check_output(['git', 'archive', '--format=tar', commit], stderr=subprocess.DEVNULL)
    with tempfile.TemporaryDirectory(prefix='cile-predeploy-') as directory:
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            archive.extractall(directory, filter='data')
        runner = _backup_runner(commit, Path(directory).resolve())
        env = {**os.environ, 'GITHUB_SHA': commit}
        diagnostics = Path(__file__).with_name('backup-diagnostics.mjs').resolve()
        subprocess.run(['node', '--import', str(diagnostics), str(runner), 'capture', str(output)], cwd=directory,
                       env=env, check=True)


if __name__ == '__main__':
    try:
        preserve(Path(os.environ['RUNNER_TEMP']) / 'cile-before-deploy.encrypted.json')
    except Exception:
        raise SystemExit('predeploy_backup_gate_failed') from None
