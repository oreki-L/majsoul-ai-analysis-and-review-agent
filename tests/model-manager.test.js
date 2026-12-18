'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createManager } = require('../agent/model-manager.cjs');
const { createInstallation, verifyOwned, inventory, sha256, run, safeDirectory } = require('../agent/model-installation.cjs');
function request(manager, method, url, { token = manager.token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: manager.server.address().port, method, path: url, headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers } }, res => {
      let text = ''; res.on('data', chunk => { text += chunk; }); res.on('end', () => { let value; try { value = JSON.parse(text); } catch { value = text; } resolve({ code: res.statusCode, value, headers: res.headers }); });
    }); req.on('error', reject); req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}
async function fixture(t, overrides = {}) {
  const states = new Map(); let installs = 0, removes = 0, starts = 0, stops = 0;
  const installation = { root: 'managed-test-root', sourceFor: () => ({}), async inspect(id) { return { installed: states.get(id) || false, state: states.get(id) ? 'installed' : 'not-installed', error: null }; },
    async install(id, options) { installs++; if (overrides.install) await overrides.install(options); states.set(id, true); }, async remove(id) { removes++; states.delete(id); } };
  const manager = await createManager({ port: 0, installation, bridgeFactory: async (_installation, id, signal) => { starts++; if (overrides.start) await overrides.start(signal); return { url: 'http://127.0.0.1:1234/analyze', token: 'separate-engine-token', async close() { stops++; } }; } });
  t.after(() => manager.close());
  return { manager, states, counts: () => ({ installs, removes, starts, stops }) };
}
async function settled(manager) {
  for (let n = 0; n < 200; n++) { const status = manager.status(); if (status.operation?.state !== 'running') return status; await new Promise(r => setTimeout(r, 5)); }
  throw new Error('operation did not settle');
}
test('manager is explicitly idle; authentication, host and origin bind every API', async t => {
  const { manager, counts } = await fixture(t);
  assert.deepEqual(counts(), { installs: 0, removes: 0, starts: 0, stops: 0 });
  assert.equal(manager.status().bridge.state, 'stopped');
  assert.equal((await request(manager, 'GET', '/api/status', { token: 'bad' })).code, 401);
  assert.equal((await request(manager, 'GET', '/api/status', { headers: { Origin: 'https://evil.invalid' } })).code, 403);
  assert.equal((await request(manager, 'GET', '/api/status', { headers: { Host: 'evil.invalid' } })).code, 403);
  assert.equal((await request(manager, 'GET', '/api/status', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).code, 403);
  assert.equal((await request(manager, 'GET', '/api/status', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } })).code, 403);
  assert.equal((await request(manager, 'GET', '/', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' } })).code, 403);
  assert.equal((await request(manager, 'GET', '/', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } })).code, 200);
  const response = await request(manager, 'GET', '/api/status'); assert.equal(response.code, 200); assert.equal(response.value.format, 'local-model-manager-v1');
  assert.equal(response.headers['cache-control'], 'no-store');
});
test('fixed commands reject unverified profiles, arbitrary body and oversized requests', async t => {
  const { manager } = await fixture(t);
  for (const model of require('../agent/mortal-catalog.json').models.filter(model => model.installable === false)) assert.equal((await request(manager, 'POST', '/api/models/' + model.id + '/install', { body: {} })).code, 400);
  assert.equal((await request(manager, 'POST', '/api/models/unknown/install', { body: {} })).code, 400);
  assert.equal((await request(manager, 'POST', '/api/models/mortal-s42/install', { body: { url: 'https://evil.invalid' } })).code, 400);
  assert.equal((await request(manager, 'POST', '/api/models/mortal-s42/install', { body: ' '.repeat(1025) })).code, 413);
  assert.equal((await request(manager, 'POST', '/api/models/mortal-s42/start', { body: {} })).value.error, 'MODEL_NOT_INSTALLED');
});
test('install is observable and mutually exclusive; switch retains weights, delete stops only running model', async t => {
  let release; const barrier = new Promise(r => { release = r; });
  const { manager, counts } = await fixture(t, { install: () => barrier });
  const accepted = await request(manager, 'POST', '/api/models/mortal-s42/install', { body: {} }); assert.equal(accepted.code, 202); assert.equal(accepted.value.operation.state, 'running');
  assert.equal((await request(manager, 'POST', '/api/stop', { body: {} })).code, 409);
  release(); await settled(manager);
  await request(manager, 'POST', '/api/models/mortal-s42-onnx/install', { body: {} }); await settled(manager);
  await request(manager, 'POST', '/api/models/mortal-s42/start', { body: {} }); await settled(manager);
  assert.equal(manager.status().bridge.token, 'separate-engine-token'); assert.notEqual(manager.status().bridge.token, manager.token);
  await request(manager, 'POST', '/api/models/mortal-s42-onnx/start', { body: {} }); await settled(manager);
  assert.equal(counts().stops, 1); assert.equal(manager.status().models.find(p => p.id === 'mortal-s42').installed, true);
  await request(manager, 'POST', '/api/models/mortal-s42/remove', { body: {} }); await settled(manager); assert.equal(counts().stops, 1);
  await request(manager, 'POST', '/api/models/mortal-s42-onnx/remove', { body: {} }); await settled(manager); assert.equal(counts().stops, 2); assert.equal(manager.status().bridge.state, 'stopped');
});
test('failure is visible and shutdown aborts an active start', async t => {
  const f = await fixture(t, { install: async () => { throw Object.assign(new Error('sensitive path'), { code: 'DOWNLOAD_HASH_MISMATCH' }); } });
  await request(f.manager, 'POST', '/api/models/mortal-s42/install', { body: {} }); const failed = await settled(f.manager);
  assert.equal(failed.operation.error, 'DOWNLOAD_HASH_MISMATCH'); assert.equal(failed.models.find(p => p.id === 'mortal-s42').state, 'error');
  let aborted = false;
  const g = await fixture(t, { start: signal => new Promise((resolve, reject) => signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('ABORTED'), { code: 'ABORTED' })); }, { once: true })) });
  await request(g.manager, 'POST', '/api/models/mortal-s42/install', { body: {} }); await settled(g.manager);
  await request(g.manager, 'POST', '/api/models/mortal-s42/start', { body: {} });
  await g.manager.close(); assert.equal(aborted, true); assert.equal(g.manager.status().bridge.state, 'stopped');
});

