'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAccess } = require('./manager-access.cjs');
const catalog = require('./mortal-catalog.json');
const { createInstallation, verifyOwned } = require('./model-installation.cjs');
const { driverFor } = require('./engine-registry.cjs');
const { createEngineServer } = require('./engine-server.cjs');
const fail = code => Object.assign(new Error(code), { code });
function publicError(e) { return /^[A-Z][A-Z0-9_]{1,70}$/.test(e.code || e.message) ? (e.code || e.message) : 'MODEL_OPERATION_FAILED'; }
async function startBridge(installation, id, signal, { onStage = () => {} } = {}) {
  const dir = installation.modelDir(id), driver = driverFor(id);
  const python = driver.runtimeKind === 'python' ? installation.pythonFor(id) : null;
  onStage('verify-model');
  await verifyOwned(installation.root, dir, id);
  onStage('verify-runtime');
  await installation.verifyRuntime(id);
  onStage('load-model');
  let runner, identity;
  if (driver.runnerKind === 'akagi-v2') {
    const local = require('./akagi-local.cjs');
    const config = local.runtimeConfig({ dir, python }); config.args.unshift('-B');
    const inner = require('./mjai-process.cjs').createRunner(config);
    const controllers = new Set(); let closed = false;
    runner = { async infer(request, { signal: external } = {}) {
      if (closed) throw fail('CLOSED'); const controller = new AbortController(); controllers.add(controller);
      try { return await inner.infer(request, { signal: external ? AbortSignal.any([external, controller.signal]) : controller.signal }); }
      finally { controllers.delete(controller); }
    }, async close() { closed = true; for (const controller of controllers) controller.abort(); while (controllers.size) await new Promise(r => setTimeout(r, 10)); } };
    const source = local.source;
    try {
      const request = local.sampleRequest(), result = await runner.infer(request, { signal });
      if (result.action.type !== 'dahai' || result.action.actor !== 0 || !request.events[1].tehais[0].concat('1m').includes(result.action.pai)) throw fail('REAL_INFERENCE_INVALID_ACTION');
    } catch (e) { await runner.close(); throw e; }
    identity = { model: source.profile, runtime: 'windows-py311-torch2.7.0', checkpoint: source.files.find(f => f.name === 'mortal.pth').sha256, sourceCommit: source.commit };
  } else if (driver.runnerKind === 'akagi-native') {
    const local = require('./akagi-native-local.cjs');
    const config = local.runtimeConfig({ dir, runtimeDir: installation.runtimeDir(id) });
    runner = require('./akagi-native-process.cjs').createAkagiNativeRunner(config);
    const abort = () => { runner.close().catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      identity = await runner.start();
      onStage('warmup');
      const request = local.sampleRequest();
      const result = await runner.infer(request, { signal });
      const hand = request.events.find(event => event.type === 'start_kyoku')?.tehais?.[request.seat] || [];
      const drawn = request.events.at(-1);
      if (drawn?.type !== 'tsumo' || drawn.actor !== request.seat || result.action?.type !== 'dahai' || result.action.actor !== request.seat || typeof result.action.tsumogiri !== 'boolean' || result.followUp || !hand.concat(drawn.pai).includes(result.action.pai) || (result.action.tsumogiri && result.action.pai !== drawn.pai)) throw fail('REAL_INFERENCE_INVALID_ACTION');
      const expected = config.identity;
      if (!expected || !identity || ['model', 'runtime', 'checkpoint', 'sourceCommit'].some(key => identity[key] !== expected[key]) || !result.identity || ['model', 'runtime', 'checkpoint', 'sourceCommit'].some(key => result.identity[key] !== expected[key])) throw fail('ENGINE_IDENTITY_MISMATCH');
    } catch (error) { await runner.close(); throw error; }
    finally { signal?.removeEventListener('abort', abort); }
  } else if (driver.runnerKind === 'mortal-v4') {
    const local = require('./mortal-local.cjs');
    const config = local.runtimeConfig({ dir, python, profile: id }); config.args.unshift('-B');
    runner = require('./mortal-process.cjs').createMortalRunner(config);
    const abort = () => { runner.close().catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try { await runner.start(); onStage('warmup'); await runner.infer(require('./mortal-sample.cjs').sampleRequest(), { signal }); }
    catch (e) { await runner.close(); throw e; }
    finally { signal?.removeEventListener('abort', abort); }
  } else throw fail('UNSUPPORTED_ENGINE_DRIVER');
  if (signal?.aborted) { await runner.close(); throw fail('ABORTED'); }
  const service = createEngineServer({ runner, identity });
  onStage('listen');
  try { await new Promise((resolve, reject) => { service.server.once('error', reject); service.server.listen(driver.defaultPort, '127.0.0.1', resolve); }); }
  catch (e) { await service.close(); throw e; }
  return { ...service, get pid() { return runner.pid; }, get ready() { return runner.ready !== false; }, url: `http://127.0.0.1:${service.server.address().port}/analyze` };
}
async function createManager({ root = path.join(__dirname, '../research/evidence/managed-models'), toolkit, port = 17343, token = crypto.randomBytes(32).toString('hex'), installation, bridgeFactory = startBridge, accessOptions } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || typeof token !== 'string' || token.length < 16 || /[\r\n]/.test(token)) throw fail('INVALID_CONFIGURATION');
  installation ||= createInstallation({ root, toolkit });
  let operation = null, bridge = { state: 'stopped', profile: null, url: null, token: null, error: null }, active = null, pending = null, closing = false;
  const states = new Map();
  const runtimeStates = new Map();
  async function refreshRuntimes() { for (const family of new Set(catalog.models.map(p => p.runtimeFamily).filter(Boolean))) runtimeStates.set(family, installation.runtimeStatus ? await installation.runtimeStatus(family) : { installed: false, state: 'not-installed' }); }
  for (const p of catalog.models) states.set(p.id, await installation.inspect(p.id));
  await refreshRuntimes();
  const access = createAccess(accessOptions);
  const rawSecret = Buffer.from(token);
  const secret = Buffer.from('Bearer ' + token);
  function status() {
    const currentBridge = bridge.state === 'running' && active?.ready === false ? { ...bridge, state: 'error', error: 'ENGINE_UNAVAILABLE' } : bridge;
    return { format: 'local-model-manager-v1', defaultEnabled: false, root: installation.root, dataDir: installation.root, runningModelId: currentBridge.state === 'running' ? bridge.profile : null,
      models: catalog.models.map(p => {
        let source = {}; try { source = installation.sourceFor(p.id); } catch {}
        const driver = driverFor(p.id);
        const weight = source.files?.find(f => f.name === driver.weightAsset);
        return { ...p, installable: p.installable !== false && ['verified-experimental', 'verified'].includes(p.status), ...states.get(p.id), assets: (source.files || []).map(file => ({ name: file.name, role: file.name === driver.weightAsset ? 'weight' : 'support', size: file.size || null })), weightBytes: weight?.size || p.weightBytes || null, runtimeKind: driver.runtimeKind, sourceUrl: driver.sourceUrl, license: source.license || null, scope: p.scope || (p.id === 'akagi-v2' ? '四麻弱示例' : ['verified-experimental', 'verified'].includes(p.status) ? '四人半庄' : '适用范围待验证'), runtimeId: p.runtimeFamily || null, verification: p.status };
      }), runtimes: [...runtimeStates].map(([id, state]) => ({ id, kind: driverFor(catalog.models.find(p => p.runtimeFamily === id).id).runtimeKind, ...state, models: catalog.models.filter(p => p.runtimeFamily === id).map(p => p.id), retainedOnModelDelete: true })), operation, pairing: access.pending(), managePairing: access.pendingManage(), bridge: { ...currentBridge } };
  }
  async function stop() { bridge = { ...bridge, state: active ? 'stopping' : 'stopped' }; if (active) await active.close(); active = null; bridge = { state: 'stopped', profile: null, url: null, token: null, error: null }; }
  function begin(action, id, { pairId = null } = {}) {
    if (closing) throw fail('MANAGER_CLOSING');
    if (pending) throw fail('MANAGER_BUSY');
    const p = id && catalog.models.find(p => p.id === id);
    if (id && !p) throw fail('UNKNOWN_PROFILE');
    if (['install', 'start', 'pair-prepare'].includes(action) && (p.installable === false || !['verified-experimental', 'verified'].includes(p.status))) throw fail('PROFILE_NOT_VERIFIED');
    if (action === 'start' && !states.get(id)?.installed) throw fail('MODEL_NOT_INSTALLED');
    if (action === 'pair-prepare') {
      if (!pairId || !access.setPreparing(pairId, true)) throw fail('PAIR_EXPIRED_OR_REJECTED');
    }
    const controller = new AbortController();
    const initialModelState = action === 'pair-prepare'
      ? (states.get(id)?.installed ? 'starting' : 'installing')
      : { install: 'installing', remove: 'removing', start: 'starting' }[action];
    operation = { id: crypto.randomUUID(), profile: id || null, action, state: 'running', error: null, ...(action === 'pair-prepare' ? { stage: states.get(id)?.installed ? 'verify-model' : 'install', stageStartedAt: Date.now() } : {}) };
    if (id) states.set(id, { ...states.get(id), state: initialModelState, error: null });
    pending = { controller, promise: null };
    pending.promise = (async () => {
      // Yield so the accepted response always exposes the running operation.
      await new Promise(resolve => setImmediate(resolve));
      let outcome = 'succeeded', failure = null, startedBridge = false;
      try {
        if (action === 'stop') await stop();
        else if (action === 'install') await installation.install(id, { signal: controller.signal });
        else if (action === 'remove') { if (bridge.profile === id) await stop(); await installation.remove(id); }
        else if (action === 'start') {
          startedBridge = true;
          await stop(); bridge = { state: 'starting', profile: id, url: null, token: null, error: null };
          active = await bridgeFactory(installation, id, controller.signal, { onStage(stage) { operation = { ...operation, stage, stageStartedAt: Date.now() }; } });
          bridge = { state: 'running', profile: id, url: active.url, token: active.token, error: null };
        } else if (action === 'pair-prepare') {
          if (!states.get(id)?.installed) {
            operation = { ...operation, stage: 'install', stageStartedAt: Date.now() };
            await installation.install(id, { signal: controller.signal });
            await refreshRuntimes();
            states.set(id, await installation.inspect(id));
          }
          if (!(bridge.state === 'running' && bridge.profile === id && active?.ready !== false)) {
            startedBridge = true;
            states.set(id, { ...states.get(id), state: 'starting', error: null });
            await stop(); bridge = { state: 'starting', profile: id, url: null, token: null, error: null };
            active = await bridgeFactory(installation, id, controller.signal, { onStage(stage) { operation = { ...operation, stage, stageStartedAt: Date.now() }; } });
            bridge = { state: 'running', profile: id, url: active.url, token: active.token, error: null };
          }
          access.approve(pairId, status().bridge);
        }
      } catch (e) {
        const error = publicError(e); outcome = 'failed'; failure = error;
        if (id) states.set(id, { ...states.get(id), state: 'error', error });
        if (startedBridge) bridge = { state: 'error', profile: id, url: null, token: null, error };
      } finally {
        if (pairId) access.setPreparing(pairId, false);
        await refreshRuntimes();
        if (id && outcome !== 'failed') states.set(id, await installation.inspect(id));
        if (bridge.state === 'running') states.set(bridge.profile, { ...states.get(bridge.profile), state: 'running' });
        for (const [profile, state] of states) if (state.state === 'running' && bridge.profile !== profile) states.set(profile, { ...state, state: 'installed' });
        operation = { ...operation, state: outcome, error: failure }; pending = null;
      }
    })();
  }
  const server = http.createServer(async (req, res) => {
    const reply = (code, data, type = 'application/json') => {
      const body = type === 'application/json' ? JSON.stringify(data) : data;
      if (Buffer.byteLength(body) > 1024 * 1024) { res.writeHead(500); res.end(); return; }
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" }); res.end(body);
    };
    const host = '127.0.0.1:' + server.address().port;
    const sameOrigin = req.headers.origin === 'http://' + host;
    const isExtensionOrigin = value => /^chrome-extension:\/\/[a-p]{32}$/.test(value || '') || /^moz-extension:\/\/[0-9a-f-]{36}$/.test(value || '');
    async function json() {
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw fail('JSON_REQUIRED');
      let text = ''; for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 1024) throw fail('BODY_LIMIT'); }
      return JSON.parse(text);
    }
    if (req.url.startsWith('/pair/')) {
      const origin = req.headers.origin;
      if (req.headers.host !== host || !isExtensionOrigin(origin)) { reply(403, { error: 'ORIGIN_REJECTED' }); return; }
      res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        if (req.headers['access-control-request-method'] !== 'POST' || (req.headers['access-control-request-headers'] || '').split(',').some(h => !['content-type', 'x-local-pair'].includes(h.trim().toLowerCase()))) { reply(403, { error: 'PREFLIGHT_REJECTED' }); return; }
        res.setHeader('Access-Control-Allow-Methods', 'POST'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Local-Pair'); reply(204, '','text/plain'); return;
      }
      if (req.method !== 'POST' || req.headers['x-local-pair'] !== '1') { reply(403, { error: 'PAIR_HEADER_REQUIRED' }); return; }
      try {
        const body = await json();
        if (req.url === '/pair/request') { if (!catalog.models.some(p => p.id === body.profile && p.installable !== false && ['verified-experimental', 'verified'].includes(p.status))) throw fail('UNKNOWN_PROFILE'); reply(200, { id: access.request(origin, body.nonce, body.profile), expiresIn: 120 }); }
        else if (req.url === '/pair/claim') {
          const claimed = access.claim(body.id, origin, body.nonce, status().bridge);
          if (claimed.preparing === true && typeof operation?.stage === 'string' && ['install', 'verify-model', 'verify-runtime', 'load-model', 'warmup', 'listen'].includes(operation.stage)) claimed.stage = operation.stage;
          reply(200, claimed);
        }
        else if (req.url === '/pair/manage/request') {
          reply(200, { id: access.requestManage(origin, body.nonce), expiresIn: 120 });
        }
        else if (req.url === '/pair/manage/claim') {
          reply(200, access.claimManage(body.id, origin, body.nonce));
        }
        else if (req.url === '/pair/manage/exchange') {
          const submitted = typeof body?.token === 'string' ? body.token.trim() : '';
          const given = Buffer.from(submitted);
          if (!submitted || given.length !== rawSecret.length || !crypto.timingSafeEqual(rawSecret, given)) {
            reply(401, { error: 'INVALID_MANAGEMENT_TOKEN' });
            return;
          }
          reply(200, access.issueExtSession(origin));
        }
        else reply(404, { error: 'NOT_FOUND' });
      } catch (e) { reply(400, { error: publicError(e) }); }
      return;
    }
    const isExtApi = req.url.startsWith('/api/') && req.headers.host === host && isExtensionOrigin(req.headers.origin);
    let extAuthorized = false, extToken = '';
    if (isExtApi) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        const requestedMethod = req.headers['access-control-request-method'];
        const requestedHeaders = (req.headers['access-control-request-headers'] || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
        if (!['GET', 'POST'].includes(requestedMethod) || requestedHeaders.some(h => !['authorization', 'content-type', 'x-manager-request'].includes(h))) { reply(403, { error: 'PREFLIGHT_REJECTED' }); return; }
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Manager-Request'); reply(204, '', 'text/plain'); return;
      }
      const authHeader = req.headers.authorization || '';
      extToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      extAuthorized = req.headers['x-manager-request'] === '1' && access.extSession(extToken, req.headers.origin);
      if (!extAuthorized) { reply(401, { error: 'UNAUTHORIZED' }); return; }
    }
    const isDocumentNavigation = req.method === 'GET' && (req.url === '/' || req.url === '/index.html') && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
    if (!extAuthorized && (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host) || (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']) && !(isDocumentNavigation && req.headers.origin === undefined)))) { reply(403, { error: 'ORIGIN_REJECTED' }); return; }
    if (req.url === '/session' && req.method === 'POST') {
      if (!sameOrigin || req.headers['x-manager-request'] !== '1') { reply(403, { error: 'ORIGIN_REJECTED' }); return; }
      try { const body = await json(); const cookie = access.exchange(body.ticket); if (!cookie) throw fail('TICKET_EXPIRED'); res.setHeader('Set-Cookie', cookie); reply(200, { ok: true }); }
      catch (e) { reply(401, { error: publicError(e) }); } return;
    }
    if (req.url.startsWith('/api/')) {
      const given = Buffer.from(req.headers.authorization || '');
      const bearer = !extAuthorized && given.length === secret.length && crypto.timingSafeEqual(secret, given);
      if (!extAuthorized && !bearer && (!access.session(req) || (req.method !== 'GET' && (!sameOrigin || req.headers['x-manager-request'] !== '1')))) { reply(401, { error: 'UNAUTHORIZED' }); return; }
      if (req.method === 'GET' && req.url === '/api/status') { reply(200, status()); return; }
      if (req.method !== 'POST') { reply(405, { error: 'METHOD_NOT_ALLOWED' }); return; }
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') { reply(415, { error: 'JSON_REQUIRED' }); return; }
      try {
        let bytes = 0, text = '';
        for await (const chunk of req) { bytes += chunk.length; if (bytes > 1024) { reply(413, { error: 'BODY_LIMIT' }); return; } text += chunk; }
        const body = JSON.parse(text);
        if (req.url === '/api/pair/manage/approve') {
          if (extAuthorized) { reply(403, { error: 'EXT_CANNOT_SELF_APPROVE' }); return; }
          access.approveManage(body.id); reply(200, status()); return;
        }
        if (req.url === '/api/ext/disconnect') {
          if (!extAuthorized) { reply(403, { error: 'EXT_SESSION_REQUIRED' }); return; }
          access.revokeExtSession(extToken, req.headers.origin); reply(200, { ok: true }); return;
        }
        if (req.url === '/api/pair/approve') { access.approve(body.id, status().bridge); reply(200, status()); return; }
        if (req.url === '/api/pair/prepare') {
          const pair = access.get(body.id);
          if (!pair || pair.approved) throw fail('PAIR_EXPIRED_OR_REJECTED');
          const current = status();
          if (current.bridge.state === 'running' && current.bridge.profile === pair.profile) {
            access.approve(pair.id, current.bridge);
            reply(200, status());
            return;
          }
          begin('pair-prepare', pair.profile, { pairId: pair.id });
          reply(202, status());
          return;
        }
        if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).length) { reply(400, { error: 'EMPTY_OBJECT_REQUIRED' }); return; }
        const match = /^\/api\/models\/([a-z0-9-]+)\/(install|remove|delete|start)$/.exec(req.url);
        if (req.url === '/api/stop') begin('stop');
        else if (match) begin(match[2] === 'delete' ? 'remove' : match[2], match[1]);
        else { reply(404, { error: 'NOT_FOUND' }); return; }
        reply(202, status());
      } catch (e) { const code = publicError(e); reply(code === 'MANAGER_BUSY' ? 409 : 400, { error: code }); }
      return;
    }
    const resources = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };
    if (req.method !== 'GET' || !Object.hasOwn(resources, req.url)) { reply(404, { error: 'NOT_FOUND' }); return; }
    try { const [file, type] = resources[req.url]; reply(200, await fs.readFile(path.join(__dirname, 'model-manager-ui', file)), type); }
    catch { reply(404, { error: 'RESOURCE_NOT_FOUND' }); }
  });
  server.requestTimeout = 10000; server.headersTimeout = 5000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { server, token, status, launchUrl() { return `http://127.0.0.1:${server.address().port}/#ticket=${access.ticket()}`; }, async close() {
    closing = true; pending?.controller.abort(); if (pending) await pending.promise; await stop();
    server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve));
  } };
}
async function openBrowser(url) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\/(?:#(?:ticket=[a-f0-9]{64}|reused=1))?$/.test(url)) throw fail('INVALID_LAUNCH_URL');
  const { execFile } = require('node:child_process');
  // Pass a fixed, validated URL to PowerShell without cmd.exe or shell interpolation.
  const executable = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process -FilePath '${url}' -WindowStyle Hidden`] : [url];
  await new Promise((resolve, reject) => execFile(executable, args, { windowsHide: true }, error => error ? reject(fail('BROWSER_OPEN_FAILED')) : resolve()));
}
async function main(argv, { opener = openBrowser, managerFactory = createManager } = {}) {
  const options = {};
  if (argv.includes('--help')) { console.log('Usage: node agent/model-manager.cjs [--root MANAGED_DIR] [--toolkit LOCAL_TOOLKIT_DIR] [--port 17343] [--open]\nExplicit local manager only; no downloads or inference until requested in the UI.'); return; }
  let open = false;
  while (argv.length) { const flag = argv.shift(); if (flag === '--open') { open = true; continue; } if (!['--root', '--toolkit', '--port'].includes(flag) || !argv.length) throw fail('INVALID_ARGUMENTS'); options[flag.slice(2)] = flag === '--port' ? Number(argv.shift()) : argv.shift(); }
  let manager;
  try { manager = await managerFactory(options); }
  catch (error) {
    if (open && error.code === 'EADDRINUSE') {
      const existingPort = options.port ?? 17343;
      await opener(`http://127.0.0.1:${existingPort}/#reused=1`);
      console.log(`Manager already running on http://127.0.0.1:${existingPort}/; opened its page.`);
      console.log('检测到已有管理服务正在运行，未重新签发登录会话。若管理页提示 UNAUTHORIZED（例如旧服务未带 --open 启动、浏览器曾重启或切换了浏览器/配置文件），请先关闭原来的管理终端或占用端口的旧进程，再重新双击 start.cmd。');
      return;
    }
    throw error;
  }
  console.log(`Model manager: http://127.0.0.1:${manager.server.address().port}/`);
  try {
    if (open) {
      await opener(manager.launchUrl());
      console.log(`Management bearer token (fallback for another browser/profile; not saved): ${manager.token}`);
      console.log('若扩展所在浏览器未自动登录（跨浏览器、不同配置文件或无痕窗口），可直接在扩展设置页粘贴上方管理 Token 免跳转接管，或回到默认浏览器管理页确认/手动连接。');
    } else console.log(`Management bearer token (advanced manual access; not saved): ${manager.token}`);
  } catch (error) { await manager.close(); throw error; }
  let stopping = false; const shutdown = () => { if (stopping) return; stopping = true; manager.close().catch(() => { process.exitCode = 1; }); };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown);
}
module.exports = { createManager, startBridge, main };
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(publicError(e)); process.exitCode = 1; });
