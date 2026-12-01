const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, cpSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, dirname } = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const python = ['python3', 'python'].find(cmd => spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0);

function createZipWithPython(zipPath, entries) {
  const payload = JSON.stringify({
    zipPath,
    entries: entries.map(([name, content]) => [name, Buffer.isBuffer(content) ? content.toString('base64') : Buffer.from(content, 'utf8').toString('base64')])
  });
  const script = `
import sys, json, base64
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
data = json.loads(sys.stdin.read())
with ZipFile(data['zipPath'], 'w', ZIP_DEFLATED) as zf:
    for name, b64 in data['entries']:
        info = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        zf.writestr(info, base64.b64decode(b64))
`;
  const res = spawnSync(python, ['-c', script], { input: payload, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stdout + res.stderr);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function startMockReleaseServer(routes) {
  return new Promise(resolve => {
    const requests = [];
    const server = http.createServer((req, res) => {
      requests.push(req.url);
      const handler = routes[req.url];
      if (!handler) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      if (typeof handler === 'function') {
        handler(req, res);
        return;
      }
      if (handler.redirect) {
        res.writeHead(302, { Location: handler.redirect });
        res.end();
        return;
      }
      res.writeHead(handler.status || 200, handler.headers || { 'Content-Type': 'application/octet-stream' });
      res.end(handler.body);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise(done => server.close(done))
      });
    });
  });
}

function runWindowsUpdater(cmdPath, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('cmd.exe', ['/d', '/c', cmdPath], {
      cwd: dirname(cmdPath),
      env: {
        ...process.env,
        MJ_UPDATE_NO_PAUSE: '1',
        ...env
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      reject(new Error('Updater timed out'));
    }, 60000);
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ status: code, stdout, stderr });
    });
  });
}

