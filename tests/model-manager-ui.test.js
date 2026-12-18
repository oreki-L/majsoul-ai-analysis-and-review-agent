'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const UI = require('../agent/model-manager-ui/app.js');
const source = fs.readFileSync(require.resolve('../agent/model-manager-ui/app.js'), 'utf8');
const blank = () => ({ format: 'local-model-manager-v1', models: [], operation: null, bridge: { state: 'stopped', profile: null, url: null, token: null } });
function page(respond = () => ({ ok: true, json: async () => blank() }), location) {
  const nodes = new Map(), requests = [], timers = [], history = [];
  function node(tag = 'div') { return { tag, value: '', hidden: false, disabled: false, children: [], className: '', textContent: '', classList: { toggle() {} }, append(...items) { this.children.push(...items); }, replaceChildren(...items) { this.children = items; }, setAttribute() {}, addEventListener(name, fn) { this['on' + name] = fn; } }; }
  for (const id of ['access', 'pairing', 'message', 'workspace', 'connection', 'disconnect', 'runningState', 'stop', 'analysisConfig', 'analysisEndpoint', 'analysisToken', 'dataDirectory', 'directorySummary', 'models', 'runtimes', 'refresh', 'connectForm', 'connect', 'managementToken', 'copyEndpoint', 'copyToken']) nodes.set(id, node());
  nodes.get('workspace').hidden = true;
  const context = vm.createContext({ URL, URLSearchParams, ...(location ? { location, history: { replaceState(...args) { history.push(args); } } } : {}), document: { getElementById: id => nodes.get(id), createElement: node }, setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {}, addEventListener() {}, fetch: async (url, options) => { requests.push({ url, options }); return respond(url, options); }, navigator: { clipboard: { writeText: async () => {} } } });
  vm.runInContext(source, context);
  return { requests, nodes, timers, history, el: id => nodes.get(id), async connect(token) { nodes.get('managementToken').value = token; nodes.get('connectForm').onsubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); } };
}
test('zero models and pending entries are valid; no model can start without verified installation', () => {
  assert.deepEqual(UI.actions({ id: 'pending', installable: false, installed: false }, blank()), { install: false, remove: false, start: false, running: false });
  assert.equal(UI.actions({ id: 'v4', installable: true, installed: false }, blank()).start, false);
  assert.equal(UI.actions({ id: 'v4', installable: true, installed: true, state: 'invalid' }, blank()).start, false);
  const running = { ...blank(), bridge: { state: 'running', profile: 'v4' } };
  assert.equal(UI.actions({ id: 'v4', installable: true, installed: true }, running).remove, false);
  assert.equal(UI.actions({ id: 'v2', installable: true, installed: true }, running).start, true);
  assert.equal(UI.actions({ id: 'v2', installable: true, installed: true }, { ...running, operation: { state: 'running' } }).start, false);
});
test('page never contacts manager before explicit connection; token is only sent in Authorization', async () => {
  const p = page(); assert.equal(p.requests.length, 0);
  await p.connect('MANAGEMENT_SECRET');
  assert.equal(p.requests.length, 1); assert.equal(p.requests[0].url, '/api/status');
  assert.equal(p.requests[0].options.headers.Authorization, 'Bearer MANAGEMENT_SECRET');
  assert.equal(p.el('managementToken').value, ''); assert.equal(p.el('workspace').hidden, false);
  assert.equal(p.el('message').textContent, '');
  assert.match(p.el('directorySummary').textContent, /已安装 0 个/);
  p.el('disconnect').onclick(); assert.equal(p.el('workspace').hidden, true); assert.equal(p.el('analysisToken').value, '');
});
test('analysis credential is separate, disappears after stopping, and installation does not imply success', async () => {
  let state = { ...blank(), models: [{ id: 'v4', name: 'test', installable: true, installed: true, state: 'running' }], bridge: { state: 'running', profile: 'v4', url: 'http://127.0.0.1:17342/analyze', token: 'ANALYSIS_SECRET' } };
  const p = page((url, options) => { if (options.method === 'POST') state = { ...state, operation: { profile: 'v4', action: 'stop', state: 'running' }, bridge: { state: 'stopping' } }; return { ok: true, json: async () => state }; });
  await p.connect('MANAGEMENT_SECRET'); assert.equal(p.el('analysisToken').value, 'ANALYSIS_SECRET');
  await p.el('stop').onclick();
  assert.equal(p.requests[1].url, '/api/stop'); assert.equal(p.requests[1].options.body, '{}');
  assert.equal(p.el('analysisToken').value, ''); assert.equal(p.el('analysisConfig').hidden, true);
  assert.match(p.el('message').textContent, /等待状态更新/); assert.doesNotMatch(p.el('message').textContent, /已完成/);
});
test('failed API operation reports failure without changing local installation state', async () => {
  const state = { ...blank(), models: [{ id: 'v4', name: 'test', installable: true, installed: false, state: 'not-installed' }] };
  const p = page((url, options) => options.method === 'POST' ? { ok: false, json: async () => ({ error: 'DOWNLOAD_HASH_MISMATCH' }) } : { ok: true, json: async () => state });
  await p.connect('M'); const card = p.el('models').children[0], buttons = card.children.at(-1);
  await buttons.children[0].onclick(); assert.match(p.el('message').textContent, /DOWNLOAD_HASH_MISMATCH/);
  assert.equal(p.el('models').children[0].children.at(-1).children[1].disabled, true);
});
test('untrusted catalog links never use script or plain HTTP URLs', () => {
  assert.equal(UI.safeLink('javascript:alert(1)'), null); assert.equal(UI.safeLink('http://example.com'), null);
  assert.equal(UI.safeLink('https://huggingface.co/a/b'), 'https://huggingface.co/a/b'); assert.equal(UI.size(null), '大小待确认');
});


