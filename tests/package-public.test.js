const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const root = join(__dirname, '..');
const python = ['python3', 'python'].find(command => spawnSync(command, ['--version'], { encoding: 'utf8' }).status === 0);
function runPython(source) {
  const result = spawnSync(python, ['-c', source], { cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}
const load = `
import sys, importlib.util, hashlib, json, tempfile, subprocess
from pathlib import Path
from zipfile import ZipFile
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('packager', 'scripts/package-public.py')
packager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packager)
`;
test('public source allowlist and ZIP retain npm lock, runtime source and full licenses', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
files = packager.allowed_files()
names = {path.relative_to(packager.ROOT).as_posix() for path in files}
required = {'package.json', 'package-lock.json', 'licenses/pi-LICENSE.txt', 'licenses/typebox-LICENSE.txt', 'licenses/SOURCES.md', 'extension/pi-runtime.js', 'scripts/pi-runtime-entry.mjs', 'scripts/bundle-pi-runtime.mjs', 'benchmark/cli.cjs', 'benchmark/examples/suite.mock.json', 'docs/research/RIICHI_ECOSYSTEM_RESEARCH.md', 'docs/guides/MODEL_MANAGER.md', 'docs/validation/AKAGI_V3_VALIDATION.md', 'docs/MODEL_MANAGER.md'}
assert required <= names, required - names
assert not any(part in {'.git', 'node_modules', 'dist', 'target', 'weights'} for name in names for part in Path(name).parts)
assert all('research' not in Path(name).parts or (Path(name).parts[:2] == ('docs', 'research') and 'research' not in Path(name).parts[2:]) for name in names)
assert {name for name in names if name.startswith('engines/')} == {'engines/akagi-native/' + name for name in packager.NATIVE_SOURCE_FILES}
assert not any(Path(name).suffix.lower() in {'.exe', '.dll', '.pth', '.safetensors'} for name in names)
with tempfile.TemporaryDirectory(prefix='majsoul-source-test-') as directory:
    archive = Path(directory) / 'source.zip'
    packager.write_zip(archive, [(path, path.relative_to(packager.ROOT).as_posix()) for path in files])
    with ZipFile(archive) as result:
        assert required <= set(result.namelist())
        for name in required:
            assert result.read(name) == (packager.ROOT / name).read_bytes()
`);
});
test('public documentation research is packaged without admitting private research subtrees', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
with tempfile.TemporaryDirectory(prefix='majsoul-doc-layout-') as directory:
    # Windows runner temp paths can use an 8.3 alias; production ROOT is resolved too.
    packager.ROOT = Path(directory).resolve()
    packager.ROOT_FILES = []
    packager.SOURCE_DIRS = ['docs', 'agent']
    document = packager.ROOT / 'docs/research/public.md'
    document.parent.mkdir(parents=True)
    document.write_text('# Public research', encoding='utf-8')
    private = packager.ROOT / 'research/private.md'
    private.parent.mkdir()
    private.write_text('Private root research', encoding='utf-8')
    assert packager.allowed_files() == [document]
    for name in ['agent/research/private.md', 'docs/research/research/private.md', 'docs/research/node_modules/private.md', 'docs/research/private.log']:
        rejected = packager.ROOT / name
        rejected.parent.mkdir(parents=True, exist_ok=True)
        rejected.write_text('Private or generated fixture', encoding='utf-8')
        try:
            packager.allowed_files()
        except ValueError:
            pass
        else:
            raise AssertionError('Accepted forbidden path: ' + name)
        rejected.unlink()
        # Remove empty fixture directories so the next case is independent.
        at = rejected.parent
        while at not in {document.parent, packager.ROOT}:
            at.rmdir()
            at = at.parent
`);
});

