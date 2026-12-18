"""Build allowlisted public-source and extension ZIPs, without private Git history."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import re
import argparse
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
ROOT_FILES = [
    '.gitignore', '.gitattributes', 'LICENSE', 'README.md', 'README.en.md', 'README.ja.md', 'CHANGELOG.md', 'CONTRIBUTING.md',
    'SECURITY.md', 'THIRD_PARTY_NOTICES.md', 'ARCHITECTURE.md', 'VALIDATION.md', 'package.json', 'package-lock.json'
]
SOURCE_DIRS = ['extension', 'agent', 'benchmark', 'tests', 'scripts', '.github', 'docs', 'licenses']
# This is an explicit source-only subtree, never recursive engines/ inclusion.
NATIVE_SOURCE_FILES = [
    'Cargo.toml', 'Cargo.lock', 'README.md', 'PATCHES.md', 'src/main.rs', 'src/stage0_tests.rs',
    'vendor/LICENSE.txt', 'vendor/NOTICE',
    'vendor/native_bot/Cargo.toml', 'vendor/native_bot/Cargo.lock', 'vendor/native_bot/README.md',
    *['vendor/native_bot/src/' + name + '.rs' for name in [
        'action_codec', 'adapt', 'chankan', 'defaults', 'engine', 'lib',
        'mjai_compat', 'model', 'obs', 'replay', 'tiles']],
    'vendor/native_bot/tests/engine_replay.rs', 'vendor/native_bot/tests/parity.rs',
    'vendor/native_bot/tests/fixtures/parity_4p.json',
    'vendor/native_bot/tests/fixtures/parity_3p.json',
]
SECRET_PATTERNS = [
    rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
    rb'\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{24,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16})\b'
]


def inside(path, parent):
    try:
        path.relative_to(parent)
        return True
    except ValueError:
        return False


def allowed_files():
    files = [ROOT / name for name in ROOT_FILES]
    native = ROOT / 'engines/akagi-native'
    if native.exists():
        files += [native / name for name in NATIVE_SOURCE_FILES]
    for directory in SOURCE_DIRS:
        for path in sorted((ROOT / directory).rglob('*')):
            if '__pycache__' in path.parts:
                continue
            parts = path.relative_to(ROOT).parts
            public_research = parts[:2] == ('docs', 'research') and 'research' not in parts[2:]
            if (any(part in {'.git', 'node_modules', 'dist'} for part in parts)
                    or ('research' in parts and not public_research)):
                raise ValueError('Excluded private/generated directory: ' + path.relative_to(ROOT).as_posix())
            if path.is_symlink():
                raise ValueError('Symlinks are not allowed: ' + path.relative_to(ROOT).as_posix())
            if path.is_file():
                files.append(path)
    for path in files:
        if not path.is_file() or path.is_symlink() or not inside(path.resolve(), ROOT):
            raise ValueError('Missing or invalid source file: ' + str(path.relative_to(ROOT)))
        if path.suffix.lower() in {'.zip', '.har', '.jsonl', '.pem', '.key', '.log', '.exe', '.dll', '.pyd', '.pth', '.safetensors', '.onnx'} or path.name.startswith('.env'):
            raise ValueError('Private or generated file type: ' + path.relative_to(ROOT).as_posix())
        data = path.read_bytes()
        if any(re.search(pattern, data) for pattern in SECRET_PATTERNS):
            raise ValueError('Credential-like content; inspect locally: ' + path.relative_to(ROOT).as_posix())
    return files


def write_zip(destination, entries):
    temporary = destination.with_suffix('.tmp')
    with ZipFile(temporary, 'w', ZIP_DEFLATED) as archive:
        for path, name in sorted(entries, key=lambda item: item[1]):
            info = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = (0o100755 if name.endswith('.sh') else 0o100644) << 16
            archive.writestr(info, path.read_bytes())
    temporary.replace(destination)


def verify():
    subprocess.run(['node', str(ROOT / 'scripts/check.mjs')], check=True)
    tests = sorted(str(path.relative_to(ROOT)) for path in (ROOT / 'tests').glob('*.test.js'))
    result = subprocess.run(['node', '--test', '--test-concurrency=2', *tests], cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    print('\n'.join(result.stdout.splitlines()[-8:]).encode('ascii', errors='replace').decode('ascii'))


def stable_snapshot(destination, ref, version='0.2.1'):
    """Keep committed runtime, build scripts and dependencies from the same ref."""
    def committed(path):
        return subprocess.check_output(['git', 'show', ref + ':' + path], cwd=ROOT)
    paths = subprocess.check_output(['git', 'ls-tree', '-r', '-z', '--name-only', ref, '--', 'extension', 'tests', 'scripts', 'agent', 'benchmark', '.github'], cwd=ROOT).decode().split('\0')
    for relative in filter(None, paths):
        if relative.startswith('extension/tiles/'):
            continue
        path = destination / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(committed(relative))
    for name in ROOT_FILES:
        if name == 'package-lock.json':
            # Older dependency-free releases predate a lockfile. Never import
            # today's Pi lockfile into their committed runtime/build scripts.
            if subprocess.run(['git', 'cat-file', '-e', ref + ':' + name], cwd=ROOT, capture_output=True).returncode:
                continue
        data = committed(name) if name in {'ARCHITECTURE.md', 'package.json', 'package-lock.json'} else (ROOT / name).read_bytes()
        if name == 'VALIDATION.md':
            current = data.decode('utf-8').replace('\r\n', '\n')
            start = current.index('## 0.2.1 ')
            end = current.find('\n## ', start + 1)
            section = current[start:end if end >= 0 else len(current)].strip()
            data = committed(name).decode('utf-8').replace('\r\n', '\n').replace('\n\n', '\n\n' + section + '\n\n', 1).encode('utf-8')
        (destination / name).write_bytes(data)
    package_path = destination / 'package.json'
    package = json.loads(package_path.read_text(encoding='utf-8'))
    package['version'] = version
    package_path.write_text(json.dumps(package, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    lock_path = destination / 'package-lock.json'
    if lock_path.exists():
        lock = json.loads(lock_path.read_text(encoding='utf-8'))
        lock['version'] = version
        if '' in lock.get('packages', {}):
            lock['packages']['']['version'] = version
    else:
        if any(package.get(key) for key in ['dependencies', 'devDependencies', 'optionalDependencies']):
            raise ValueError('Selected ref has npm dependencies but no committed package-lock.json; use a reproducible ref')
        lock = {'name': package['name'], 'version': version, 'lockfileVersion': 3, 'requires': True,
                'packages': {'': {key: package[key] for key in ['name', 'version', 'license', 'engines'] if key in package}}}
    lock_path.write_text(json.dumps(lock, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for name in ['docs', 'licenses']:
        shutil.copytree(ROOT / name, destination / name, ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copytree(ROOT / 'extension/tiles', destination / 'extension/tiles')
    for path in (destination / 'extension').glob('*.js'):
        content = path.read_text(encoding='utf-8')
        path.write_text(content.replace("t + '.svg'", "t + '.svg'"), encoding='utf-8')
    manifest_path = destination / 'extension/manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    manifest['version'] = json.loads((destination / 'package.json').read_text(encoding='utf-8'))['version']
    for resource in manifest['web_accessible_resources']:
        resource['resources'] = [name.replace('tiles/*.svg', 'tiles/*.svg') for name in resource['resources']]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for profile_path in (destination / 'extension/profiles').glob('*.json'):
        profile = json.loads(profile_path.read_text(encoding='utf-8'))
        profile['version'] = version
        profile_path.write_text(json.dumps(profile, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def install_snapshot_dependencies(destination):
    """Only isolated base-ref snapshots need a separate dependency install."""
    package = json.loads((destination / 'package.json').read_text(encoding='utf-8'))
    if not any(package.get(key) for key in ['dependencies', 'devDependencies', 'optionalDependencies']):
        return
    if not (destination / 'package-lock.json').is_file():
        raise ValueError('Dependency-bearing snapshot requires package-lock.json')
    npm = shutil.which('npm')
    if not npm:
        raise RuntimeError('npm is required to verify this dependency-bearing base-ref snapshot')
    subprocess.run([npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=destination, check=True)


def verify_release_runtime(archive, version):
    expected = f'majsoul-model-manager-windows-x64-{version}.zip'
    if archive.name != expected or not archive.is_file():
        raise ValueError(f'Release requires a local {expected}')
    with tempfile.TemporaryDirectory(prefix='majsoul-runtime-') as folder, ZipFile(archive) as package:
        paths = set()
        for item in package.infolist():
            name = item.filename[:-1] if item.filename.endswith('/') else item.filename
            path = PurePosixPath(name)
            kind = (item.external_attr >> 16) & 0o170000
            if (not name or path.as_posix() != name or '\\' in name or
                    any(part in {'', '.', '..'} or part.endswith(('.', ' ')) or
                        re.search(r'[:<>"|?*\x00-\x1f]', part) for part in name.split('/')) or
                    path.as_posix().casefold() in paths or kind not in {0, 0o100000, 0o040000}):
                raise ValueError('Invalid runtime ZIP entry: ' + item.filename)
            paths.add(name.casefold())
        package.extractall(folder)
        runtime = Path(folder)
        manifest = json.loads((runtime / 'TOOLKIT-SHA256.json').read_text(encoding='utf-8'))
        if manifest.get('profile') != 'bootstrap' or (runtime / 'installations').exists():
            raise ValueError('Release runtime must be a bootstrap toolkit')
        verify_code = ("require(process.argv[1]).verify(process.argv[2], {strict: true})"
                       ".catch(error => {console.error(error.message); process.exitCode = 1;})")
        subprocess.run(['node', '-e', verify_code, str(ROOT / 'scripts/verify-mortal-toolkit.cjs'), folder], check=True)
        paired_sources = ['agent/model-manager.cjs', 'agent/manager-access.cjs', 'extension/adapters/mjai.js']
        paired_sources += [path.relative_to(ROOT).as_posix() for path in (ROOT / 'agent/model-manager-ui').rglob('*') if path.is_file()]
        for name in paired_sources:
            if not (runtime / name).is_file() or (runtime / name).read_bytes() != (ROOT / name).read_bytes():
                raise ValueError('Runtime does not match the selected source: ' + name)


def main(output=None, release_runtime=None):
    verify()
    files = allowed_files()
    manifest = json.loads((ROOT / 'extension/manifest.json').read_text(encoding='utf-8'))
    package = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
    version = manifest['version']
    if version != package['version'] or not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Invalid or inconsistent version')
    if not re.search(r'\*\*v?' + re.escape(version) + r'(?:\s|\*\*)', (ROOT / 'README.md').read_text(encoding='utf-8')):
        raise ValueError('README must describe the selected snapshot version')
    tiles = ROOT / 'extension/tiles'
    if len(list(tiles.glob('*.svg'))) != 37 or any(tiles.glob('*.png')):
        raise ValueError('Expected 37 original SVG tiles and no legacy PNG tiles')
    if not (ROOT / 'docs/images/observer-preview.png').is_file():
        raise ValueError('Missing synthetic public preview')
    output = output or ROOT / 'dist'
    output.mkdir(exist_ok=True)
    agent_project = (ROOT / 'extension/agent.js').is_file()
    project = package['name'] if agent_project else 'majsoul-observer'
    runtime = None
    if release_runtime is not None:
        if not agent_project:
            raise ValueError('The selected snapshot does not support a model manager release')
        runtime = output / release_runtime.name
        if runtime.resolve() == release_runtime.resolve():
            verify_release_runtime(runtime, version)
        else:
            with tempfile.TemporaryDirectory(prefix='.runtime-release-', dir=output) as folder:
                staged = Path(folder) / release_runtime.name
                shutil.copyfile(release_runtime, staged)
                verify_release_runtime(staged, version)
                staged.replace(runtime)
    source = output / (project + '-source-' + version + '.zip')
    write_zip(source, [(path, project + '/' + path.relative_to(ROOT).as_posix()) for path in files])
    archives = [source]
    if agent_project:
        multi_target = (ROOT / 'extension/browser-api.js').is_file()
        build_cmd = ['node', str(ROOT / 'scripts/build-extensions.mjs'), str(output)]
        if multi_target:
            build_cmd += ['--target', 'all']
        if runtime:
            build_cmd += ['--runtime-release-version', version]
        subprocess.run(build_cmd, check=True)
        profiles = [project, 'majsoul-collector']
        if (ROOT / 'extension/background-chat.js').is_file():
            profiles.append('majsoul-agent-chat')
        targets = []
        for profile in profiles:
            targets.append(profile + '-' + version)
            firefox_name = profile + '-firefox-' + version
            if multi_target or (output / firefox_name).is_dir():
                targets.append(firefox_name)
        for name in targets:
            directory = output / name
            if not directory.is_dir():
                raise ValueError('Missing built extension directory: ' + name)
            archive = Path(str(directory) + '.zip')
            write_zip(archive, [(path, path.relative_to(directory).as_posix()) for path in directory.rglob('*') if path.is_file()])
            archives.append(archive)
    else:
        extension = output / ('majsoul-observer-' + version + '.zip')
        extension_files = [(path, path.relative_to(ROOT / 'extension').as_posix()) for path in files if inside(path, ROOT / 'extension')]
        extension_files += [(ROOT / name, name) for name in ['LICENSE', 'THIRD_PARTY_NOTICES.md']]
        write_zip(extension, extension_files)
        archives.append(extension)
    if runtime:
        archives.append(runtime)
    checksums = []
    for path in archives:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        checksums.append(digest + '  ' + path.name)
        print(path.name + ': ' + digest)
    (output / ('SHA256SUMS-' + version + '.txt')).write_text('\n'.join(checksums) + '\n', encoding='utf-8')
    print('Source snapshot has no .git, research data, old archives or commit author metadata.')
    print('Pattern scanning is limited; review before publication.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-ref', help='Read runtime and tests from a committed ref, excluding concurrent feature work')
    parser.add_argument('--snapshot-version', default='0.2.1', help='Version for an isolated base-ref snapshot')
    parser.add_argument('--release-runtime', type=Path, help='Validate and include the Windows bootstrap ZIP, then embed its download link')
    args = parser.parse_args()
    if args.base_ref:
        if args.release_runtime is not None:
            parser.error('--release-runtime requires a clean export of the selected release commit')
        output = ROOT / 'dist'
        with tempfile.TemporaryDirectory(prefix='majsoul-public-') as folder:
            destination = Path(folder)
            stable_snapshot(destination, args.base_ref, args.snapshot_version)
            install_snapshot_dependencies(destination)
            ROOT = destination
            main(output)
    else:
        main(release_runtime=args.release_runtime)