test('fourth native profile stays idle and unavailable until its real release gate passes', async t => {
  const item = require('../agent/mortal-catalog.json').models.find(model => model.id === 'akagi-v3-native');
  const previous = { ...item }; Object.assign(item, { installable: false, status: 'pending' });
  t.after(() => Object.assign(item, previous));
  const { manager, counts } = await fixture(t);
  const profile = manager.status().models.find(model => model.id === 'akagi-v3-native');
  assert.equal(profile.runtimeKind, 'native');
  assert.equal(profile.installable, false);
  assert.equal(profile.installed, false);
  assert.equal(manager.status().runtimes.find(runtime => runtime.id === profile.runtimeId).kind, 'native');
  assert.equal((await request(manager, 'POST', '/api/models/akagi-v3-native/install', { body: {} })).value.error, 'PROFILE_NOT_VERIFIED');
  assert.equal((await request(manager, 'POST', '/pair/request', { body: { profile: profile.id, nonce: 'a'.repeat(64) }, headers: { Origin: 'chrome-extension://' + 'a'.repeat(32), 'X-Local-Pair': '1' } })).value.error, 'UNKNOWN_PROFILE');
  assert.deepEqual(counts(), { installs: 0, removes: 0, starts: 0, stops: 0 });
});

test('native single-slot switch and pairing deliver only the approved model analysis credential (mock driver)', async t => {
  const catalog = require('../agent/mortal-catalog.json');
  const profile = catalog.models.find(model => model.id === 'akagi-v3-native');
  assert.equal(catalog.defaultEnabled, false);
  assert.equal(profile.status, 'verified-experimental');
  assert.equal(profile.installable, true);
  assert.match(profile.scope, /四人半庄.*实验接入/);
  assert.equal(profile.runtimeKind, 'native');
  assert.equal(profile.defaultPort, 17345);
  assert.equal(profile.runtimeFamily, require('../agent/akagi-native-source.json').runtime.id);
  const { manager, counts } = await fixture(t);
  for (const id of ['akagi-v3-native', 'mortal-s42']) {
    await request(manager, 'POST', '/api/models/' + id + '/install', { body: {} }); await settled(manager);
  }
  await request(manager, 'POST', '/api/models/akagi-v3-native/start', { body: {} }); await settled(manager);
  const origin = 'chrome-extension://' + 'a'.repeat(32), nonce = 'b'.repeat(64);
  const pairing = await request(manager, 'POST', '/pair/request', { body: { profile: profile.id, nonce }, headers: { Origin: origin, 'X-Local-Pair': '1' } });
  assert.equal(pairing.code, 200);
  await request(manager, 'POST', '/api/pair/approve', { body: { id: pairing.value.id } });
  const claim = await request(manager, 'POST', '/pair/claim', { body: { id: pairing.value.id, nonce }, headers: { Origin: origin, 'X-Local-Pair': '1' } });
  assert.equal(claim.value.profile, profile.id);
  assert.equal(claim.value.apiKey, 'separate-engine-token');
  assert.ok(!JSON.stringify(claim.value).includes(manager.token));
  await request(manager, 'POST', '/api/models/mortal-s42/start', { body: {} }); await settled(manager);
  assert.equal(counts().stops, 1);
  assert.equal(manager.status().runningModelId, 'mortal-s42');
  assert.equal(manager.status().models.find(model => model.id === profile.id).installed, true);
  // Verify ONNX profile exposes dedicated lightweight onnx runtime family and port 17346.
  const onnx = manager.status().models.find(model => model.id === 'mortal-s42-onnx');
  assert.equal(onnx.runtimeKind, 'onnx');
  assert.equal(onnx.defaultPort, 17346);
  assert.equal(onnx.runtimeId, 'mortal-v4-onnx-win64-py3119-ort132');
  assert.equal(manager.status().runtimes.find(runtime => runtime.id === onnx.runtimeId).kind, 'onnx');
  assert.throws(() => require('../agent/engine-registry.cjs').driverFor('akagi-v2'), /UNKNOWN_PROFILE/);
  assert.throws(() => require('../agent/engine-registry.cjs').driverFor('voidshine-298k'), /UNKNOWN_PROFILE/);
});
test('managed deletion refuses unknown assets, symlinks and changed pinned weights', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-manager-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const install = createInstallation({ root });
  const dir = install.modelDir('mortal-s42-onnx'); await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'arbitrary.txt'), 'keep');
  await assert.rejects(install.remove('mortal-s42-onnx'));
  await fs.writeFile(path.join(dir, 'managed-install.json'), JSON.stringify({ format: 'managed-model-install-v1', profile: 'mortal-s42-onnx', files: await inventory(dir) }));
  await assert.rejects(verifyOwned(root, dir, 'mortal-s42-onnx'), /UNKNOWN_ASSET_REFUSED/);
  assert.equal(await sha256(path.join(dir, 'arbitrary.txt')), '6ca7ea2feefc88ecb5ed6356ed963f47dc9137f82526fdd25d618ea626d0803f');
  assert.equal(await fs.readFile(path.join(dir, 'arbitrary.txt'), 'utf8'), 'keep');
});
test('failed native prerequisite leaves no partial model and never starts runtime or downloads', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-atomic-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const toolkit = path.join(root, 'toolkit'); await fs.mkdir(toolkit);
  let downloads = 0; const install = createInstallation({ root: path.join(root, 'managed'), toolkit, download: async () => { downloads++; } });
  await assert.rejects(install.install('mortal-s42'), /TOOLKIT_ASSET_REQUIRED/);
  await assert.rejects(install.install('mortal-s42-onnx'), /TOOLKIT_ASSET_REQUIRED/);
  assert.equal(downloads, 0);
  assert.deepEqual(await fs.readdir(path.join(root, 'managed', 'models')), []);
  await assert.rejects(fs.access(path.join(root, 'managed', 'runtimes')), { code: 'ENOENT' });
});
test('managed profile symlink cannot target an outside directory for deletion', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-symlink-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const outside = path.join(root, 'outside'), managed = path.join(root, 'managed');
  await fs.mkdir(outside); await fs.writeFile(path.join(outside, 'user-data.txt'), 'keep'); await fs.mkdir(path.join(managed, 'models'), { recursive: true });
  await fs.symlink(outside, path.join(managed, 'models', 'mortal-s42'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(createInstallation({ root: managed }).remove('mortal-s42'), /MANAGED_PATH_REFUSED/);
  assert.equal(await fs.readFile(path.join(outside, 'user-data.txt'), 'utf8'), 'keep');
});
test('managed path checks accept canonical expansion without accepting links or root escape', async t => {
  const canonicalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'model-canonical-'));
  t.after(() => fs.rm(canonicalRoot, { recursive: true, force: true }));
  await fs.mkdir(path.join(canonicalRoot, 'models', 'mortal-s42'), { recursive: true });
  const aliasRoot = path.join(path.dirname(canonicalRoot), 'MODEL~1');
  const actualLstat = fs.lstat.bind(fs), actualRealpath = fs.realpath.bind(fs);
  // Model a filesystem-provided short-name alias, not a symbolic link. The
  // canonical root has a genuinely different prefix, as on Windows CI's TEMP.
  t.mock.method(fs, 'lstat', file => actualLstat(path.resolve(file) === aliasRoot ? canonicalRoot : file));
  t.mock.method(fs, 'realpath', file => actualRealpath(path.resolve(file) === aliasRoot ? canonicalRoot : file));
  await safeDirectory(aliasRoot, path.join(aliasRoot, 'models', 'mortal-s42'));
  await safeDirectory(aliasRoot, path.join(aliasRoot, 'models', 'not-installed'), true);
  await assert.rejects(safeDirectory(aliasRoot, path.join(aliasRoot, '..', 'outside'), true), /MANAGED_PATH_REFUSED/);
  await assert.rejects(safeDirectory(aliasRoot, aliasRoot), /MANAGED_PATH_REFUSED/);
  const outside = path.join(canonicalRoot, 'outside'); await fs.mkdir(outside);
  await fs.symlink(outside, path.join(canonicalRoot, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(safeDirectory(aliasRoot, path.join(aliasRoot, 'linked', 'child'), true), /MANAGED_PATH_REFUSED/);
  await assert.rejects(safeDirectory(path.join(canonicalRoot, 'linked'), path.join(canonicalRoot, 'linked', 'child'), true), /MANAGED_PATH_REFUSED/);
});
test('Windows real path spelling and short aliases preserve asset safety', { skip: process.platform !== 'win32' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'Model Manager Alias ')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'Models', 'mortal-s42'), { recursive: true });
  const caseAlias = root.toUpperCase();
  assert.notEqual(caseAlias, await fs.realpath(root));
  await safeDirectory(caseAlias, path.join(caseAlias, 'models', 'mortal-s42'));
  const { execFileSync } = require('node:child_process');
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const shortAlias = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder(${quote(root)}).ShortPath`], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
  assert.ok(shortAlias);
  await safeDirectory(shortAlias, path.join(shortAlias, 'Models', 'mortal-s42'));
  await safeDirectory(shortAlias, path.join(shortAlias, 'models', 'new-model'), true);
  const install = createInstallation({ root: shortAlias });
  await fs.writeFile(path.join(root, 'Models', 'mortal-s42', 'user.txt'), 'keep');
  await assert.rejects(install.remove('mortal-s42'), error => error.code === 'ENOENT');
  assert.equal(await fs.readFile(path.join(root, 'Models', 'mortal-s42', 'user.txt'), 'utf8'), 'keep');
});
for (const mode of ['abort', 'timeout']) test('installer subprocess ' + mode + ' awaits child and grandchild cleanup', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-process-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const record = path.join(root, 'pids.json');
  const code = "const fs=require('node:fs');const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});fs.writeFileSync(process.argv[1],JSON.stringify([process.pid,child.pid]));setInterval(()=>{},1000)";
  const controller = new AbortController();
  const operation = run(process.execPath, ['-e', code, record], controller.signal, mode === 'timeout' ? 800 : 20000);
  const failure = assert.rejects(operation, new RegExp(mode === 'timeout' ? 'SUBPROCESS_TIMEOUT' : 'ABORTED'));
  let pids;
  for (let n = 0; n < 100; n++) { try { pids = JSON.parse(await fs.readFile(record, 'utf8')); break; } catch {} await new Promise(r => setTimeout(r, 5)); }
  assert.ok(pids, 'subprocess wrote both PIDs before cancellation');
  if (mode === 'abort') controller.abort();
  await failure;
  for (const pid of pids) await assertProcessTerminated(pid);
});

async function assertProcessTerminated(pid) {
  try { process.kill(pid, 0); }
  catch (error) { assert.equal(error.code, 'ESRCH'); return; }
  assert.equal(process.platform, 'linux', 'PID ' + pid + ' must be gone when operation settles');
  let stat;
  try { stat = await fs.readFile('/proc/' + pid + '/stat', 'utf8'); }
  catch (error) { assert.equal(error.code, 'ENOENT'); return; }
  const state = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0];
  assert.ok(state === 'Z' || state === 'X', 'PID ' + pid + ' must be terminated, observed state ' + state);
}

test('Linux cleanup waits for a live group descendant after its direct child exits', { skip: process.platform !== 'linux' }, async t => {
  const { spawn } = require('node:child_process');
  const { once } = require('node:events');
  const { killTree } = require('../agent/mortal-process.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'model-group-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const record = path.join(root, 'pid');
  const code = "const {spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});fs.writeFileSync(process.argv[1],String(child.pid));child.unref()";
  const child = spawn(process.execPath, ['-e', code, record], { detached: true, stdio: 'ignore' });
  await once(child, 'close');
  const descendant = Number(await fs.readFile(record, 'utf8'));
  const kill = process.kill.bind(process);
  t.after(() => { try { kill(-child.pid, 'SIGKILL'); } catch {} });
  process.kill(descendant, 0);
  let delivered = false, signalTimer;
  t.after(() => clearTimeout(signalTimer));
  // Hold back the group signal to expose the period where the leader has
  // exited but its descendant is still executing. Cleanup must await it.
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid === -child.pid && signal === 'SIGKILL') {
      signalTimer = setTimeout(() => { delivered = true; kill(pid, signal); }, 60);
      return true;
    }
    return kill(pid, signal);
  });
  await killTree(child);
  assert.equal(delivered, true, 'cleanup must not settle while the descendant is alive');
  await assertProcessTerminated(descendant);
});