test('updater renderer emits profile/target-specific Windows and POSIX scripts with safety guards', async () => {
  const { renderWindowsUpdater, renderPosixUpdater, supportsBundledUpdater, assetPrefixFor } = await import('../scripts/extension-updater.mjs');
  assert.equal(supportsBundledUpdater('agent'), true);
  assert.equal(supportsBundledUpdater('chat'), true);
  assert.equal(supportsBundledUpdater('collector'), false);
  assert.equal(assetPrefixFor({ projectName: 'majsoul-ai-analysis-and-review-agent', profile: 'agent', target: 'chromium' }), 'majsoul-ai-analysis-and-review-agent');
  assert.equal(assetPrefixFor({ projectName: 'majsoul-ai-analysis-and-review-agent', profile: 'chat', target: 'firefox' }), 'majsoul-agent-chat-firefox');

  const win = renderWindowsUpdater({ assetPrefix: 'majsoul-ai-analysis-and-review-agent', profile: 'agent', target: 'chromium' });
  const sh = renderPosixUpdater({ assetPrefix: 'majsoul-ai-analysis-and-review-agent', profile: 'agent', target: 'chromium' });
  assert.match(win, /\r\n/);
  assert.doesNotMatch(sh, /\r/);
  assert.match(sh, /^#!\/usr\/bin\/env bash\n/);
  assert.match(sh, /assert_safe_base_url/);
  assert.match(sh, /rollback\(\)/);

  const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' });
  if (bash.status === 0) {
    const tmp = mkdtempSync(join(tmpdir(), 'majsoul-sh-syntax-'));
    try {
      const shFile = join(tmp, 'update.sh');
      writeFileSync(shFile, sh, 'utf8');
      const check = spawnSync('bash', ['-n', shFile], { encoding: 'utf8' });
      assert.equal(check.status, 0, check.stdout + check.stderr);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
});

test('Windows update.cmd upgrades in-place with SHA-256 verification, preserves user files & path, and handles up-to-date', {
  skip: (process.platform !== 'win32' || !python) && 'Requires Windows and Python'
}, async () => {
  const { renderWindowsUpdater } = await import('../scripts/extension-updater.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'majsoul-updater-e2e-'));
  const extDir = join(tmp, '测试 扩展目录');
  mkdirSync(join(extDir, 'tiles'), { recursive: true });
  try {
    const oldManifest = JSON.stringify({
      manifest_version: 3,
      name: 'Majsoul Agent',
      version: '0.18.3',
      background: { service_worker: 'background.js' }
    }, null, 2);
    const oldUpdater = renderWindowsUpdater({
      assetPrefix: 'majsoul-ai-analysis-and-review-agent',
      profile: 'agent',
      target: 'chromium'
    });
    writeFileSync(join(extDir, 'manifest.json'), oldManifest, 'utf8');
    writeFileSync(join(extDir, 'background.js'), '// v0.18.3\n', 'utf8');
    writeFileSync(join(extDir, 'tiles', '1m.svg'), '<svg>old</svg>', 'utf8');
    writeFileSync(join(extDir, 'user-note.txt'), 'keep my local note', 'utf8');
    writeFileSync(join(extDir, 'update.cmd'), oldUpdater, 'utf8');

    const newManifest = JSON.stringify({
      manifest_version: 3,
      name: 'Majsoul Agent',
      version: '0.19.0',
      background: { service_worker: 'background.js' }
    }, null, 2);
    const newUpdater = oldUpdater + '# updated-self-marker-v0.19.0\r\n';
    const zipPath = join(tmp, 'majsoul-ai-analysis-and-review-agent-0.19.0.zip');
    createZipWithPython(zipPath, [
      ['manifest.json', newManifest],
      ['background.js', '// v0.19.0\n'],
      ['tiles/1m.svg', '<svg>new</svg>'],
      ['extra.js', '// added in 0.19.0\n'],
      ['update.cmd', newUpdater]
    ]);
    const zipBytes = readFileSync(zipPath);
    const checksumText = `${sha256File(zipPath)}  majsoul-ai-analysis-and-review-agent-0.19.0.zip\n`;

    const server = await startMockReleaseServer({
      '/releases/latest': { redirect: '/releases/tag/v0.19.0' },
      '/releases/tag/v0.19.0': { status: 200, body: 'ok' },
      '/releases/download/v0.19.0/SHA256SUMS-0.19.0.txt': { status: 200, body: checksumText },
      '/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip': { status: 200, body: zipBytes }
    });
    try {
      const upgraded = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: server.baseUrl });
      assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
      assert.match(upgraded.stdout, /更新完成：v0\.18\.3 -> v0\.19\.0/);
      assert.equal(JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8')).version, '0.19.0');
      assert.equal(readFileSync(join(extDir, 'background.js'), 'utf8'), '// v0.19.0\n');
      assert.equal(readFileSync(join(extDir, 'tiles', '1m.svg'), 'utf8'), '<svg>new</svg>');
      assert.equal(readFileSync(join(extDir, 'extra.js'), 'utf8'), '// added in 0.19.0\n');
      assert.equal(readFileSync(join(extDir, 'user-note.txt'), 'utf8'), 'keep my local note');
      assert.match(readFileSync(join(extDir, 'update.cmd'), 'utf8'), /updated-self-marker-v0\.19\.0/);

      // Running again when already on 0.19.0 must exit 0 without re-downloading zip.
      const beforeCount = server.requests.length;
      const noop = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: server.baseUrl });
      assert.equal(noop.status, 0, noop.stdout + noop.stderr);
      assert.match(noop.stdout, /当前已是最新版本 v0\.19\.0/);
      const newReqs = server.requests.slice(beforeCount);
      assert.equal(newReqs.some(url => url.endsWith('.zip')), false);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Windows update.cmd aborts cleanly on SHA-256 mismatch, Zip-Slip, profile mismatch, bad URL and source repo', {
  skip: (process.platform !== 'win32' || !python) && 'Requires Windows and Python'
}, async () => {
  const { renderWindowsUpdater } = await import('../scripts/extension-updater.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'majsoul-updater-guards-'));
  const extDir = join(tmp, 'ext');
  mkdirSync(extDir, { recursive: true });
  try {
    const origManifest = JSON.stringify({
      manifest_version: 3,
      name: 'Majsoul Agent',
      version: '0.18.3',
      background: { service_worker: 'background.js' }
    }, null, 2);
    const updater = renderWindowsUpdater({
      assetPrefix: 'majsoul-ai-analysis-and-review-agent',
      profile: 'agent',
      target: 'chromium'
    });
    writeFileSync(join(extDir, 'manifest.json'), origManifest, 'utf8');
    writeFileSync(join(extDir, 'background.js'), '// original\n', 'utf8');
    writeFileSync(join(extDir, 'update.cmd'), updater, 'utf8');

    // 1. Disallowed remote base URL rejected before network access.
    const badUrl = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: 'https://evil.example.com/repo' });
    assert.notEqual(badUrl.status, 0);
    assert.match(badUrl.stdout, /不允许的更新源地址/);

    // 2. SHA-256 mismatch aborts without modifying files.
    const badZip = join(tmp, 'bad.zip');
    createZipWithPython(badZip, [['manifest.json', origManifest.replace('0.18.3', '0.19.0')]]);
    const badHashServer = await startMockReleaseServer({
      '/releases/latest': { redirect: '/releases/tag/v0.19.0' },
      '/releases/tag/v0.19.0': { status: 200, body: 'ok' },
      '/releases/download/v0.19.0/SHA256SUMS-0.19.0.txt': {
        status: 200,
        body: `${'0'.repeat(64)}  majsoul-ai-analysis-and-review-agent-0.19.0.zip\n`
      },
      '/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip': {
        status: 200,
        body: readFileSync(badZip)
      }
    });
    try {
      const res = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: badHashServer.baseUrl });
      assert.notEqual(res.status, 0);
      assert.match(res.stdout, /SHA-256 校验失败/);
      assert.equal(readFileSync(join(extDir, 'manifest.json'), 'utf8'), origManifest);
    } finally {
      await badHashServer.close();
    }

    // 3. Zip-Slip traversal rejected even with matching SHA-256.
    const slipZip = join(tmp, 'slip.zip');
    createZipWithPython(slipZip, [
      ['manifest.json', origManifest.replace('0.18.3', '0.19.0')],
      ['../escaped.txt', 'pwned']
    ]);
    const slipServer = await startMockReleaseServer({
      '/releases/latest': { redirect: '/releases/tag/v0.19.0' },
      '/releases/tag/v0.19.0': { status: 200, body: 'ok' },
      '/releases/download/v0.19.0/SHA256SUMS-0.19.0.txt': {
        status: 200,
        body: `${sha256File(slipZip)}  majsoul-ai-analysis-and-review-agent-0.19.0.zip\n`
      },
      '/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip': {
        status: 200,
        body: readFileSync(slipZip)
      }
    });
    try {
      const res = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: slipServer.baseUrl });
      assert.notEqual(res.status, 0);
      assert.match(res.stdout, /越界路径|非法路径/);
      assert.equal(existsSync(join(tmp, 'escaped.txt')), false);
      assert.equal(readFileSync(join(extDir, 'manifest.json'), 'utf8'), origManifest);
    } finally {
      await slipServer.close();
    }

    // 4. Profile mismatch guard (chat script placed into agent directory).
    const chatUpdater = renderWindowsUpdater({
      assetPrefix: 'majsoul-agent-chat',
      profile: 'chat',
      target: 'chromium'
    });
    writeFileSync(join(extDir, 'update-chat.cmd'), chatUpdater, 'utf8');
    const mismatch = await runWindowsUpdater(join(extDir, 'update-chat.cmd'), { MJ_UPDATE_BASE_URL: 'http://127.0.0.1:9' });
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stdout, /不匹配/);

    // 5. Source repo guard when package.json exists in directory.
    writeFileSync(join(extDir, 'package.json'), '{}', 'utf8');
    const devGuard = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: 'http://127.0.0.1:9' });
    assert.notEqual(devGuard.status, 0);
    assert.match(devGuard.stdout, /开发源码目录/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Windows update.cmd automatically rolls back all modified and newly created files if mid-copy fails', {
  skip: (process.platform !== 'win32' || !python) && 'Requires Windows and Python'
}, async () => {
  const { renderWindowsUpdater } = await import('../scripts/extension-updater.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'majsoul-updater-rollback-'));
  const extDir = join(tmp, 'ext');
  mkdirSync(join(extDir, 'z-locked'), { recursive: true });
  const lockedFile = join(extDir, 'z-locked', 'readonly.txt');
  try {
    const oldManifest = JSON.stringify({
      manifest_version: 3,
      name: 'Majsoul Agent',
      version: '0.18.3',
      background: { service_worker: 'background.js' }
    }, null, 2);
    writeFileSync(join(extDir, 'a-first.js'), '// v0.18.3 first\n', 'utf8');
    writeFileSync(join(extDir, 'background.js'), '// v0.18.3 bg\n', 'utf8');
    writeFileSync(lockedFile, 'old-locked', 'utf8');
    writeFileSync(join(extDir, 'manifest.json'), oldManifest, 'utf8');
    writeFileSync(join(extDir, 'update.cmd'), renderWindowsUpdater({
      assetPrefix: 'majsoul-ai-analysis-and-review-agent',
      profile: 'agent',
      target: 'chromium'
    }), 'utf8');

    // Mark z-locked/readonly.txt read-only so earlier files (a-first.js, background.js, b-new.js) copy first,
    // and then File.Copy throws UnauthorizedAccessException on z-locked/readonly.txt.
    chmodSync(lockedFile, 0o444);

    const newManifest = JSON.stringify({
      manifest_version: 3,
      name: 'Majsoul Agent',
      version: '0.19.0',
      background: { service_worker: 'background.js' }
    }, null, 2);
    const zipPath = join(tmp, 'majsoul-ai-analysis-and-review-agent-0.19.0.zip');
    createZipWithPython(zipPath, [
      ['a-first.js', '// v0.19.0 first\n'],
      ['b-new.js', '// added in 0.19.0\n'],
      ['background.js', '// v0.19.0 bg\n'],
      ['z-locked/readonly.txt', 'new-locked'],
      ['manifest.json', newManifest]
    ]);
    const server = await startMockReleaseServer({
      '/releases/latest': { redirect: '/releases/tag/v0.19.0' },
      '/releases/tag/v0.19.0': { status: 200, body: 'ok' },
      '/releases/download/v0.19.0/SHA256SUMS-0.19.0.txt': {
        status: 200,
        body: `${sha256File(zipPath)}  majsoul-ai-analysis-and-review-agent-0.19.0.zip\n`
      },
      '/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip': {
        status: 200,
        body: readFileSync(zipPath)
      }
    });
    try {
      const res = await runWindowsUpdater(join(extDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: server.baseUrl });
      assert.notEqual(res.status, 0);
      assert.match(res.stdout, /自动回滚到 v0\.18\.3/);
      // Every earlier copied file must be restored and newly added file removed.
      assert.equal(readFileSync(join(extDir, 'a-first.js'), 'utf8'), '// v0.18.3 first\n');
      assert.equal(readFileSync(join(extDir, 'background.js'), 'utf8'), '// v0.18.3 bg\n');
      assert.equal(existsSync(join(extDir, 'b-new.js')), false);
      assert.equal(readFileSync(lockedFile, 'utf8'), 'old-locked');
      assert.equal(JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8')).version, '0.18.3');
    } finally {
      await server.close();
    }
  } finally {
    try { chmodSync(lockedFile, 0o666); } catch (_) {}
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Windows update.cmd upgrades a real buildExtensions output directory end-to-end', {
  skip: (process.platform !== 'win32' || !python) && 'Requires Windows and Python'
}, async () => {
  const { buildExtensions } = await import('../scripts/build-extensions.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'majsoul-real-build-update-'));
  try {
    const builtDir = join(tmp, 'built');
    const [agentDir] = buildExtensions(builtDir, { target: 'chromium' });
    const installDir = join(tmp, 'installed-agent');
    cpSync(agentDir, installDir, { recursive: true });

    // Downgrade installed copy to 0.18.0 so the real built version acts as the newer release.
    const realManifest = JSON.parse(readFileSync(join(agentDir, 'manifest.json'), 'utf8'));
    const nextVersion = realManifest.version;
    const prevManifest = { ...realManifest, version: '0.18.0' };
    writeFileSync(join(installDir, 'manifest.json'), JSON.stringify(prevManifest, null, 2) + '\n', 'utf8');

    // Pack the real built agent directory into a release ZIP.
    const { readdirSync, statSync } = require('node:fs');
    const collect = (dir, prefix = '') => {
      const out = [];
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const rel = prefix ? `${prefix}/${name}` : name;
        if (statSync(full).isDirectory()) out.push(...collect(full, rel));
        else out.push([rel, readFileSync(full)]);
      }
      return out;
    };
    const assetName = `majsoul-ai-analysis-and-review-agent-${nextVersion}.zip`;
    const zipPath = join(tmp, assetName);
    createZipWithPython(zipPath, collect(agentDir));
    const checksumText = `${sha256File(zipPath)}  ${assetName}\n`;

    const server = await startMockReleaseServer({
      '/releases/latest': { redirect: `/releases/tag/v${nextVersion}` },
      [`/releases/tag/v${nextVersion}`]: { status: 200, body: 'ok' },
      [`/releases/download/v${nextVersion}/SHA256SUMS-${nextVersion}.txt`]: { status: 200, body: checksumText },
      [`/releases/download/v${nextVersion}/${assetName}`]: { status: 200, body: readFileSync(zipPath) }
    });
    try {
      const res = await runWindowsUpdater(join(installDir, 'update.cmd'), { MJ_UPDATE_BASE_URL: server.baseUrl });
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.equal(JSON.parse(readFileSync(join(installDir, 'manifest.json'), 'utf8')).version, nextVersion);
      assert.equal(readFileSync(join(installDir, 'background.js'), 'utf8'), readFileSync(join(agentDir, 'background.js'), 'utf8'));
    } finally {
      await server.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
