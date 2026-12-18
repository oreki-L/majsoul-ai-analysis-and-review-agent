'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Endpoint = require('../extension/adapters/engine-endpoint.js');
const ChatEndpoint = require('../extension/adapters/model-endpoint.js');

async function settings(initial = {}, { permission = true, permissionContains = false, beforeSet, clearResult = { ok: true }, usageResult, modelResult, pairing, sessionInitial = {}, timers = { setTimeout, clearTimeout }, existingTabs, failTabUpdate = false } = {}) {
  const data = structuredClone(initial), sessionData = structuredClone(sessionInitial), calls = [], elements = new Map(), downloads = [], listeners = new Map();
  const makeNode = (tag = 'div') => ({
    tagName: tag.toUpperCase(), className: '', value: '', checked: false, hidden: false, open: false, disabled: false, textContent: '', dataset: {}, children: [],
    replaceChildren(...items) { this.children = items; }, appendChild(item) { this.children.push(item); return item; },
    click() { if (tag === 'a') { Object.assign(downloads.at(-1), { href: this.href, filename: this.download }); calls.push(['download']); } }, remove() {}
  });
  for (const id of ['stateBadge', 'dirtyBadge', 'saveSettings', 'saveShortcutHint', 'privacyNoticeText', 'mortalGuideSection', 'guideOpenEngineTab', 'runtimeDownload', 'engineProfileSummary', 'enginePairStatus', 'connectRuntime', 'cancelRuntime', 'quickSelectBestMortal', 'guideStatus', 'guideRuntimeDownload', 'engineProfile', 'engineExplain', 'profilesPanel', 'profile', 'profileName', 'newProfile', 'magpiePreset', 'ccSwitchPreset', 'loadCcSwitchModels', 'deleteProfile', 'providerPresetGroup', 'providerPreset', 'protocolRow', 'apiProtocol', 'modelSuggestions', 'presetModelChips', 'discoveredModelsRow', 'discoveredModels', 'diagnosticStatus', 'diagnose', 'cancelDiagnostic', 'magpieHello', 'loadModels', 'status', 'provider', 'providerHint', 'engineSetup', 'engineGuide', 'manualConnection', 'manualConnectionSummary', 'endpoint', 'endpointHint', 'model', 'key', 'keyLabel', 'chatOptions', 'thinking', 'thinkingHint', 'thinkingEffortRow', 'thinkingEffort', 'timeoutSec', 'fillRefPricing', 'refPricingHint', 'priceCurrency', 'priceMultiplier', 'priceInput', 'priceOutput', 'priceCacheRead', 'priceCacheWrite', 'budgetDailyCost', 'budgetDailyTokensW', 'usageSection', 'usageDashboard', 'refreshUsage', 'config', 'disable', 'clear', 'clearAgentData', 'exportUsage', 'localManagerPanel', 'localManagerBadge', 'localManagerConnectBox', 'takeoverManager', 'cancelTakeover', 'managerTokenConnect', 'managerManualToken', 'toggleManagerManualToken', 'connectManagerWithToken', 'localManagerWorkspace', 'localRunningBar', 'localRunningState', 'localRefreshManager', 'localStopEngine', 'localDisconnectManager', 'localModelsList', 'localDataDir', 'localRuntimesList', 'localManagerStatus', 'retryLocalManager', 'legacyPairDetails']) elements.set(id, makeNode());
  elements.get('retryLocalManager').hidden = true;
  elements.get('localManagerWorkspace').hidden = true;
  elements.get('cancelTakeover').hidden = true;
  for (const id of ['navChat', 'navEngine']) elements.set(id, { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } });
  for (const id of ['pageTitle', 'pageDescription']) elements.set(id, { textContent: '' });
  const local = {
    get: async keys => { calls.push(['get']); return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(key => key in data).map(key => [key, structuredClone(data[key])])); },
    set: async value => { const copied = structuredClone(value); calls.push(['set']); if (beforeSet) await beforeSet(copied); Object.assign(data, copied); },
    remove: async keys => { calls.push(['remove']); for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key]; }
  };
  const session = {
    get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(key => key in sessionData).map(key => [key, structuredClone(sessionData[key])])),
    set: async value => { Object.assign(sessionData, structuredClone(value)); },
    remove: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) delete sessionData[key]; }
  };
  elements.set('modelManager', { href: '' });
  const context = vm.createContext({ AbortController, addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); }, MJLocalRuntimePairing: pairing || require('../extension/local-runtime-pairing.js'), Blob, ...timers, structuredClone, URL: {
    createObjectURL(blob) { downloads.push({ blob }); return 'blob:usage-' + downloads.length; },
    revokeObjectURL(url) { calls.push(['revoke', url]); }
  }, document: { getElementById: id => elements.get(id), body: { appendChild() {} }, createElement: tag => makeNode(tag) }, chrome: { storage: { local, session }, runtime: { sendMessage: async message => {
    calls.push(['message', structuredClone(message)]);
    if (message.type.startsWith('model:')) return typeof modelResult === 'function' ? modelResult(message) : modelResult || clearResult;
    if (message.type === 'agent:usage') return usageResult || { ok: true, records: structuredClone(data.agentRunsV1 || []) };
    if (clearResult.ok) { delete data.agentRoundContextV1; delete data.agentRunsV1; }
    return clearResult;
  } }, permissions: { request: async value => { calls.push(['permission', value]); return permission; }, contains: async () => permissionContains }, tabs: { create: async value => { calls.push(['tab', value]); }, ...(existingTabs !== undefined ? { query: async queryInfo => { calls.push(['tabQuery', queryInfo]); return existingTabs; }, update: async (tabId, props) => { calls.push(['tabUpdate', tabId, props]); if (failTabUpdate) throw new Error('TAB_GONE'); } } : {}) }, ...(existingTabs !== undefined ? { windows: { update: async (windowId, props) => { calls.push(['windowUpdate', windowId, props]); } } } : {}) }, MJModelConfigStore: require('../extension/model-config-store.js'), MJModelProfiles: require('../extension/model-profiles.js'), MJModelEndpoint: ChatEndpoint, MJEngineEndpoint: Endpoint });
  vm.runInContext(fs.readFileSync(require.resolve('../extension/options.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  const el = id => elements.get(id);
  const dispatch = (type, event = {}) => { for (const fn of listeners.get(type) || []) fn(event); return event; };
  return { data, sessionData, calls, downloads, el, dispatch, select(provider) { el('provider').value = provider; el('provider').onchange(); }, submit() { return el('config').onsubmit({ preventDefault() {} }); } };
}

test('settings navigation keeps model management first and switches the local model workflow without enabling analysis', async () => {
  const page = await settings();
  assert.equal(page.el('pageTitle').textContent, '模型管理');
  assert.equal(page.el('navChat').attributes['aria-current'], 'page');
  assert.equal(page.el('mortalGuideSection').hidden, false);
  assert.equal(page.el('usageSection').hidden, false);
  assert.equal(page.el('manualConnection').hidden, false);
  assert.equal(page.el('manualConnection').open, true);
  assert.equal(page.el('manualConnectionSummary').hidden, true);
  assert.equal(page.el('saveSettings').hidden, false);
  assert.equal(page.el('saveShortcutHint').hidden, false);
  page.el('guideOpenEngineTab').onclick();
  assert.equal(page.el('pageTitle').textContent, '本地麻将模型');
  assert.equal(page.el('navEngine').attributes['aria-current'], 'page');
  assert.equal(page.el('navChat').attributes['aria-current'], undefined);
  assert.equal(page.el('engineSetup').hidden, false);
  assert.equal(page.el('mortalGuideSection').hidden, true);
  assert.equal(page.el('usageSection').hidden, true);
  assert.equal(page.el('cancelRuntime').hidden, true);
  assert.equal(page.el('engineProfile').value, 'mortal-s42-onnx');
  assert.equal(page.el('manualConnection').hidden, true);
  assert.equal(page.el('saveSettings').hidden, true);
  assert.equal(page.el('saveShortcutHint').hidden, true);
  assert.equal(page.el('connectRuntime').hidden, false);
  assert.match(page.el('engineProfileSummary').textContent, /41\.6 MiB/);
  page.el('engineProfile').value = 'custom';
  page.el('engineProfile').onchange();
  assert.equal(page.el('manualConnection').hidden, false);
  assert.equal(page.el('manualConnection').open, true);
  assert.equal(page.el('manualConnectionSummary').hidden, false);
  assert.equal(page.el('saveSettings').hidden, false);
  assert.equal(page.el('saveShortcutHint').hidden, false);
  assert.equal(page.el('connectRuntime').hidden, true);
  assert.match(page.el('engineProfileSummary').textContent, /自备 mjai 服务/);
  assert.match(page.el('privacyNoticeText').textContent, /本地引擎/);
  assert.equal(page.el('stateBadge').dataset.active, 'false');
  assert.equal(page.el('modelManager').href, 'http://127.0.0.1:17343/');
  page.el('engineProfile').value = 'yuchen-582500';
  page.el('engineProfile').onchange();
  assert.equal(page.el('manualConnection').hidden, true);
  assert.equal(page.el('saveSettings').hidden, true);
  assert.equal(page.el('saveShortcutHint').hidden, true);
  assert.equal(page.el('connectRuntime').hidden, false);
  page.el('navChat').onclick();
  assert.equal(page.el('pageTitle').textContent, '模型管理');
  assert.equal(page.el('engineSetup').hidden, true);
  assert.equal(page.el('mortalGuideSection').hidden, false);
  assert.equal(page.el('usageSection').hidden, false);
  assert.equal(page.el('manualConnection').hidden, false);
  assert.equal(page.el('manualConnection').open, true);
  assert.equal(page.el('manualConnectionSummary').hidden, true);
  assert.equal(page.el('saveSettings').hidden, false);
  assert.equal(page.el('saveShortcutHint').hidden, false);
});

test('v4, onnx and custom engine profiles keep separate tokens, disable on switch and clear all drafts', async () => {
  const page = await settings(); page.select('mjai');
  const choose = id => { page.el('engineProfile').value = id; page.el('engineProfile').onchange(); };
  choose('mortal-s42');
  assert.equal(page.el('stateBadge').dataset.active, 'false'); assert.equal(page.el('endpoint').value,'http://127.0.0.1:17342/analyze');
  page.el('key').value='V4_TOKEN'; await page.submit();
  assert.match(page.el('status').textContent, /已保存并启用.*本地模型\(mortal\)/);
  assert.equal(page.el('stateBadge').dataset.active, 'true');
  choose('mortal-s42-onnx'); assert.equal(page.el('stateBadge').dataset.active, 'false'); assert.equal(page.el('key').value,'');
  page.el('key').value='ONNX_TOKEN'; await page.submit();
  choose('mortal-s42'); assert.equal(page.el('key').value,'V4_TOKEN'); assert.equal(page.el('stateBadge').dataset.active, 'false');
  await page.submit();
  const saved = page.data.mjaiEngineProfilesV1;
  assert.equal(saved.profiles.find(p=>p.id==='mortal-s42-onnx').config.apiKey,'ONNX_TOKEN');
  assert.equal(page.data.modelConfig.engineProfile,'mortal-s42');
  assert.equal(page.data.modelConfig.enabled, true);
  await page.el('disable').onclick(); assert.ok(page.data.mjaiEngineProfilesV1.profiles.every(p=>!p.config.enabled));
  assert.equal(page.el('stateBadge').dataset.active, 'false');
  await page.el('clear').onclick(); assert.equal(page.data.mjaiEngineProfilesV1,undefined);
  page.select('mjai'); choose('mortal-s42'); assert.equal(page.el('key').value,'');
});
test('unknown existing local service migrates as legacy without guessing model from port',async()=>{
  const config={provider:'mjai',enabled:true,endpoint:'http://127.0.0.1:17341/analyze',model:'mjai',apiKey:'OLD'};
  const page=await settings({modelConfig:config});
  assert.equal(page.el('engineProfile').value,'legacy'); assert.equal(page.el('stateBadge').dataset.active,'true');
  assert.equal(page.el('manualConnection').hidden, false); assert.equal(page.el('manualConnection').open, true);
  assert.equal(page.el('connectRuntime').hidden, true);
  assert.equal(page.data.mjaiEngineProfilesV1,undefined);
  await page.submit(); assert.equal(page.data.modelConfig.engineProfile,'legacy'); assert.equal(page.data.modelConfig.apiKey,'OLD');
});
test('retired saved profiles migrate safely to legacy while preserving credentials and adding current presets', async () => {
  const store = require('../extension/model-config-store.js');
  const saved = { version: 1, activeId: 'voidshine-298k', profiles: [{ id: 'voidshine-298k', name: 'Saved v4', config: { provider: 'mjai', apiKey: 'KEEP_TOKEN', endpoint: 'http://127.0.0.1:17342/analyze', enabled: true } }] };
  const migrated = store.engineProfiles({ mjaiEngineProfilesV1: saved });
  assert.equal(migrated.activeId, 'legacy'); assert.equal(migrated.profiles.find(p => p.id === 'legacy').config.apiKey, 'KEEP_TOKEN');
  assert.equal(migrated.profiles.find(p => p.id === 'yuchen-582500').config.enabled, false);
  assert.equal(migrated.profiles.find(p => p.id === 'mortal-s42-onnx').config.enabled, false);
  const page = await settings(); page.select('mjai');
  page.el('engineProfile').value = 'yuchen-582500'; page.el('engineProfile').onchange();
  assert.equal(page.el('endpoint').value, 'http://127.0.0.1:17344/analyze'); assert.equal(page.el('stateBadge').dataset.active, 'false');
  page.el('key').value = 'YUCHEN_TOKEN'; await page.submit();
  page.el('engineProfile').value = 'mortal-s42'; page.el('engineProfile').onchange();
  assert.equal(page.el('key').value, '');
  page.el('engineProfile').value = 'yuchen-582500'; page.el('engineProfile').onchange();
  assert.equal(page.el('key').value, 'YUCHEN_TOKEN'); assert.equal(page.el('stateBadge').dataset.active, 'false');
});

test('mjai endpoint is strictly local HTTP analyze and exposes host-only permissions', () => {
  for (const value of ['http://127.0.0.1:17341/analyze', 'http://localhost:8080/analyze']) {
    assert.equal(Endpoint.endpoint(value).href, value);
  }
  assert.equal(Endpoint.permissionOrigin('http://localhost:17341/analyze'), 'http://localhost/*');
  for (const value of ['https://localhost/analyze', 'http://example.com/analyze', 'http://127.0.0.2/analyze', 'http://127.1/analyze', 'http://localhost/chat/completions', 'http://localhost/analyze/', 'http://localhost/analyze?token=x', 'http://localhost/analyze?', 'http://localhost/analyze#', 'http://user:password@localhost/analyze', 'http://localhost/a/../analyze']) assert.throws(() => Endpoint.endpoint(value), value);
});

test('settings default to disabled chat and old configurations remain chat only', async () => {
  const empty = await settings();
  assert.equal(empty.el('provider').value, 'chat'); assert.equal(empty.el('stateBadge').dataset.active, 'false');
  assert.equal(empty.el('engineSetup').hidden, true);
  assert.equal(empty.el('key').value, ''); assert.equal(empty.calls.some(c => c[0] === 'set'), false);
  const legacy = await settings({ modelConfig: { enabled: true, endpoint: 'https://example.com/v1/chat/completions', model: 'old-model', apiKey: 'CHAT_SECRET' } });
  assert.equal(legacy.el('provider').value, 'chat'); assert.equal(legacy.el('key').value, 'CHAT_SECRET');
  legacy.select('mjai');
  assert.equal(legacy.el('engineSetup').hidden, false);
  assert.equal(legacy.el('engineGuide').href, 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/blob/main/docs/guides/MJAI.md');
  assert.equal(legacy.el('modelManager').href, 'http://127.0.0.1:17343/');
  assert.equal(legacy.el('stateBadge').dataset.active, 'false'); assert.equal(legacy.el('key').value, '');
  assert.equal(legacy.el('endpoint').value, 'http://127.0.0.1:17346/analyze');
  assert.equal(legacy.el('model').value, 'mjai'); assert.equal(legacy.el('model').readOnly, true);
  assert.match(legacy.el('providerHint').textContent, /手动启动/); assert.match(legacy.el('providerHint').textContent, /不捆绑权重/);
  legacy.el('key').value = 'ENGINE_SECRET'; legacy.select('chat');
  assert.equal(legacy.el('engineSetup').hidden, true);
  assert.equal(legacy.el('key').value, 'CHAT_SECRET');
  legacy.select('mjai'); assert.equal(legacy.el('key').value, 'ENGINE_SECRET');
});

test('chat settings resolve request URL internally while preserving raw user input in the field', async () => {
  const page = await settings();
  page.el('endpoint').value = 'https://api.deepseek.com'; page.el('model').value = 'deepseek-flash';
  await page.submit();
  assert.equal(page.data.modelConfig.endpoint, 'https://api.deepseek.com/chat/completions');
  assert.equal(page.data.analysisProviders.chat.endpoint, page.data.modelConfig.endpoint);
  assert.equal(page.el('endpoint').value, 'https://api.deepseek.com');
  assert.deepEqual(Array.from(page.calls.find(call => call[0] === 'permission')[1].origins), ['https://api.deepseek.com/*']);

  const reloaded = await settings(page.data);
  assert.equal(reloaded.el('endpoint').value, 'https://api.deepseek.com');
});

test('mjai token is required and permission runs before asynchronous storage', async () => {
  const page = await settings(); page.select('mjai');
  await page.submit();
  assert.match(page.el('status').textContent, /连接并管理模型.*Bearer Token/);
  assert.equal(page.el('manualConnection').hidden, true);
  assert.equal(page.calls.some(c => c[0] === 'permission'), false); assert.equal('modelConfig' in page.data, false);
  page.el('engineProfile').value = 'custom'; page.el('engineProfile').onchange();
  await page.submit();
  assert.match(page.el('status').textContent, /自备服务的 Bearer Token/);
  assert.equal(page.el('manualConnection').hidden, false);
  assert.equal(page.el('manualConnection').open, true);
  page.el('engineProfile').value = 'yuchen-582500'; page.el('engineProfile').onchange();
  page.el('key').value = 'ENGINE_SECRET';
  const before = page.calls.length, pending = page.submit();
  assert.equal(page.calls[before][0], 'permission');
  assert.deepEqual(JSON.parse(JSON.stringify(page.calls[before][1])), { origins: ['http://127.0.0.1/*'] });
  await pending;
  assert.deepEqual(page.data.modelConfig, { provider: 'mjai', enabled: true, endpoint: 'http://127.0.0.1:17344/analyze', model: 'mjai', apiKey: 'ENGINE_SECRET', workflow: 'engine', engineProfile: 'yuchen-582500' });
  assert.equal(page.data.analysisProviders.mjai.apiKey, 'ENGINE_SECRET');
});

test('thinking defaults off, reveals effort selector when enabled and survives provider switch and reload', async () => {
  const page = await settings({ modelConfig: { enabled: true, endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' } });
  assert.equal(page.el('thinking').checked, false); assert.equal(page.el('thinking').disabled, false);
  assert.equal(page.el('thinkingEffortRow').hidden, true);
  page.el('thinking').checked = true; page.el('thinking').onchange();
  assert.equal(page.el('thinkingEffortRow').hidden, false);
  page.el('thinking').checked = false; page.el('thinking').onchange();
  assert.equal(page.el('thinkingEffortRow').hidden, true);
  page.el('thinking').checked = true; page.el('thinking').onchange();
  page.select('mjai'); assert.equal(page.el('chatOptions').hidden, true); assert.equal(page.el('timeoutSec').disabled, true);
  page.select('chat'); assert.equal(page.el('thinking').checked, true);
  await page.submit();
  assert.equal(page.data.modelConfig.thinking, true);
  assert.equal('maxTokens' in page.data.modelConfig, false);
  const reloaded = await settings(page.data);
  assert.equal(reloaded.el('thinking').checked, true);
});

test('unsupported services cannot enable thinking', async () => {
  const page = await settings();
  page.el('endpoint').value = 'https://provider.example/v1'; page.el('model').value = 'chat'; page.el('endpoint').oninput();
  assert.equal(page.el('thinking').disabled, true);
  assert.equal(page.el('thinkingEffortRow').hidden, true);
  page.el('thinking').checked = true;
  await page.submit(); assert.equal(page.data.modelConfig.thinking, false);
});

test('settings preserve per-provider secrets across reload and clear both providers', async () => {
  const page = await settings({ modelConfig: { provider: 'chat', enabled: false, endpoint: 'https://example.com/v1/chat/completions', model: 'chat-id', apiKey: 'CHAT_SECRET' } });
  page.select('mjai'); page.el('key').value = 'ENGINE_SECRET'; await page.submit();
  assert.equal(page.data.analysisProviders.chat.apiKey, 'CHAT_SECRET');
  const reloaded = await settings(page.data); assert.equal(reloaded.el('key').value, 'ENGINE_SECRET');
  reloaded.select('chat'); assert.equal(reloaded.el('key').value, 'CHAT_SECRET');
  await reloaded.submit(); assert.equal(reloaded.data.modelConfig.provider, 'chat'); assert.equal(reloaded.data.modelConfig.apiKey, 'CHAT_SECRET');
  await reloaded.el('clear').onclick();
  assert.equal('modelConfig' in reloaded.data, false); assert.equal('analysisProviders' in reloaded.data, false);
  assert.equal(reloaded.el('provider').value, 'chat'); assert.equal(reloaded.el('stateBadge').dataset.active, 'false');
  reloaded.select('mjai'); assert.equal(reloaded.el('key').value, ''); reloaded.select('chat'); assert.equal(reloaded.el('key').value, '');
});

test('permission denial saves nothing, chat validation is preserved, disable closes stored providers', async () => {
  const denied = await settings({}, { permission: false }); denied.select('mjai'); denied.el('key').value = 'ENGINE'; await denied.submit();
  assert.match(denied.el('status').textContent, /未授予/); assert.equal('modelConfig' in denied.data, false);
  const page = await settings(); page.el('endpoint').value = 'http://example.com/v1/chat/completions'; page.el('model').value = 'chat'; await page.submit();
  assert.equal(page.calls.some(c => c[0] === 'permission'), false);
  page.el('endpoint').value = 'https://example.com/v1/chat/completions'; await page.submit();
  assert.equal(page.data.modelConfig.provider, 'chat'); assert.equal(page.data.modelConfig.apiKey, ''); assert.equal(page.data.modelConfig.enabled, true);
  page.select('mjai'); page.el('key').value = 'ENGINE'; await page.submit();
  assert.equal(page.data.modelConfig.enabled, true);
  await page.el('disable').onclick();
  assert.equal(page.data.modelConfig.enabled, false); assert.equal(page.data.analysisProviders.chat.enabled, false); assert.equal(page.data.analysisProviders.mjai.enabled, false);
});

function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
const savedChat = () => ({ modelConfig: { provider: 'chat', enabled: true, endpoint: 'https://example.com/v1/chat/completions', model: 'chat', apiKey: 'EXISTING_SECRET' } });

test('disable and clear invalidate saves waiting for permission without restoring captured keys or enabled state', async () => {
  for (const action of ['disable', 'clear']) {
    const permission = deferred();
    const page = await settings(savedChat(), { permission: permission.promise });
    page.el('key').value = 'PENDING_SECRET';
    const saving = page.submit();
    assert.equal(page.calls.at(-1)[0], 'permission');
    await page.el(action).onclick();
    const status = page.el('status').textContent, writes = page.calls.filter(c => c[0] === 'set').length;
    permission.resolve(true); await saving;
    assert.equal(page.calls.filter(c => c[0] === 'set').length, writes);
    assert.equal(page.el('status').textContent, status);
    assert.equal(page.el('stateBadge').dataset.active, 'false');
    assert.equal(JSON.stringify(page.data).includes('PENDING_SECRET'), false);
    if (action === 'disable') { assert.equal(page.data.modelConfig.enabled, false); assert.equal(page.data.modelConfig.apiKey, 'EXISTING_SECRET'); }
    else { assert.equal('modelConfig' in page.data, false); assert.equal('analysisProviders' in page.data, false); assert.equal(page.el('key').value, ''); }
  }
});

test('disable and clear serialize after an already-started save storage write', async () => {
  for (const action of ['disable', 'clear']) {
    const storage = deferred(), started = deferred(); let writes = 0;
    const page = await settings(savedChat(), { beforeSet: async () => { if (++writes === 1) { started.resolve(); await storage.promise; } } });
    page.el('key').value = 'NEW_SECRET';
    const saving = page.submit(); await started.promise;
    const stopping = page.el(action).onclick();
    await new Promise(resolve => setImmediate(resolve));
    // Neither disable's write nor clear's removal may overtake the in-flight save.
    assert.equal(writes, 1); assert.equal(page.calls.some(c => c[0] === 'remove'), false);
    storage.resolve(); await Promise.all([saving, stopping]);
    assert.equal(page.el('stateBadge').dataset.active, 'false');
    if (action === 'disable') { assert.equal(page.data.modelConfig.enabled, false); assert.match(page.el('status').textContent, /已停用/); }
    else {
      assert.equal('modelConfig' in page.data, false); assert.equal('analysisProviders' in page.data, false);
      assert.equal(page.el('key').value, ''); assert.match(page.el('status').textContent, /已清除/);
      page.select('mjai'); assert.equal(page.el('key').value, ''); page.select('chat'); assert.equal(page.el('key').value, '');
    }
  }
});

test('chat always saves round and enabled tools while optional prices remain unknown', async () => {
  const previous = savedChat(); Object.assign(previous.modelConfig, { contextMode: 'snapshot', toolCalling: false });
  const page = await settings(previous);
  assert.equal(page.el('priceCurrency').value, 'CNY'); assert.equal(page.el('priceInput').value, '');
  await page.submit();
  assert.equal(page.data.modelConfig.contextMode, 'round'); assert.equal(page.data.modelConfig.toolCalling, true);
  assert.deepEqual(page.data.modelConfig.pricing, { currency: 'CNY', input: null, output: null, cacheRead: null, cacheWrite: null });
});

test('chat context, tools and prices survive provider drafts, save and reload while mjai stays unchanged', async () => {
  const page = await settings(savedChat());
  page.el('priceCurrency').value = ' CNY '; page.el('priceInput').value = '2'; page.el('priceOutput').value = '8.5';
  page.el('priceCacheRead').value = '0';
  page.select('mjai');
  assert.equal(page.el('priceInput').disabled, true);
  page.el('key').value = 'ENGINE'; await page.submit();
  assert.deepEqual(page.data.modelConfig, { provider: 'mjai', enabled: true, endpoint: 'http://127.0.0.1:17346/analyze', model: 'mjai', apiKey: 'ENGINE', workflow: 'engine', engineProfile: 'mortal-s42-onnx' });
  const page2 = await settings(page.data); page2.select('chat');
  assert.equal(page2.el('priceInput').disabled, false); assert.equal(page2.el('priceInput').value, '2');
  await page2.submit();
  assert.deepEqual(page2.data.modelConfig.pricing, { currency: 'CNY', input: 2, output: 8.5, cacheRead: 0, cacheWrite: null });
  assert.deepEqual(page2.data.analysisProviders.chat.pricing, page2.data.modelConfig.pricing);
  const reloaded = await settings(page2.data);
  assert.equal(reloaded.el('priceOutput').value, '8.5'); assert.equal(reloaded.el('priceCacheWrite').value, '');
});

test('invalid prices are rejected before permission while blank and zero prices are valid', async () => {
  const page = await settings(savedChat());
  for (const value of ['-1', 'NaN', 'Infinity', 'invalid']) {
    page.el('priceInput').value = value;
    const before = page.calls.length;
    await page.submit();
    assert.match(page.el('status').textContent, /非负数字/);
    assert.equal(page.calls.slice(before).some(call => call[0] === 'permission'), false);
    assert.equal(page.data.modelConfig.pricing, undefined);
  }
  page.el('priceInput').value = '0'; await page.submit();
  assert.equal(page.data.modelConfig.pricing.input, 0); assert.equal(page.data.modelConfig.pricing.currency, 'CNY');
});

test('clear data uses the trusted options message, keeps settings and clears both stored session keys', async () => {
  const initial = { ...savedChat(), agentRoundContextV1: { PRIVATE: 'hand' }, agentRunsV1: [{ usage: 'tokens' }] };
  const page = await settings(initial);
  await page.el('clearAgentData').onclick();
  assert.deepEqual(page.calls.find(call => call[0] === 'message')[1], { type: 'agent:clear-data' });
  assert.deepEqual(page.data.modelConfig, initial.modelConfig);
  assert.equal('agentRoundContextV1' in page.data, false); assert.equal('agentRunsV1' in page.data, false);
  assert.match(page.el('status').textContent, /已清除本地会话和运行用量/);
  assert.equal(page.el('clearAgentData').disabled, false);
  const failed = await settings(initial, { clearResult: { ok: false, error: '暂时无法清除。' } });
  await failed.el('clearAgentData').onclick();
  assert.match(failed.el('status').textContent, /暂时无法清除/);
  assert.equal('agentRunsV1' in failed.data, true);
  await failed.el('clear').onclick();
  assert.equal('modelConfig' in failed.data, false); assert.equal('agentRoundContextV1' in failed.data, false); assert.equal('agentRunsV1' in failed.data, false);
});

test('usage export downloads local numeric records with snapshot/round metadata and revokes its URL', async () => {
  const records = ['snapshot', 'round'].map((mode, index) => ({ at: 1700000000000 + index, status: 'completed', mode, lane: 'manual-review',
    elapsedMs: 100, calls: 1, usage: { inputTokens: 100 + index, outputTokens: 20, cacheReadTokens: index ? 80 : null },
    cost: { currency: 'USD', totalCost: null } }));
  const initial = { ...savedChat(), agentRunsV1: records, agentRoundContextV1: { prompt: 'PRIVATE_PROMPT' } };
  const page = await settings(initial);
  await page.el('exportUsage').onclick();
  assert.deepEqual(page.calls.find(call => call[0] === 'message')[1], { type: 'agent:usage' });
  assert.equal(page.downloads.length, 1);
  const download = page.downloads[0], text = await download.blob.text(), exported = JSON.parse(text);
  assert.equal(exported.format, 'mj-agent-usage-v1'); assert.ok(Number.isFinite(Date.parse(exported.exportedAt)));
  assert.deepEqual(exported.records, records);
  assert.equal(download.blob.type, 'application/json;charset=utf-8');
  assert.match(download.filename, /^mahjong-usage-.*\.json$/);
  assert.doesNotMatch(text, /EXISTING_SECRET|PRIVATE_PROMPT|example\.com|apiKey/);
  assert.deepEqual(page.data, initial);
  assert.equal(page.el('exportUsage').disabled, false); assert.match(page.el('status').textContent, /已导出 2 条/);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(page.calls.find(call => call[0] === 'revoke'), ['revoke', download.href]);
});

test('empty usage can be exported and failed usage reads never download', async () => {
  const empty = await settings(); await empty.el('exportUsage').onclick();
  assert.deepEqual(JSON.parse(await empty.downloads[0].blob.text()).records, []);
  for (const usageResult of [{ ok: false, error: '无法读取用量。' }, { ok: true, records: null }]) {
    const page = await settings({}, { usageResult }); await page.el('exportUsage').onclick();
    assert.equal(page.downloads.length, 0); assert.equal(page.el('exportUsage').disabled, false);
    assert.match(page.el('status').textContent, /读取用量/);
  }
});


test('named profiles preserve direct and Magpie settings and selecting never enables analysis', async () => {
  const page = await settings(savedChat());
  page.el('magpiePreset').onclick();
  assert.equal(page.el('endpoint').value, 'http://127.0.0.1:3425/v1');
  assert.equal(page.el('key').value, 'magpie-majsoul-agent');
  assert.equal(page.el('stateBadge').dataset.active, 'false');
  page.el('model').value = 'provider/model'; await page.submit();
  assert.equal(page.data.modelConfig.model, 'provider/model');
  assert.equal(page.data.modelConfig.enabled, true);
  assert.equal(page.data.llmProfilesV1.profiles.length, 2);
  const direct = page.data.llmProfilesV1.profiles.find(p => p.config.apiKey === 'EXISTING_SECRET');
  page.el('profile').value = direct.id; page.el('profile').onchange();
  assert.equal(page.el('stateBadge').dataset.active, 'false'); assert.equal(page.el('key').value, 'EXISTING_SECRET');
  await page.submit();
  assert.equal(page.data.modelConfig.enabled, true); assert.equal(page.data.modelConfig.model, 'chat');
  const reload = await settings(page.data); assert.equal(reload.el('key').value, 'EXISTING_SECRET');
  await reload.el('clear').onclick(); assert.equal('llmProfilesV1' in reload.data, false);
});

test('model discovery requests permission and does not alter a manually entered model or saved configuration', async () => {
  const page = await settings(savedChat(), { clearResult: { ok: true, models: [{ id: 'group/name', name: 'Group' }] } });
  const initial = structuredClone(page.data);
  await page.el('loadModels').onclick();
  assert.equal(page.el('model').value, 'chat'); assert.deepEqual(page.data, initial);
  assert.equal(page.el('discoveredModels').children[1].value, 'group/name');
  page.el('discoveredModels').value = 'group/name'; page.el('discoveredModels').onchange();
  assert.equal(page.el('model').value, 'group/name');
  const denied = await settings(savedChat(), { permission: false });
  await denied.el('diagnose').onclick();
  assert.equal(denied.calls.some(c => c[0] === 'message'), false);
  assert.match(denied.el('diagnosticStatus').textContent, /未授予/);
});


test('failed and stale model discovery preserve hand input and previous directory', async () => {
  const pending = deferred(); let index = 0;
  const page = await settings(savedChat(), { modelResult: message => {
    if (message.type === 'model:cancel') return { ok: true };
    return ++index === 1 ? { ok: true, models: [{ id: 'saved/model' }] } : index === 2 ? { ok: false, error: '服务不可达。' } : pending.promise;
  } });
  await page.el('loadModels').onclick();
  await page.el('loadModels').onclick();
  assert.equal(page.el('discoveredModels').children[1].value, 'saved/model');
  assert.equal(page.el('model').value, 'chat');
  const loading = page.el('loadModels').onclick();
  await new Promise(resolve => setImmediate(resolve));
  page.el('model').value = 'manual/group'; page.el('model').oninput();
  pending.resolve({ ok: true, models: [{ id: 'stale/model' }] }); await loading;
  assert.equal(page.el('discoveredModels').children[1].value, 'saved/model');
  assert.equal(page.el('model').value, 'manual/group');
  assert.equal(page.el('diagnosticStatus').textContent, '');
});

test('saving switched named profile preserves mjai credentials and permission denial leaves active config intact', async () => {
  const initial = { ...savedChat(), analysisProviders: { mjai: { provider: 'mjai', enabled: true, endpoint: 'http://localhost:17341/analyze', model: 'mjai', apiKey: 'ENGINE_PRIVATE' } } };
  const page = await settings(initial, { permission: false });
  page.el('magpiePreset').onclick(); page.el('model').value = 'route/group'; await page.submit();
  assert.deepEqual(page.data, initial); assert.equal(page.el('stateBadge').dataset.active, 'false');
  assert.equal(page.el('key').value, 'magpie-majsoul-agent');
  const allowed = await settings(initial); allowed.el('magpiePreset').onclick(); allowed.el('model').value = 'route/group'; await allowed.submit();
  assert.deepEqual(allowed.data.analysisProviders.mjai, initial.analysisProviders.mjai);
  assert.equal(allowed.data.modelConfig.enabled, true);
});


test('discovered model IDs including route group whitespace are saved without rewriting', async () => {
  const page = await settings(savedChat(), { modelResult: { ok: true, models: [{ id: ' route group ' }] } });
  await page.el('loadModels').onclick();
  page.el('discoveredModels').value = ' route group '; page.el('discoveredModels').onchange(); await page.submit();
  assert.equal(page.data.modelConfig.model, ' route group ');
});


// This fixture calls property handlers directly: it does not implement native
// DOM select behavior or automatic input/change bubbling. Actual options.html
// browser QA is recorded in docs/guides/MODEL_CONFIGURATION.md; explicit parent calls
// here exercise its guard order.
test('model directory is scoped to profile, normalized endpoint and effective Bearer credential', async () => {
  const page = await settings(savedChat(), { modelResult: { ok: true, models: [{ id: 'old-provider/model' }] } });
  const load = () => page.el('loadModels').onclick();
  const input = id => { page.el(id).oninput?.(); page.el('config').oninput(); };
  const empty = () => { assert.equal(page.el('discoveredModels').disabled, true); assert.equal(page.el('discoveredModels').children.length, 1); };
  await load();
  // Base and full Chat Completions URLs identify the same service.
  page.el('endpoint').value = 'https://example.com/v1'; input('endpoint');
  assert.equal(page.el('discoveredModels').children[1].value, 'old-provider/model');
  page.el('key').value = 'different-token'; input('key'); empty(); assert.equal(page.el('model').value, 'chat');
  await load(); page.el('endpoint').value = 'https://second.invalid/v1'; input('endpoint'); empty();
  await load();
  const directId = page.el('profile').value;
  page.el('magpiePreset').onclick(); empty(); assert.equal(page.el('model').value, '');
  await load();
  page.el('profile').value = directId; page.el('config').oninput(); page.el('profile').onchange(); empty();
  await load(); page.el('deleteProfile').onclick(); empty();
  await load(); await page.el('clear').onclick(); empty();
});

test('directory selection refuses a previous identity and late responses never restore it', async () => {
  const pending = deferred(); let count = 0;
  const page = await settings(savedChat(), { modelResult: message => message.type === 'model:cancel' ? { ok: true } : ++count === 1 ? { ok: true, models: [{ id: 'old-provider/model' }] } : pending.promise });
  await page.el('loadModels').onclick();
  const loading = page.el('loadModels').onclick(); await new Promise(resolve => setImmediate(resolve));
  // Guard against changed field values even before an input event is delivered.
  page.el('key').value = 'another-token'; page.el('discoveredModels').value = 'old-provider/model'; page.el('discoveredModels').onchange();
  assert.equal(page.el('model').value, 'chat'); assert.equal(page.el('discoveredModels').disabled, true);
  pending.resolve({ ok: true, models: [{ id: 'stale/model' }] }); await loading;
  assert.equal(page.el('discoveredModels').children.length, 1);
});

test('invalid profile names block provider and profile changes without losing drafts or throwing', async () => {
  for (const name of ['', 'Magpie']) {
    const page = await settings(savedChat());
    page.el('magpiePreset').onclick();
    const magpie = page.el('profile').value;
    page.el('profile').value = 'profile-1'; page.el('profile').onchange();
    page.el('profileName').value = name; page.el('model').value = 'unsaved/model'; page.el('key').value = 'UNSAVED_TOKEN';
    page.el('provider').value = 'mjai';
    assert.doesNotThrow(() => page.el('provider').onchange());
    assert.equal(page.el('provider').value, 'chat'); assert.equal(page.el('profilesPanel').hidden, false);
    assert.equal(page.el('profileName').value, name); assert.equal(page.el('model').value, 'unsaved/model'); assert.equal(page.el('key').value, 'UNSAVED_TOKEN');
    assert.match(page.el('status').textContent, /配置名称/);
    page.el('profile').value = magpie; assert.doesNotThrow(() => page.el('profile').onchange());
    assert.equal(page.el('profile').value, 'profile-1'); assert.equal(page.el('profileName').value, name);
    page.el('profileName').value = 'Valid name'; await page.submit();
    assert.equal(page.data.modelConfig.provider, 'chat'); assert.equal(page.data.modelConfig.model, 'unsaved/model');
  }
});

test('CC Switch preset stays optional, preserves existing credentials and uses explicit Codex discovery', async () => {
  let result = { ok: true, models: [{ id: 'ccs-mock/vendor/model', name: 'Mock' }] };
  const initial = savedChat();
  initial.modelConfig.extra = { preserved: 7 };
  initial.analysisProviders = { mjai: { provider: 'mjai', apiKey: 'ENGINE_FIXTURE', extra: { preserved: 9 } } };
  const page = await settings(initial, { modelResult: () => result });
  page.el('ccSwitchPreset').onclick();
  assert.equal(page.el('endpoint').value, 'http://127.0.0.1:15721/v1');
  assert.equal(page.el('key').value, ''); assert.equal(page.el('stateBadge').dataset.active, 'false');
  page.el('endpoint').value = 'http://localhost:17899/v1'; page.el('model').value = 'manual/model';
  await page.el('loadCcSwitchModels').onclick();
  assert.equal(page.calls.find(c => c[0] === 'message')[1].action, 'cc-switch-models');
  assert.equal(page.el('model').value, 'manual/model');
  result = { ok: false, error: '目录格式错误。' }; await page.el('loadCcSwitchModels').onclick();
  assert.equal(page.el('discoveredModels').children[1].value, 'ccs-mock/vendor/model');
  page.el('discoveredModels').value = 'ccs-mock/vendor/model'; page.el('discoveredModels').onchange(); await page.submit();
  assert.equal(page.data.modelConfig.model, 'ccs-mock/vendor/model');
  assert.deepEqual(page.data.llmProfilesV1.profiles[0].config.extra, { preserved: 7 });
  assert.equal(page.data.analysisProviders.mjai.apiKey, 'ENGINE_FIXTURE');
  assert.deepEqual(page.data.analysisProviders.mjai.extra, { preserved: 9 });
  assert.equal(page.data.modelConfig.endpoint, 'http://localhost:17899/v1/chat/completions');
  assert.equal(page.data.llmProfilesV1.profiles[0].config.apiKey, 'EXISTING_SECRET');
  result = { ok: true, models: [] }; await page.el('loadCcSwitchModels').onclick();
  assert.match(page.el('diagnosticStatus').textContent, /空目录/);
  assert.equal(page.el('model').value, 'ccs-mock/vendor/model');
  page.el('key').value = 'changed'; page.el('key').oninput();
  assert.equal(page.el('discoveredModels').disabled, true);
});

test('late CC Switch directory results and cancellation cannot cross profiles', async () => {
  const pending = deferred();
  const page = await settings(savedChat(), { modelResult: m => m.type === 'model:cancel' ? { ok: true } : pending.promise });
  const loading = page.el('loadCcSwitchModels').onclick(); await new Promise(resolve => setImmediate(resolve));
  page.el('ccSwitchPreset').onclick();
  pending.resolve({ ok: true, models: [{ id: 'ccs-old/model' }] }); await loading;
  assert.equal(page.el('discoveredModels').disabled, true); assert.equal(page.el('model').value, '');
  assert.equal(page.calls.some(c => c[0] === 'message' && c[1].type === 'model:cancel'), true);
});


test('hybrid mode is opt-in, saves separate services, requests both permissions and survives reload', async () => {
  const p = await settings(savedChat()); p.select('mjai');
  assert.equal(p.el('engineExplain').checked, false);
  p.el('engineExplain').checked = true; p.el('key').value = 'ENGINE_ONLY';
  await p.submit();
  assert.equal(p.data.modelConfig.workflow, 'mortal-explain');
  assert.notEqual(p.data.analysisProviders.chat.apiKey, 'ENGINE_ONLY');
  assert.equal(p.calls.find(c => c[0] === 'permission')[1].origins.length, 2);
  const loaded = await settings(p.data); assert.equal(loaded.el('engineExplain').checked, true);
  loaded.el('engineExplain').checked = false; await loaded.submit(); assert.equal(loaded.data.modelConfig.workflow, 'engine');
});


test('engineExplain toggle auto-saves without submit and validates LLM config, while beforeunload guards unsaved chat edits', async () => {
  // Without LLM configured, turning on engineExplain reverts and prompts.
  const noLlm = await settings();
  noLlm.select('mjai');
  noLlm.el('engineExplain').checked = true;
  await noLlm.el('engineExplain').onchange();
  assert.equal(noLlm.el('engineExplain').checked, false);
  assert.match(noLlm.el('status').textContent, /请先在左侧「模型管理」配置/);

  // With LLM configured and no mjai token yet, engineExplain auto-saves draft preference without overwriting chat modelConfig.
  const withLlm = await settings(savedChat());
  withLlm.select('mjai');
  withLlm.el('engineExplain').checked = true;
  await withLlm.el('engineExplain').onchange();
  assert.equal(withLlm.el('dirtyBadge').hidden, true);
  assert.equal(withLlm.data.modelConfig.provider, 'chat');
  assert.equal(withLlm.data.analysisProviders.mjai.workflow, 'mortal-explain');
  assert.match(withLlm.el('status').textContent, /已自动保存/);

  // With configured mjai token, toggling engineExplain auto-saves directly to modelConfig.
  const withEngine = await settings({
    ...savedChat(),
    modelConfig: { provider: 'mjai', enabled: true, endpoint: 'http://127.0.0.1:17346/analyze', model: 'mjai', apiKey: 'ENG_KEY', workflow: 'engine', engineProfile: 'mortal-s42-onnx' },
    analysisProviders: {
      chat: savedChat().modelConfig,
      mjai: { provider: 'mjai', enabled: true, endpoint: 'http://127.0.0.1:17346/analyze', model: 'mjai', apiKey: 'ENG_KEY', workflow: 'engine', engineProfile: 'mortal-s42-onnx' }
    }
  });
  withEngine.el('engineExplain').checked = true;
  await withEngine.el('engineExplain').onchange();
  assert.equal(withEngine.data.modelConfig.workflow, 'mortal-explain');
  assert.equal(withEngine.data.modelConfig.enabled, true);
  withEngine.el('engineExplain').checked = false;
  await withEngine.el('engineExplain').onchange();
  assert.equal(withEngine.data.modelConfig.workflow, 'engine');

  // Unsaved chat edits trigger beforeunload guard, cleared once saved.
  const chatPage = await settings(savedChat());
  let prevented = false;
  const cleanEv = { preventDefault() { prevented = true; } };
  chatPage.dispatch('beforeunload', cleanEv);
  assert.equal(prevented, false);
  chatPage.el('model').value = 'new-model';
  chatPage.el('config').oninput({ target: chatPage.el('model') });
  assert.equal(chatPage.el('dirtyBadge').hidden, false);
  const dirtyEv = { preventDefault() { prevented = true; } };
  chatPage.dispatch('beforeunload', dirtyEv);
  assert.equal(prevented, true);
  assert.equal(dirtyEv.returnValue, '');
  await chatPage.submit();
  prevented = false;
  chatPage.dispatch('beforeunload', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
});

test('runtime connection auto-saves and enables selected v3 profile while keeping Chat and other profiles intact', async () => {
  const initial = savedChat();
  const helper = require('../extension/local-runtime-pairing.js');
  const p = await settings(initial, { pairing: { ...helper, connect: async profile => ({ format: 'local-analysis-pair-v1', profile, endpoint: 'http://127.0.0.1:17345/analyze', apiKey: 'ONLY_ANALYSIS_TOKEN' }) } });
  p.select('mjai'); p.el('engineProfile').value = 'akagi-v3-native'; p.el('engineProfile').onchange();
  p.el('engineExplain').checked = true;
  await p.el('connectRuntime').onclick();
  assert.equal(p.el('stateBadge').dataset.active, 'true');
  assert.equal(p.el('key').value, 'ONLY_ANALYSIS_TOKEN');
  assert.equal(p.el('engineExplain').checked, true);
  assert.equal(p.data.modelConfig.enabled, true);
  assert.equal(p.data.modelConfig.engineProfile, 'akagi-v3-native');
  assert.equal(p.data.modelConfig.workflow, 'mortal-explain');
  assert.match(p.el('status').textContent, /已完成连接并开启本地模型.*本地模型\(mortal\)/);
  assert.equal(p.data.analysisProviders.chat.apiKey, initial.modelConfig.apiKey);
  assert.equal(p.data.mjaiEngineProfilesV1.profiles.find(x => x.id === 'mortal-s42').config.apiKey, '');
});

for (const change of ['cancel', 'profile', 'provider', 'clear']) test('late runtime pairing cannot overwrite after ' + change, async () => {
  const pending = deferred(), helper = require('../extension/local-runtime-pairing.js');
  const p = await settings(savedChat(), { pairing: { ...helper, connect: () => pending.promise } });
  p.select('mjai'); p.el('engineProfile').value = 'akagi-v3-native'; p.el('engineProfile').onchange();
  const connecting = p.el('connectRuntime').onclick(); await new Promise(r => setImmediate(r));
  if (change === 'cancel') p.el('cancelRuntime').onclick();
  if (change === 'profile') { p.el('engineProfile').value = 'mortal-s42'; p.el('engineProfile').onchange(); }
  if (change === 'provider') p.select('chat');
  if (change === 'clear') await p.el('clear').onclick();
  const before = p.el('key').value;
  pending.resolve({ format: 'local-analysis-pair-v1', profile: 'akagi-v3-native', endpoint: 'http://127.0.0.1:17345/analyze', apiKey: 'STALE_ANALYSIS_TOKEN' }); await connecting;
  assert.equal(p.el('key').value, before); assert.notEqual(p.el('key').value, 'STALE_ANALYSIS_TOKEN');
});

test('one-click guide button takes over in-page manager, auto-installs/starts/enables Mortal-S42 ONNX, and falls back to legacy pairing on older runtime', async () => {
  const initial = savedChat();
  const helper = require('../extension/local-runtime-pairing.js');
  let installed = false, running = false;
  const actions = [];
  const snap = () => ({
    format: 'local-model-manager-v1',
    dataDir: 'C:\\managed',
    models: [{ id: 'mortal-s42-onnx', name: 'Mortal-S42 ONNX', installable: true, installed, state: running ? 'running' : installed ? 'installed' : 'not-installed' }],
    runtimes: [],
    operation: { state: 'succeeded', profile: 'mortal-s42-onnx' },
    bridge: running
      ? { state: 'running', profile: 'mortal-s42-onnx', url: 'http://127.0.0.1:17346/analyze', token: 'S42_ONNX_INPAGE_TOKEN_12345' }
      : { state: 'stopped', profile: null, url: null, token: null }
  });
  const p = await settings(initial, {
    timers: { setTimeout: () => 1, clearTimeout() {} },
    pairing: {
      ...helper,
      requestManage: async ({ notify }) => {
        notify({ pending: true, id: '1'.repeat(64) });
        return { format: 'local-manager-session-v1', token: 'a'.repeat(64), origin: 'chrome-extension://' + 'a'.repeat(32) };
      },
      managerRequest: async (_token, path) => {
        actions.push(path);
        if (path === '/api/models/mortal-s42-onnx/install') installed = true;
        if (path === '/api/models/mortal-s42-onnx/start') running = true;
        return snap();
      },
      disconnectManage: async () => ({ ok: true })
    }
  });
  await p.el('quickSelectBestMortal').onclick();
  assert.equal(p.calls.some(c => c[0] === 'tab' && c[1].url === 'http://127.0.0.1:17343/'), true);
  assert.deepEqual(actions.filter(x => x.startsWith('/api/models/')), ['/api/models/mortal-s42-onnx/install', '/api/models/mortal-s42-onnx/start']);
  assert.equal(p.el('localManagerWorkspace').hidden, false);
  assert.equal(p.data.modelConfig.provider, 'mjai');
  assert.equal(p.data.modelConfig.engineProfile, 'mortal-s42-onnx');
  assert.equal(p.data.modelConfig.enabled, true);
  assert.equal(p.data.modelConfig.apiKey, 'S42_ONNX_INPAGE_TOKEN_12345');
  assert.equal(p.data.analysisProviders.chat.apiKey, initial.modelConfig.apiKey);
  assert.equal(p.el('stateBadge').dataset.active, 'true');
  assert.match(p.el('guideStatus').textContent, /已启动并启用/);
  await p.el('localDisconnectManager').onclick();

  // Older runtime without /pair/manage/request falls back to legacy single-model pairing cleanly
  const legacy = await settings(initial, {
    pairing: {
      ...helper,
      requestManage: async () => { throw Object.assign(new Error('版本较旧'), { code: 'MANAGE_UNSUPPORTED', status: 404 }); },
      connect: async (profile, { notify }) => {
        notify({ preparing: false, stage: null });
        notify({ preparing: true, stage: 'install' });
        return { format: 'local-analysis-pair-v1', profile, endpoint: 'http://127.0.0.1:17346/analyze', apiKey: 'S42_ONNX_AUTO_TOKEN' };
      }
    }
  });
  await legacy.el('quickSelectBestMortal').onclick();
  assert.equal(legacy.data.modelConfig.apiKey, 'S42_ONNX_AUTO_TOKEN');
  assert.equal(legacy.data.modelConfig.enabled, true);
  assert.match(legacy.el('guideStatus').textContent, /已完成连接并开启/);
});

test('one-click guide button reports missing runtime cleanly without opening manager tab or saving, and inline retry recovers and clears error tone', async () => {
  const initial = savedChat();
  const helper = require('../extension/local-runtime-pairing.js');
  let online = false;
  const p = await settings(initial, {
    timers: { setTimeout: () => 1, clearTimeout() {} },
    pairing: {
      ...helper,
      requestManage: async ({ notify, onWaiting }) => {
        if (!online) {
          onWaiting?.({ attempt: 1, maxRetries: 10 });
          throw new Error('Failed to fetch');
        }
        notify?.({ pending: true, id: 'a'.repeat(64) });
        return { format: 'local-manager-session-v1', token: 'b'.repeat(64) };
      },
      managerRequest: async () => ({
        format: 'local-model-manager-v1',
        dataDir: 'D:\\runtime',
        bridge: { state: 'idle' },
        operation: { state: 'idle' },
        models: [{ id: 'yuchen-582500', name: 'Yuchen', installed: false, installable: false, state: 'not-installed' }],
        runtimes: []
      }),
      connect: async () => { throw new Error('Failed to fetch'); }
    }
  });
  await p.el('quickSelectBestMortal').onclick();
  assert.equal(p.calls.some(c => c[0] === 'tab'), false);
  assert.deepEqual(p.data, initial);
  assert.match(p.el('guideStatus').textContent, /未检测到本机运行包/);
  assert.equal(p.el('guideStatus').dataset.tone, 'error');
  assert.equal(p.el('localManagerStatus').dataset.tone, 'error');
  assert.equal(p.el('retryLocalManager').hidden, false);

  // Clicking inline retry clears error state, hides the retry button, and connects once the service is up.
  online = true;
  await p.el('retryLocalManager').onclick();
  assert.equal(p.el('retryLocalManager').hidden, true);
  assert.notEqual(p.el('localManagerStatus').dataset.tone, 'error');
  assert.notEqual(p.el('guideStatus').dataset.tone, 'error');
});

test('local engine dropdown and manager catalog always order models by capability even for legacy saved order', async () => {
  const expected = ['mortal-s42-onnx', 'mortal-s42', 'yuchen-582500', 'akagi-v3-native', 'akagi-v3-native-3p', 'hakugin-v8-3p-replay', 'custom'];
  const fresh = await settings();
  fresh.select('mjai');
  assert.deepEqual(fresh.el('engineProfile').children.map(o => o.value), expected);
  const legacySaved = {
    analysisProviders: { mjai: { provider: 'mjai', apiKey: 'V4_KEEP', endpoint: 'http://127.0.0.1:17342/analyze', enabled: false, engineProfile: 'voidshine-298k' } },
    mjaiEngineProfilesV1: {
      version: 1,
      activeId: 'voidshine-298k',
      profiles: [
        { id: 'akagi-v2', name: 'Old v2', config: { provider: 'mjai', apiKey: 'V2_KEEP', endpoint: 'http://127.0.0.1:17341/analyze', enabled: false } },
        { id: 'voidshine-298k', name: 'Old 298k', config: { provider: 'mjai', apiKey: 'V4_KEEP', endpoint: 'http://127.0.0.1:17342/analyze', enabled: false } }
      ]
    }
  };
  const migrated = await settings(legacySaved);
  migrated.select('mjai');
  assert.deepEqual(migrated.el('engineProfile').children.map(o => o.value), [...expected, 'legacy']);
  assert.equal(migrated.el('engineProfile').value, 'legacy');
  assert.equal(migrated.el('key').value, 'V4_KEEP');
  const catalog = require('../agent/mortal-catalog.json');
  assert.deepEqual(catalog.models.map(m => m.id), expected.slice(0, 6));
});

test('native local manager takeover opens confirmation once, renders catalog, auto-enables started model and disconnects cleanly', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const managerCalls = [];
  let running = false;
  const snapshot = () => ({
    format: 'local-model-manager-v1',
    dataDir: 'C:\\managed-models',
    models: [
      { id: 'yuchen-582500', name: 'Yuchen 582500', installable: true, installed: true, state: running ? 'running' : 'installed', weightBytes: 130757427, runtimeKind: 'python', scope: '四人半庄' },
      { id: 'akagi-v3-native', name: 'Akagi v3', installable: true, installed: false, state: 'not-installed', weightBytes: 40000000, runtimeKind: 'native', scope: '四人半庄' }
    ],
    runtimes: [{ id: 'py311', name: 'Python 3.11', installed: true, state: 'installed', models: ['yuchen-582500'] }],
    operation: { state: 'succeeded', profile: running ? 'yuchen-582500' : null },
    bridge: running
      ? { state: 'running', profile: 'yuchen-582500', url: 'http://127.0.0.1:17344/analyze', token: 'NATIVE_STARTED_TOKEN_123456' }
      : { state: 'stopped', profile: null, url: null, token: null }
  });
  const p = await settings({}, {
    pairing: {
      ...helper,
      requestManage: async ({ notify }) => {
        notify({ pending: true, id: '1'.repeat(64) });
        return { format: 'local-manager-session-v1', token: 'a'.repeat(64), origin: 'chrome-extension://' + 'a'.repeat(32) };
      },
      managerRequest: async (token, path, opts = {}) => {
        managerCalls.push({ token, path, method: opts.method || 'GET' });
        if (path === '/api/models/yuchen-582500/start') running = true;
        if (path === '/api/stop') running = false;
        return snapshot();
      },
      disconnectManage: async token => { managerCalls.push({ token, path: '/api/ext/disconnect', method: 'POST' }); return { ok: true }; }
    }
  });
  p.select('mjai');
  await p.el('takeoverManager').onclick();
  assert.equal(p.calls.filter(c => c[0] === 'tab' && c[1].url === 'http://127.0.0.1:17343/').length, 1);
  assert.equal(p.sessionData.localManagerSessionV1, 'a'.repeat(64));
  assert.equal(p.el('localManagerBadge').dataset.active, 'true');
  assert.equal(p.el('localManagerConnectBox').hidden, true);
  assert.equal(p.el('localManagerWorkspace').hidden, false);
  assert.equal(p.el('localModelsList').children.length, 2);

  // Click '启动并启用' on Yuchen 582500 card
  const firstCard = p.el('localModelsList').children[0];
  const startBtn = firstCard.children.at(-1).children[0];
  assert.equal(startBtn.textContent, '启动并启用');
  await startBtn.onclick();
  // Trigger refresh to settle auto-apply immediately without waiting for poll timer
  await p.el('localRefreshManager').onclick();
  assert.equal(p.data.modelConfig.provider, 'mjai');
  assert.equal(p.data.modelConfig.engineProfile, 'yuchen-582500');
  assert.equal(p.data.modelConfig.enabled, true);
  assert.equal(p.data.modelConfig.apiKey, 'NATIVE_STARTED_TOKEN_123456');
  assert.equal(p.el('stateBadge').dataset.active, 'true');

  // Disconnect revokes server token and clears browser session storage
  await p.el('localDisconnectManager').onclick();
  assert.equal('localManagerSessionV1' in p.sessionData, false);
  assert.equal(p.el('localManagerBadge').dataset.active, 'false');
  assert.equal(p.el('localManagerWorkspace').hidden, true);
  assert.equal(managerCalls.some(c => c.path === '/api/ext/disconnect'), true);
});

test('older runtime returning MANAGE_UNSUPPORTED opens legacy pair fallback cleanly', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const p = await settings({}, {
    pairing: {
      ...helper,
      requestManage: async () => {
        throw Object.assign(new Error('当前本机运行包版本较旧，暂不支持在设置页内接管管理。'), { code: 'MANAGE_UNSUPPORTED', status: 404 });
      }
    }
  });
  p.select('mjai');
  await p.el('takeoverManager').onclick();
  assert.equal(p.el('legacyPairDetails').open, true);
  assert.equal(p.el('localManagerBadge').dataset.active, 'false');
  assert.match(p.el('localManagerStatus').textContent, /版本较旧/);
});

test('local manager retries transient status failures and forgets the saved token only after 401', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const token = 'a'.repeat(64);
  const activeTimers = new Map();
  const timers = {
    setTimeout(callback, delay) { const id = Symbol(); activeTimers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { activeTimers.delete(id); }
  };
  const tick = async delay => {
    assert.deepEqual([...activeTimers.values()].map(timer => timer.delay), [delay]);
    const [{ callback }] = activeTimers.values();
    callback();
    await new Promise(resolve => setImmediate(resolve));
  };
  const snapshot = {
    models: [{ id: 'yuchen-582500', installable: true, installed: false }],
    bridge: { state: 'stopped' }
  };
  const errors = [new TypeError('Failed to fetch'), { status: 502, code: 'UNAUTHORIZED' }, { status: 503 }, null, { status: 401 }];
  const requested = [];
  const page = await settings({}, {
    permissionContains: true, sessionInitial: { localManagerSessionV1: token }, timers,
    pairing: {
      ...helper,
      managerRequest: async sessionToken => {
        requested.push(sessionToken);
        const error = errors.shift();
        if (error) throw error;
        return snapshot;
      }
    }
  });
  assert.equal(page.el('localManagerBadge').textContent, '正在重连');
  assert.equal(page.el('localManagerWorkspace').hidden, false);
  assert.equal(page.el('localStopEngine').disabled, true);
  assert.match(page.el('localManagerStatus').textContent, /已保留连接授权/);
  assert.equal(page.sessionData.localManagerSessionV1, token);
  page.select('mjai');
  await new Promise(resolve => setImmediate(resolve));
  await tick(5000);
  assert.equal(page.sessionData.localManagerSessionV1, token);
  await tick(10000);
  assert.equal(page.el('localManagerBadge').textContent, '已连接');
  assert.match(page.el('localManagerStatus').textContent, /已恢复/);
  assert.equal(page.el('localModelsList').children.length, 1);
  await tick(2500);
  assert.equal(page.el('localManagerBadge').textContent, '未连接');
  assert.match(page.el('localManagerStatus').textContent, /会话已失效/);
  assert.equal(page.sessionData.localManagerSessionV1, undefined);
  assert.equal(activeTimers.size, 0);
  assert.deepEqual(requested, Array(5).fill(token));
});

test('local manager coalesces refreshes and ignores a stale 401 after disconnect and takeover', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const oldToken = 'a'.repeat(64), newToken = 'b'.repeat(64);
  const requests = [], revocations = [];
  let rejectRefresh;
  let oldSignal;
  const page = await settings({}, {
    permissionContains: true, sessionInitial: { localManagerSessionV1: oldToken },
    pairing: {
      ...helper,
      requestManage: async () => ({ token: newToken }),
      managerRequest: async (token, path, { signal }) => {
        requests.push({ token, path });
        if (token === oldToken) {
          oldSignal = signal;
          return new Promise((resolve, reject) => { rejectRefresh = reject; });
        }
        return { models: [], bridge: { state: 'stopped' } };
      },
      disconnectManage: async token => { revocations.push(token); }
    }
  });
  page.select('mjai');
  await page.el('localRefreshManager').onclick();
  assert.equal(requests.length, 1);
  await page.el('localDisconnectManager').onclick();
  assert.deepEqual(revocations, [oldToken]);
  assert.equal(oldSignal.aborted, true);
  await page.el('takeoverManager').onclick();
  rejectRefresh({ status: 401 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.sessionData.localManagerSessionV1, newToken);
  assert.equal(page.el('localManagerBadge').textContent, '已连接');
  await page.el('localDisconnectManager').onclick();
});

test('a local manager write cancels an older status request and preserves its newer snapshot', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const snapshot = state => ({ models: [], bridge: { state } });
  let statusReads = 0;
  let resolvePoll;
  let pollSignal;
  const page = await settings({}, {
    pairing: {
      ...helper,
      requestManage: async () => ({ token: 'a'.repeat(64) }),
      managerRequest: async (token, path, { signal }) => {
        if (path === '/api/stop') return snapshot('stopped');
        if (++statusReads === 1) return snapshot('running');
        pollSignal = signal;
        return new Promise(resolve => { resolvePoll = resolve; });
      },
      disconnectManage: async () => ({ ok: true })
    }
  });
  page.select('mjai');
  await page.el('takeoverManager').onclick();
  const refresh = page.el('localRefreshManager').onclick();
  await page.el('localStopEngine').onclick();
  assert.equal(pollSignal.aborted, true);
  resolvePoll(snapshot('running'));
  await refresh;
  assert.equal(page.el('localRunningState').textContent, '未运行');
  await page.el('localDisconnectManager').onclick();
});

test('provider presets prefill endpoint and quick model chips while preserving custom hand-typed models and syncing live list', async () => {
  const page = await settings({}, { modelResult: { ok: true, models: [{ id: 'qwen3-max-live', name: 'Qwen3 Max' }] } });
  // Fresh unconfigured page defaults to DeepSeek with endpoint, model and quick chips ready
  assert.equal(page.el('providerPreset').value, 'deepseek');
  assert.equal(page.el('endpoint').value, 'https://api.deepseek.com');
  assert.equal(page.el('model').value, 'deepseek-flash');
  assert.equal(page.el('thinking').disabled, false);
  assert.equal(page.el('presetModelChips').hidden, false);
  assert.equal(page.el('providerPreset').children[0].tagName, 'OPTGROUP');
  assert.equal(page.el('providerPreset').children[0].children[0].value, 'deepseek');
  assert.equal(page.el('providerPreset').children[0].children[1].value, 'qwen-cn');
  const v4ProChip = page.el('presetModelChips').children.find(c => c.textContent === 'deepseek-v4-pro');
  assert.ok(v4ProChip);
  v4ProChip.onclick();
  assert.equal(page.el('model').value, 'deepseek-v4-pro');

  // Switch to Qwen CN preset -> updates endpoint & preset model and supports Qwen thinking toggle
  page.el('providerPreset').value = 'qwen-cn';
  page.el('providerPreset').onchange();
  assert.equal(page.el('endpoint').value, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  assert.equal(page.el('model').value, 'qwen-plus');
  assert.equal(page.el('thinking').disabled, false);

  // Fetch live models -> unhides discoveredModelsRow and adds live models to datalist suggestions
  await page.el('loadModels').onclick();
  assert.equal(page.el('discoveredModelsRow').hidden, false);
  assert.equal(page.el('modelSuggestions').children.some(o => o.value === 'qwen3-max-live'), true);

  // Custom hand-typed model survives switching preset; OpenRouter disables built-in thinking toggle
  page.el('model').value = 'my-private-finetune';
  page.el('model').oninput();
  page.el('providerPreset').value = 'openrouter';
  page.el('providerPreset').onchange();
  assert.equal(page.el('endpoint').value, 'https://openrouter.ai/api/v1');
  assert.equal(page.el('model').value, 'my-private-finetune');
  assert.equal(page.el('thinking').disabled, true);

  // Anthropic official preset switches protocol to anthropic and saves /v1/messages
  page.el('providerPreset').value = 'anthropic';
  page.el('providerPreset').onchange();
  assert.equal(page.el('endpoint').value, 'https://api.anthropic.com');
  assert.equal(page.el('thinking').disabled, false);
  page.el('model').value = 'claude-sonnet-4-6';
  await page.submit();
  assert.equal(page.data.modelConfig.apiProtocol, 'anthropic');
  assert.equal(page.data.modelConfig.endpoint, 'https://api.anthropic.com/v1/messages');
  assert.equal(page.el('endpoint').value, 'https://api.anthropic.com');

  // Typing custom endpoint switches preset selector back to custom
  page.el('providerPreset').value = 'custom';
  page.el('providerPreset').onchange();
  page.el('endpoint').value = 'https://my-opencode-proxy.example/v1';
  page.el('endpoint').oninput();
  assert.equal(page.el('providerPreset').value, 'custom');
  assert.equal(page.el('discoveredModelsRow').hidden, true);
});

test('reference pricing fill, price multiplier, daily budget validation and usage dashboard work end-to-end', async () => {
  const summary = {
    todayKey: '2026-12-02',
    days: 3,
    today: { requests: 4, calls: 5, inputTokens: 12000, outputTokens: 3000, cacheReadTokens: 8000, cacheHitRate: 66.7, costByCurrency: { CNY: 0.032 }, approxByCurrency: {} },
    total: { requests: 18, calls: 20, inputTokens: 90000, outputTokens: 20000, cacheReadTokens: 60000, cacheHitRate: 66.7, costByCurrency: { CNY: 0.25 }, approxByCurrency: { USD: 0.01 } }
  };
  const page = await settings({}, { usageResult: { ok: true, records: [], summary } });

  // One-click reference pricing for default DeepSeek model
  page.el('fillRefPricing').onclick();
  assert.equal(page.el('priceCurrency').value, 'CNY');
  assert.equal(page.el('priceInput').value, '2');
  assert.equal(page.el('priceOutput').value, '3');
  assert.equal(page.el('priceCacheRead').value, '0.2');
  assert.match(page.el('refPricingHint').textContent, /deepseek-flash/);

  // Multiplier validation rejects negative/excessive values before permission
  page.el('priceMultiplier').value = '-0.5';
  await page.submit();
  assert.match(page.el('status').textContent, /价格倍率/);
  assert.equal('modelConfig' in page.data, false);

  // Cost budget without pricing is rejected
  page.el('priceMultiplier').value = '0.5';
  page.el('priceCurrency').value = '';
  page.el('budgetDailyCost').value = '5';
  await page.submit();
  assert.match(page.el('status').textContent, /每日费用上限时请先填写/);
  assert.equal('modelConfig' in page.data, false);

  // Valid multiplier + daily cost & token budget save and reload cleanly
  page.el('fillRefPricing').onclick();
  page.el('budgetDailyCost').value = '5';
  page.el('budgetDailyTokensW').value = '10';
  await page.submit();
  assert.equal(page.data.modelConfig.pricing.multiplier, 0.5);
  assert.deepEqual(page.data.modelConfig.budget, { dailyCost: 5, dailyTokens: 100000 });

  const reloaded = await settings(page.data, { usageResult: { ok: true, records: [], summary } });
  assert.equal(reloaded.el('priceMultiplier').value, '0.5');
  assert.equal(reloaded.el('budgetDailyCost').value, '5');
  assert.equal(reloaded.el('budgetDailyTokensW').value, '10');

  // Refresh usage dashboard renders Today & 90-day summary cards without innerHTML
  await reloaded.el('refreshUsage').onclick();
  const textOf = node => (node.textContent || '') + (node.children || []).map(textOf).join(' ');
  const dashText = textOf(reloaded.el('usageDashboard'));
  assert.match(dashText, /今日/);
  assert.match(dashText, /4 次/);
  assert.match(dashText, /66\.7%/);
  assert.match(dashText, /0\.0320 元/);
  assert.match(dashText, /近 7 天/);
  assert.match(dashText, /≤ USD 0\.0100/);

  // Clear agent data resets dashboard to zeros
  await reloaded.el('clearAgentData').onclick();
  const clearedText = textOf(reloaded.el('usageDashboard'));
  assert.match(clearedText, /0 次/);
  assert.match(clearedText, /未计费 \/ 未配价/);
});

test('unified custom preset reveals protocol selector while thinking effort and timeoutSec validate, save, reload and clear', async () => {
  const page = await settings();
  // Official preset hides protocol selector and preset list has no separate custom-anthropic option
  assert.equal(page.el('protocolRow').hidden, true);
  const allPresetValues = page.el('providerPreset').children.flatMap(g => g.children.map(o => o.value));
  assert.equal(allPresetValues.includes('custom'), true);
  assert.equal(allPresetValues.includes('custom-anthropic'), false);

  // Selecting custom preset reveals protocol selector
  page.el('providerPreset').value = 'custom';
  page.el('providerPreset').onchange();
  assert.equal(page.el('protocolRow').hidden, false);
  page.el('endpoint').value = 'https://proxy.example/relay';
  page.el('endpoint').oninput();
  page.el('apiProtocol').value = 'anthropic';
  page.el('apiProtocol').onchange();
  assert.equal(page.el('thinking').disabled, false);

  // Enable thinking + set effort low + validate timeoutSec
  page.el('thinking').checked = true;
  page.el('thinking').onchange();
  assert.equal(page.el('thinkingEffortRow').hidden, false);
  page.el('thinkingEffort').value = 'low';

  for (const badTimeout of ['9', '181', '12.5', 'NaN']) {
    page.el('timeoutSec').value = badTimeout;
    await page.submit();
    assert.match(page.el('status').textContent, /请求超时/);
    assert.equal('modelConfig' in page.data, false);
  }

  page.el('timeoutSec').value = '45';
  await page.submit();
  assert.equal(page.data.modelConfig.apiProtocol, 'anthropic');
  assert.equal(page.data.modelConfig.endpoint, 'https://proxy.example/relay/v1/messages');
  assert.equal(page.data.modelConfig.thinkingEffort, 'low');
  assert.equal(page.data.modelConfig.timeoutSec, 45);
  assert.equal('maxTokens' in page.data.modelConfig, false);

  // Reload restores custom preset + protocol selector + effort + timeoutSec
  const reloaded = await settings(page.data);
  assert.equal(reloaded.el('providerPreset').value, 'custom');
  assert.equal(reloaded.el('protocolRow').hidden, false);
  assert.equal(reloaded.el('apiProtocol').value, 'anthropic');
  assert.equal(reloaded.el('thinkingEffort').value, 'low');
  assert.equal(reloaded.el('timeoutSec').value, '45');

  // Clearing timeoutSec & resetting effort to medium removes overrides
  reloaded.el('timeoutSec').value = '';
  reloaded.el('thinkingEffort').value = 'medium';
  await reloaded.submit();
  assert.equal('timeoutSec' in reloaded.data.modelConfig, false);
  assert.equal('thinkingEffort' in reloaded.data.modelConfig, false);
});

test('opening local manager reuses and focuses an existing 127.0.0.1:17343 tab and falls back to create if update fails', async () => {
  const token = 'e'.repeat(64);
  const makePairing = () => ({
    supports: () => true,
    apply: (s, r, p) => require('../extension/local-runtime-pairing.js').apply(s, r, p),
    createManagerSession: () => require('../extension/local-runtime-pairing.js').createManagerSession(),
    async requestManage({ notify }) {
      notify({ pending: true, id: '1'.repeat(64) });
      await new Promise(resolve => setImmediate(resolve));
      return { format: 'local-manager-session-v1', token, origin: 'chrome-extension://' + 'a'.repeat(32) };
    },
    async managerRequest() {
      return { format: 'local-model-manager-v1', models: [], runtimes: [], bridge: { state: 'stopped' }, operation: null };
    },
    disconnectManage: async () => ({ ok: true })
  });

  const reused = await settings({}, {
    pairing: makePairing(),
    existingTabs: [{ id: 42, windowId: 7, url: 'http://127.0.0.1:17343/' }]
  });
  await reused.el('takeoverManager').onclick();
  assert.equal(reused.calls.some(c => c[0] === 'tabQuery' && c[1].url === 'http://127.0.0.1:17343/*'), true);
  assert.equal(reused.calls.some(c => c[0] === 'tabUpdate' && c[1] === 42 && c[2].active === true), true);
  assert.equal(reused.calls.some(c => c[0] === 'windowUpdate' && c[1] === 7 && c[2].focused === true), true);
  assert.equal(reused.calls.some(c => c[0] === 'tab'), false);
  await reused.el('localDisconnectManager').onclick();

  const fallback = await settings({}, {
    pairing: makePairing(),
    existingTabs: [{ id: 99, windowId: 8, url: 'http://127.0.0.1:17343/' }],
    failTabUpdate: true
  });
  await fallback.el('takeoverManager').onclick();
  assert.equal(fallback.calls.some(c => c[0] === 'tabUpdate' && c[1] === 99), true);
  assert.equal(fallback.calls.some(c => c[0] === 'tab' && c[1].url === 'http://127.0.0.1:17343/'), true);
  await fallback.el('localDisconnectManager').onclick();
});

test('in-page management token takeover skips external tab, clears secret input, and completes pending quick enable', async () => {
  const helper = require('../extension/local-runtime-pairing.js');
  const sessionToken = 'f'.repeat(64);
  let running = false;
  const pendingTakeover = new Promise(() => {});
  const snap = () => ({
    format: 'local-model-manager-v1',
    dataDir: 'C:\\managed',
    models: [{ id: 'mortal-s42-onnx', name: 'Mortal-S42 ONNX', installable: true, installed: true, state: running ? 'running' : 'installed' }],
    runtimes: [],
    operation: { state: 'succeeded', profile: 'mortal-s42-onnx' },
    bridge: running
      ? { state: 'running', profile: 'mortal-s42-onnx', url: 'http://127.0.0.1:17346/analyze', token: 'TOKEN_EXCHANGED_ENGINE_KEY' }
      : { state: 'stopped', profile: null, url: null, token: null }
  });
  const p = await settings({}, {
    pairing: {
      ...helper,
      requestManage: async ({ signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('授权已取消。')), { once: true });
        pendingTakeover.catch(() => {});
      }),
      exchangeManageToken: async raw => {
        if (raw === 'BAD_MANAGEMENT_TOKEN_0000') throw Object.assign(new Error('管理 Token 无效或运行包已重启'), { code: 'INVALID_MANAGEMENT_TOKEN', status: 401 });
        return { format: 'local-manager-session-v1', token: sessionToken, origin: 'chrome-extension://' + 'a'.repeat(32) };
      },
      managerRequest: async (token, path) => {
        assert.equal(token, sessionToken);
        if (path === '/api/models/mortal-s42-onnx/start') running = true;
        return snap();
      },
      disconnectManage: async () => ({ ok: true })
    }
  });

  // Invalid token reports clear error and keeps workspace hidden
  p.select('mjai');
  p.el('managerManualToken').value = 'BAD_MANAGEMENT_TOKEN_0000';
  await p.el('connectManagerWithToken').onclick();
  assert.equal(p.el('localManagerWorkspace').hidden, true);
  assert.match(p.el('localManagerStatus').textContent, /管理 Token 无效/);

  // Clicking quick button starts waiting, then pasting terminal token takes over without opening any tab and auto-enables Mortal-S42 ONNX
  const quickPromise = p.el('quickSelectBestMortal').onclick();
  await new Promise(resolve => setImmediate(resolve));
  p.el('managerManualToken').value = 'VALID_MANAGEMENT_TOKEN_1234567890';
  await p.el('connectManagerWithToken').onclick();
  await quickPromise;

  assert.equal(p.calls.some(c => c[0] === 'tab'), false);
  assert.equal(p.el('managerManualToken').value, '');
  assert.equal(p.sessionData.localManagerSessionV1, sessionToken);
  assert.equal(p.el('localManagerWorkspace').hidden, false);
  assert.equal(p.data.modelConfig.engineProfile, 'mortal-s42-onnx');
  assert.equal(p.data.modelConfig.enabled, true);
  assert.equal(p.data.modelConfig.apiKey, 'TOKEN_EXCHANGED_ENGINE_KEY');

  // Re-clicking quick button when already connected never opens any tab
  p.calls.length = 0;
  await p.el('quickSelectBestMortal').onclick();
  assert.equal(p.calls.some(c => c[0] === 'tab'), false);
  await p.el('localDisconnectManager').onclick();
});