test('legacy base-ref snapshots keep committed dependency-free package and scripts coherent', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
with tempfile.TemporaryDirectory(prefix='majsoul-legacy-test-') as directory:
    base = Path(directory)
    source, destination = base / 'repo', base / 'snapshot'
    source.mkdir(); destination.mkdir()
    for name in packager.ROOT_FILES:
        if name != 'package-lock.json':
            (source / name).write_text('legacy document\\n', encoding='utf-8')
    (source / 'VALIDATION.md').write_text('# Validation\\n\\n## 0.2.1 archived\\nEvidence\\n', encoding='utf-8')
    package = {'name': 'legacy-observer', 'version': '0.2.0', 'scripts': {'check': 'node scripts/check.mjs'}}
    (source / 'package.json').write_text(json.dumps(package), encoding='utf-8')
    for name in ['extension/profiles', 'extension/tiles', 'scripts', 'agent', 'tests', 'docs', 'licenses', '.github']:
        (source / name).mkdir(parents=True, exist_ok=True)
    (source / 'scripts/check.mjs').write_text('// committed legacy check\\n', encoding='utf-8')
    (source / 'agent/review.cjs').write_text('// committed legacy CLI\\n', encoding='utf-8')
    (source / 'extension/tiles/1m.svg').write_text('<svg/>', encoding='utf-8')
    manifest = {'version': '0.2.0', 'web_accessible_resources': []}
    for name in ['extension/manifest.json', 'extension/profiles/agent.json', 'extension/profiles/collector.json']:
        (source / name).write_text(json.dumps(manifest), encoding='utf-8')
    subprocess.run(['git', 'init', '-q'], cwd=source, check=True)
    subprocess.run(['git', 'add', '.'], cwd=source, check=True)
    subprocess.run(['git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'legacy fixture'], cwd=source, check=True)
    # Current preparation contains Pi; it must not leak into the legacy runtime.
    (source / 'package.json').write_text(json.dumps(dict(package, dependencies={'@earendil-works/pi-agent-core': '1.4.0'})), encoding='utf-8')
    (source / 'package-lock.json').write_text('{}', encoding='utf-8')
    (source / 'scripts/check.mjs').write_text("import 'esbuild';\\n", encoding='utf-8')
    (source / 'licenses/current.txt').write_text('Current license', encoding='utf-8')
    packager.ROOT = source
    packager.stable_snapshot(destination, 'HEAD', '0.2.1')
    snapshot_package = json.loads((destination / 'package.json').read_text(encoding='utf-8'))
    lock = json.loads((destination / 'package-lock.json').read_text(encoding='utf-8'))
    assert 'dependencies' not in snapshot_package
    assert lock['version'] == lock['packages']['']['version'] == '0.2.1'
    assert set(lock['packages']) == {''}
    assert (destination / 'scripts/check.mjs').read_text(encoding='utf-8') == '// committed legacy check\\n'
    assert (destination / 'agent/review.cjs').exists()
    assert (destination / 'licenses/current.txt').exists()
    for name in ['extension/manifest.json', 'extension/profiles/agent.json', 'extension/profiles/collector.json']:
        assert json.loads((destination / name).read_text(encoding='utf-8'))['version'] == '0.2.1'
    subprocess.run(['git', 'add', 'package.json'], cwd=source, check=True)
    subprocess.run(['git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'dependencies without lock fixture'], cwd=source, check=True)
    rejected = base / 'rejected'; rejected.mkdir()
    try:
        packager.stable_snapshot(rejected, 'HEAD', '0.2.1')
    except ValueError as problem:
        assert 'no committed package-lock.json' in str(problem)
    else:
        raise AssertionError('Dependency-bearing ref without lockfile was accepted')
`);
});

test('base-ref dependency preparation installs only locked dependent snapshots in their own directory', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
from unittest.mock import patch
with tempfile.TemporaryDirectory(prefix='majsoul-snapshot-install-test-') as directory:
    destination = Path(directory)
    package = destination / 'package.json'
    package.write_text(json.dumps({'name': 'legacy-observer', 'version': '0.2.1'}), encoding='utf-8')
    with patch.object(packager.subprocess, 'run') as run, patch.object(packager.shutil, 'which', return_value='/fixture/npm'):
        packager.install_snapshot_dependencies(destination)
        run.assert_not_called()
        package.write_text(json.dumps({'name': 'snapshot', 'version': '0.6.0', 'devDependencies': {'esbuild': '0.25.12'}}), encoding='utf-8')
        try:
            packager.install_snapshot_dependencies(destination)
        except ValueError as problem:
            assert 'package-lock.json' in str(problem)
        else:
            raise AssertionError('Install accepted an unlocked snapshot')
        run.assert_not_called()
        (destination / 'package-lock.json').write_text('{}', encoding='utf-8')
        packager.install_snapshot_dependencies(destination)
        run.assert_called_once_with(['/fixture/npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=destination, check=True)
        run.side_effect = subprocess.CalledProcessError(1, ['npm', 'ci'])
        try:
            packager.install_snapshot_dependencies(destination)
        except subprocess.CalledProcessError:
            pass
        else:
            raise AssertionError('Failed dependency install did not stop preparation')
`);
});

test('package-public packages Chromium and Firefox ZIPs when multi-target is present and stays compatible with legacy snapshots', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
from unittest.mock import patch
with tempfile.TemporaryDirectory(prefix='majsoul-package-targets-') as directory:
    base = Path(directory).resolve()
    repo = base / 'repo'
    repo.mkdir()
    out_multi = base / 'out-multi'
    out_legacy = base / 'out-legacy'
    for name in packager.ROOT_FILES:
        (repo / name).write_text('**v1.2.3**\\n', encoding='utf-8')
    (repo / 'package.json').write_text(json.dumps({'name': 'majsoul-ai-analysis-and-review-agent', 'version': '1.2.3'}), encoding='utf-8')
    for sub in ['extension/tiles', 'agent', 'benchmark', 'tests', 'scripts', '.github', 'docs/images', 'licenses']:
        (repo / sub).mkdir(parents=True, exist_ok=True)
    for i in range(37):
        (repo / 'extension/tiles' / f'{i}.svg').write_text('<svg/>', encoding='utf-8')
    (repo / 'docs/images/observer-preview.png').write_bytes(b'PNG')
    (repo / 'extension/manifest.json').write_text(json.dumps({'version': '1.2.3'}), encoding='utf-8')
    (repo / 'extension/agent.js').write_text('// agent\\n', encoding='utf-8')
    (repo / 'extension/background-chat.js').write_text('// chat\\n', encoding='utf-8')
    (repo / 'extension/browser-api.js').write_text('// browser-api\\n', encoding='utf-8')

    calls = []
    def fake_build(cmd, check=False):
        calls.append(cmd)
        target_dir = Path(cmd[2])
        include_firefox = '--target' in cmd
        for prefix in ['majsoul-ai-analysis-and-review-agent', 'majsoul-collector', 'majsoul-agent-chat']:
            names = [f'{prefix}-1.2.3'] + ([f'{prefix}-firefox-1.2.3'] if include_firefox else [])
            for name in names:
                folder = target_dir / name
                folder.mkdir(parents=True, exist_ok=True)
                (folder / 'manifest.json').write_text(json.dumps({'name': name}), encoding='utf-8')

    packager.ROOT = repo
    with patch.object(packager, 'verify'), patch.object(packager.subprocess, 'run', side_effect=fake_build):
        packager.main(out_multi)
    assert calls[-1][-2:] == ['--target', 'all'], calls[-1]
    expected_multi = [
        'majsoul-ai-analysis-and-review-agent-source-1.2.3.zip',
        'majsoul-ai-analysis-and-review-agent-1.2.3.zip',
        'majsoul-ai-analysis-and-review-agent-firefox-1.2.3.zip',
        'majsoul-collector-1.2.3.zip',
        'majsoul-collector-firefox-1.2.3.zip',
        'majsoul-agent-chat-1.2.3.zip',
        'majsoul-agent-chat-firefox-1.2.3.zip',
    ]
    for name in expected_multi:
        assert (out_multi / name).is_file(), name
    sums_multi = [line.split('  ', 1)[1] for line in (out_multi / 'SHA256SUMS-1.2.3.txt').read_text(encoding='utf-8').splitlines()]
    assert sums_multi == expected_multi, sums_multi

    release_zip = base / 'majsoul-model-manager-windows-x64-1.2.3.zip'
    release_zip.write_bytes(b'fixture runtime')
    out_release = base / 'out-release'
    def fake_runtime_check(path, version):
        assert path.name == release_zip.name and version == '1.2.3'
        assert path.read_bytes() == release_zip.read_bytes()
    with patch.object(packager, 'verify'), patch.object(packager, 'verify_release_runtime', side_effect=fake_runtime_check) as verify_runtime, patch.object(packager.subprocess, 'run', side_effect=fake_build):
        packager.main(out_release, release_runtime=release_zip)
        verify_runtime.assert_called_once()
    assert calls[-1][-2:] == ['--runtime-release-version', '1.2.3'], calls[-1]
    assert (out_release / release_zip.name).read_bytes() == release_zip.read_bytes()
    sums_release = (out_release / 'SHA256SUMS-1.2.3.txt').read_text(encoding='utf-8').splitlines()
    assert sums_release[-1] == hashlib.sha256(release_zip.read_bytes()).hexdigest() + '  ' + release_zip.name

    # Legacy snapshot without browser-api.js must not pass --target and must only package Chromium ZIPs.
    (repo / 'extension/browser-api.js').unlink()
    with patch.object(packager, 'verify'), patch.object(packager.subprocess, 'run', side_effect=fake_build):
        packager.main(out_legacy)
    assert '--target' not in calls[-1], calls[-1]
    expected_legacy = [
        'majsoul-ai-analysis-and-review-agent-source-1.2.3.zip',
        'majsoul-ai-analysis-and-review-agent-1.2.3.zip',
        'majsoul-collector-1.2.3.zip',
        'majsoul-agent-chat-1.2.3.zip',
    ]
    sums_legacy = [line.split('  ', 1)[1] for line in (out_legacy / 'SHA256SUMS-1.2.3.txt').read_text(encoding='utf-8').splitlines()]
    assert sums_legacy == expected_legacy, sums_legacy
`);
});

test('public release runtime validation enforces archive version, bootstrap contents and current manager sources', { skip: !python && 'Python is not installed' }, () => {
  runPython(load + `
from unittest.mock import patch
with tempfile.TemporaryDirectory(prefix='majsoul-release-runtime-') as directory:
    packager.ROOT = Path(directory).resolve()
    sources = ['agent/model-manager.cjs', 'agent/manager-access.cjs', 'extension/adapters/mjai.js', 'agent/model-manager-ui/app.js']
    for name in sources:
        path = packager.ROOT / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'current source')
    archive = packager.ROOT / 'majsoul-model-manager-windows-x64-1.2.3.zip'
    def make_archive(profile='bootstrap', stale=None, bad_entry=None):
        with ZipFile(archive, 'w') as package:
            package.writestr('TOOLKIT-SHA256.json', json.dumps({'profile': profile}))
            for name in sources:
                package.writestr(name, b'old source' if name == stale else b'current source')
            if bad_entry:
                package.writestr(bad_entry, b'bad path')
    def rejects(version, expected):
        try:
            packager.verify_release_runtime(archive, version)
        except ValueError as problem:
            assert expected in str(problem), str(problem)
        else:
            raise AssertionError('Accepted invalid runtime release')
    make_archive()
    with patch.object(packager.subprocess, 'run') as verifier:
        rejects('1.2.2', 'Release requires a local')
        packager.verify_release_runtime(archive, '1.2.3')
        verifier.assert_called_once()
        assert '{strict: true}' in verifier.call_args.args[0][2]
        assert verifier.call_args.kwargs == {'check': True}
        make_archive(profile='yuchen-582500')
        rejects('1.2.3', 'bootstrap toolkit')
        make_archive(bad_entry='installations/active.json')
        rejects('1.2.3', 'bootstrap toolkit')
        make_archive(bad_entry='../outside')
        rejects('1.2.3', 'Invalid runtime ZIP entry')
        make_archive(stale='agent/model-manager-ui/app.js')
        rejects('1.2.3', 'Runtime does not match the selected source')
`);
});