test('launch clears fragment, exchanges one-use ticket and uses same-origin cookie for status and refresh', async () => {
  const p = page((url, options) => ({ ok: true, json: async () => url === '/session' ? { ok: true } : blank() }), { hash: '#ticket=' + 'a'.repeat(64), pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.history[0][2], '/');
  assert.deepEqual(p.requests.map(r => r.url), ['/session', '/api/status']);
  assert.equal(p.requests[0].options.headers['X-Manager-Request'], '1');
  assert.equal(p.requests[0].options.credentials, 'same-origin');
  assert.equal(p.requests[1].options.headers.Authorization, undefined);
  assert.equal(p.el('workspace').hidden, false);
  await p.el('refresh').onclick();
  assert.equal(p.requests.at(-1).url, '/api/status');
  const reload = page(undefined, { hash: '', pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reload.requests.map(r => r.url), ['/api/status']);
  assert.equal(reload.requests[0].options.credentials, 'same-origin');
});

test('expired launch ticket cannot query or mutate models and gives a restart instruction', async () => {
  const p = page(() => ({ ok: false, json: async () => ({ error: 'TICKET_EXPIRED' }) }), { hash: '#ticket=' + 'b'.repeat(64), pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(p.requests.map(r => r.url), ['/session']);
  assert.equal(p.el('workspace').hidden, true); assert.match(p.el('message').textContent, /过期|重新打开/);
});

test('missing cookie 401 explains cross-browser/profile causes and manual token fallback; bad manual token says token invalid', async () => {
  const noCookie = page(() => ({ ok: false, status: 401, json: async () => ({ error: 'UNAUTHORIZED' }) }), { hash: '', pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(noCookie.el('workspace').hidden, true);
  assert.equal(noCookie.el('access').hidden, false);
  assert.match(noCookie.el('message').textContent, /UNAUTHORIZED/);
  assert.match(noCookie.el('message').textContent, /跨浏览器.*不同配置文件.*无痕窗口/);
  assert.match(noCookie.el('message').textContent, /管理 Token/);

  const badToken = page(() => ({ ok: false, status: 401, json: async () => ({ error: 'UNAUTHORIZED' }) }));
  await badToken.connect('WRONG_TOKEN');
  assert.equal(badToken.el('workspace').hidden, true);
  assert.match(badToken.el('message').textContent, /管理 Token 无效或服务已重启/);
});

test('reused port launch clears #reused=1, connects seamlessly when session exists, and gives targeted port-in-use guidance on 401', async () => {
  const ok = page(() => ({ ok: true, json: async () => blank() }), { hash: '#reused=1', pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ok.history[0][2], '/');
  assert.equal(ok.el('workspace').hidden, false);

  const stale = page(() => ({ ok: false, status: 401, json: async () => ({ error: 'UNAUTHORIZED' }) }), { hash: '#reused=1', pathname: '/' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stale.history[0][2], '/');
  assert.equal(stale.el('workspace').hidden, true);
  assert.match(stale.el('message').textContent, /已有旧管理服务正在占用当前端口/);
  assert.match(stale.el('message').textContent, /node\.exe/);
  assert.match(stale.el('message').textContent, /管理 Token/);
});


test('native fourth card displays explicit source and asset role but never promotes a pending model', async () => {
  const state = { ...blank(), models: [
    ...['mortal-s42-onnx', 'mortal-s42', 'yuchen-582500'].map(id => ({ id, installed: false, installable: true })),
    { id: 'akagi-v3-native', name: 'Akagi v3 Native', status: 'pending', installable: false, installed: false,
      runtimeKind: 'native', runtimeId: 'native-build', sourceUrl: 'https://github.com/shinkuan/Akagi',
      assets: [{ name: 'akagi4p.safetensors', role: 'weight' }, { name: 'NOTICE.txt', role: 'notice' }] }
  ] };
  const p = page(() => ({ ok: true, json: async () => state })); await p.connect('M');
  assert.equal(p.el('models').children.length, 4);
  const card = p.el('models').children[3];
  const nodes = item => [item, ...item.children.flatMap(nodes)];
  const all = nodes(card), text = all.map(n => n.textContent).join(' ');
  assert.match(text, /Native.*native-build/); assert.match(text, /akagi4p.safetensors/); assert.doesNotMatch(text, /NOTICE.txt/);
  assert.equal(all.find(n => n.tag === 'a').href, 'https://github.com/shinkuan/Akagi');
  assert.ok(card.children.at(-1).children.every(button => button.disabled));
});

test('pairing card offers one-click install/start/approve according to target model state', async () => {
  const pair = { id: 'p'.repeat(64), origin: 'chrome-extension://' + 'a'.repeat(32), profile: 'yuchen-582500', expires: Date.now() + 60000, preparing: false };
  let state = { ...blank(), models: [{ id: 'yuchen-582500', name: 'Yuchen 582500', installable: true, installed: false, state: 'not-installed' }], pairing: [pair] };
  const p = page((url, options) => {
    if (options?.method === 'POST' && url === '/api/pair/prepare') state = { ...state, operation: { profile: 'yuchen-582500', action: 'pair-prepare', state: 'running', stage: 'install' }, pairing: [{ ...pair, preparing: true }] };
    return { ok: true, json: async () => state };
  });
  await p.connect('M');
  let button = p.el('pairing').children[0].children[1];
  assert.equal(button.textContent, '一键安装、启动并允许连接');
  assert.equal(button.disabled, false);
  await button.onclick();
  assert.equal(p.requests.at(-1).url, '/api/pair/prepare');
  assert.equal(p.requests.at(-1).options.body, JSON.stringify({ id: pair.id }));
  button = p.el('pairing').children[0].children[1];
  assert.equal(button.textContent, '正在准备并连接…');
  assert.equal(button.disabled, true);
  state = { ...blank(), models: [{ id: 'yuchen-582500', name: 'Yuchen 582500', installable: true, installed: true, state: 'installed' }], pairing: [pair] };
  p.el('refresh').onclick();
  await new Promise(resolve => setImmediate(resolve));
  button = p.el('pairing').children[0].children[1];
  assert.equal(button.textContent, '启动并允许连接');
  assert.equal(button.disabled, false);
  state = { ...blank(), models: [{ id: 'yuchen-582500', name: 'Yuchen 582500', installable: true, installed: true, state: 'running' }], bridge: { state: 'running', profile: 'yuchen-582500', url: 'http://127.0.0.1:17344/analyze', token: 'ENGINE_SECRET' }, pairing: [pair] };
  p.el('refresh').onclick();
  await new Promise(resolve => setImmediate(resolve));
  button = p.el('pairing').children[0].children[1];
  assert.equal(button.textContent, '允许连接当前模型');
  await button.onclick();
  assert.equal(p.requests.at(-1).url, '/api/pair/approve');
});

test('management takeover card approves extension session via /api/pair/manage/approve and prompts to return', async () => {
  const req = { id: 'm'.repeat(64), origin: 'chrome-extension://' + 'a'.repeat(32), expires: Date.now() + 60000 };
  let state = { ...blank(), managePairing: [req] };
  const p = page((url, options) => {
    if (options?.method === 'POST' && url === '/api/pair/manage/approve') state = { ...state, managePairing: [] };
    return { ok: true, json: async () => state };
  });
  await p.connect('M');
  assert.equal(p.el('pairing').children.length, 1);
  const card = p.el('pairing').children[0];
  assert.match(card.children[0].children[0].textContent, /接管本机模型管理/);
  const button = card.children[1];
  assert.equal(button.textContent, '允许扩展接管管理');
  await button.onclick();
  assert.equal(p.requests.at(-1).url, '/api/pair/manage/approve');
  assert.equal(p.requests.at(-1).options.body, JSON.stringify({ id: req.id }));
  assert.match(p.el('message').textContent, /已授权扩展接管本机管理/);
  assert.equal(p.el('pairing').children.length, 0);
});
