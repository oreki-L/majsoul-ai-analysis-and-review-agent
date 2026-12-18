'use strict';
if (typeof importScripts === 'function') {
  importScripts('browser-api.js', 'contracts/snapshot.js', 'adapters/model-endpoint.js', 'adapters/engine-endpoint.js', 'adapters/mjai.js', 'mahjong-analysis.js', 'analysis.js');
  importScripts('harness.js', 'contracts/engine-explanation.js', 'xf-context.js', 'engine-facts.js', 'agent.js');
  importScripts('pi-runtime.js', 'round-context.js', 'model-usage.js', 'model-session-transport.js', 'agent-run-store.js');
  importScripts('model-diagnostics.js');
  importScripts('contracts/engine-result.js', 'engine-agent.js');
  importScripts('history.js', 'history-storage.js', 'decision-discussions.js');
  importScripts('user-memory.js', 'user-memory-agent.js', 'user-memory-worker.js');
  importScripts('model-analysis-worker.js');
  importScripts('update-checker.js', 'update-worker.js');
}
const ext = MJBrowserApi.get();
const manifest = ext.runtime.getManifest?.() || {};
const currentVersion = manifest.version || '0.0.0';
const updateProfile = manifest.background?.service_worker === 'background-chat.js' ||
  (Array.isArray(manifest.background?.scripts) && manifest.background.scripts.includes('background-chat.js'))
  ? 'chat' : 'agent';
const updateTarget = MJBrowserApi.targetBrowser();
const updateWorker = typeof MJUpdateWorker !== 'undefined' && MJUpdateWorker?.create
  ? MJUpdateWorker.create({
    storage: ext.storage.local,
    permissions: ext.permissions,
    fetchRequest: (...args) => fetch(...args),
    currentVersion,
    profile: updateProfile,
    target: updateTarget
  })
  : null;
if (updateWorker && ext.storage?.local?.get) {
  const updateStorageKey = typeof MJUpdateChecker !== 'undefined' && MJUpdateChecker?.STORAGE_KEY
    ? MJUpdateChecker.STORAGE_KEY : 'updateCheckStateV1';
  Promise.resolve()
    .then(() => ext.storage.local.get(updateStorageKey))
    .then(stored => { if (stored?.[updateStorageKey]?.autoCheck === true) return updateWorker.maybeAutoCheck(); })
    .catch(() => {});
}
let analysisWorker;
const modelDiagnostics = MJModelDiagnostics.create({ permissions: ext.permissions, fetchModel: (...args) => fetch(...args) });
ext.permissions?.onRemoved?.addListener(() => { balanceCache.clear(); modelDiagnostics.cancel(); analysisWorker?.invalidate(false); notifyModelConfigChanged(); });
const discussions = MJDecisionDiscussions.create({ storage: ext.storage.local });
const discussionReady = discussions.recover().catch(() => {});
const memoryWorker = MJUserMemoryWorker.create({ storage: ext.storage.local, permissions: ext.permissions,
  fetchModel: (...args) => fetch(...args), busy: () => analysisWorker?.busy() || false, runtime: MJPiRuntime, readJson: MJModelAnalysisWorker.readJson });
// Worker startup is a recovery opportunity, not a promise of background execution.
const roundContexts = MJRoundContext.createStore({ storage: ext.storage.local });
const runStore = MJRunStore.create({ storage: ext.storage.local });
analysisWorker = MJModelAnalysisWorker.create({ storage: ext.storage.local, permissions: ext.permissions,
  fetchModel: (...args) => fetch(...args), runtime: MJPiRuntime, roundContexts, runStore, discussions, discussionReady, memoryWorker, onStage: (key, stage) => Promise.resolve().then(() => ext.tabs.sendMessage(key, { type: 'model:stage', ...stage }, { frameId: 0 })).catch(() => {}) });
memoryWorker.pump();
async function clearAgentData(clearRuns = true) {
  modelDiagnostics.cancel();
  await analysisWorker.invalidate(clearRuns);
}
const trustedStorage = MJBrowserApi.lockTrustedStorage(ext.storage.local);
let modeSwitchSignature = '', modeSwitchUntil = 0;
let modelSwitchTarget = '', modelSwitchUntil = 0;
const modeSignatureOf = config => config && typeof config === 'object'
  ? JSON.stringify([config.provider === 'mjai' ? 'mjai' : 'chat', config.workflow || 'llm', config.enabled === true, config.engineProfile || ''])
  : '';
function chatDirectoryKey(chatCfg) {
  if (!chatCfg?.endpoint) return '';
  try {
    const resolved = MJModelEndpoint.resolveConfig(chatCfg);
    const url = MJModelEndpoint.endpoint(resolved.endpoint, resolved.apiProtocol);
    return `${resolved.apiProtocol}|${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch (_) { return ''; }
}
function sanitizeDiscoveredModels(models) {
  if (!Array.isArray(models)) return [];
  const out = [], seen = new Set();
  for (const item of models) {
    const id = typeof item === 'string' ? item.trim() : typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id || id.length > 200 || /[\u0000-\u001f\u007f]/.test(id) || seen.has(id)) continue;
    const rawName = typeof item?.name === 'string' ? item.name.trim() : '';
    const name = rawName && rawName.length <= 200 && !/[\u0000-\u001f\u007f]/.test(rawName) ? rawName : '';
    seen.add(id);
    out.push(name ? { id, name } : { id });
    if (out.length >= 200) break;
  }
  return out;
}
function readDiscoveredModels(stored, chatCfg) {
  const key = chatDirectoryKey(chatCfg);
  if (!key) return [];
  return sanitizeDiscoveredModels(stored?.discoveredChatModels?.[key]);
}
async function saveDiscoveredModels(chatCfg, models) {
  const key = chatDirectoryKey(chatCfg);
  const sanitized = sanitizeDiscoveredModels(models);
  if (!key || !sanitized.length) return;
  try {
    const stored = await ext.storage.local.get(['discoveredChatModels']);
    const map = stored?.discoveredChatModels && typeof stored.discoveredChatModels === 'object'
      ? { ...stored.discoveredChatModels } : {};
    delete map[key];
    map[key] = sanitized;
    const keys = Object.keys(map);
    while (keys.length > 10) delete map[keys.shift()];
    await ext.storage.local.set({ discoveredChatModels: map });
  } catch (_) {}
}
function savedProviderConfig(stored, target) {
  const active = stored?.modelConfig;
  const activeProvider = active?.provider === 'mjai' ? 'mjai' : 'chat';
  if (active && activeProvider === target) return { ...active, provider: target };
  const draft = stored?.analysisProviders?.[target];
  if (draft && typeof draft === 'object') return { ...draft, provider: target };
  if (target === 'chat' && Array.isArray(stored?.llmProfilesV1?.profiles)) {
    const profile = stored.llmProfilesV1.profiles.find(item => item.id === stored.llmProfilesV1.activeId) || stored.llmProfilesV1.profiles[0];
    if (profile?.config && typeof profile.config === 'object') return { ...profile.config, provider: 'chat' };
  }
  return null;
}
async function inspectChatMode(chatCfg) {
  if (!chatCfg?.endpoint || typeof chatCfg.model !== 'string' || !chatCfg.model.trim() || chatCfg.model.length > 200) {
    return { ready: false, reason: '请先点这里配置大模型 API', settingsTab: 'chat' };
  }
  let resolved, url;
  try {
    resolved = MJModelEndpoint.resolveConfig(chatCfg);
    url = MJModelEndpoint.endpoint(resolved.endpoint, resolved.apiProtocol);
  } catch (_) {
    return { ready: false, reason: '大模型 API 配置无效，请点这里检查', settingsTab: 'chat' };
  }
  if (typeof ext.permissions?.contains === 'function') {
    const origin = MJModelEndpoint.permissionOrigin(url.href, resolved.apiProtocol);
    const granted = await ext.permissions.contains({ origins: [origin] }).catch(() => false);
    if (!granted) return { ready: false, reason: '大模型 API 权限未授予，请点这里重新保存', settingsTab: 'chat' };
  }
  return { ready: true };
}
async function inspectMjaiMode(mjaiCfg, chatCfg, targetWorkflow = null) {
  const workflow = targetWorkflow === 'mortal-explain' || targetWorkflow === 'engine'
    ? targetWorkflow
    : (mjaiCfg?.workflow === 'mortal-explain' ? 'mortal-explain' : 'engine');
  if (!mjaiCfg?.endpoint || typeof mjaiCfg.apiKey !== 'string' || !mjaiCfg.apiKey.trim() || mjaiCfg.apiKey.length > 4096) {
    return { ready: false, workflow, reason: '请先点这里配置本地 Mortal', settingsTab: 'mjai' };
  }
  let url;
  try {
    url = MJEngineEndpoint.endpoint(mjaiCfg.endpoint);
  } catch (_) {
    return { ready: false, workflow, reason: '本地 Mortal 配置无效，请点这里检查', settingsTab: 'mjai' };
  }
  if (typeof ext.permissions?.contains === 'function') {
    const origin = MJEngineEndpoint.permissionOrigin(url.href);
    const granted = await ext.permissions.contains({ origins: [origin] }).catch(() => false);
    if (!granted) return { ready: false, workflow, reason: '本地 Mortal 权限未授予，请点这里重新保存', settingsTab: 'mjai' };
  }
  if (workflow === 'mortal-explain') {
    const chatStatus = await inspectChatMode(chatCfg);
    if (!chatStatus.ready) {
      return { ready: false, workflow, reason: '「Mortal + LLM」需先配置大模型 API', settingsTab: 'chat' };
    }
  }
  return { ready: true, workflow };
}
async function inspectAllModes(stored) {
  const chatCfg = savedProviderConfig(stored, 'chat');
  const mjaiCfg = savedProviderConfig(stored, 'mjai');
  const [chat, mjai, mjaiEngine, mjaiExplain] = await Promise.all([
    inspectChatMode(chatCfg),
    inspectMjaiMode(mjaiCfg, chatCfg),
    inspectMjaiMode(mjaiCfg, chatCfg, 'engine'),
    inspectMjaiMode(mjaiCfg, chatCfg, 'mortal-explain')
  ]);
  return { chat, mjai, mjaiEngine, mjaiExplain, chatCfg, mjaiCfg };
}
const BALANCE_CACHE_TTL_MS = 60000;
const balanceCache = new Map();
async function readBudgetStatus(chatCfg) {
  const budget = chatCfg?.budget && typeof chatCfg.budget === 'object' ? chatCfg.budget : null;
  const dailyCost = typeof budget?.dailyCost === 'number' && Number.isFinite(budget.dailyCost) && budget.dailyCost > 0 ? budget.dailyCost : null;
  const dailyTokens = typeof budget?.dailyTokens === 'number' && Number.isFinite(budget.dailyTokens) && budget.dailyTokens > 0 ? budget.dailyTokens : null;
  const lowBalanceAlert = typeof budget?.lowBalanceAlert === 'number' && Number.isFinite(budget.lowBalanceAlert) && budget.lowBalanceAlert > 0 ? budget.lowBalanceAlert : null;
  const currency = typeof chatCfg?.pricing?.currency === 'string' && chatCfg.pricing.currency.trim() ? chatCfg.pricing.currency.trim() : null;
  const pricingReady = Boolean(currency && typeof chatCfg?.pricing?.input === 'number' && Number.isFinite(chatCfg.pricing.input) && typeof chatCfg?.pricing?.output === 'number' && Number.isFinite(chatCfg.pricing.output));
  const refMatch = !pricingReady && typeof MJModelEndpoint.lookupReferencePricing === 'function'
    ? MJModelEndpoint.lookupReferencePricing(chatCfg?.model, '', chatCfg?.endpoint)
    : null;
  const effectiveCurrency = currency || refMatch?.pricing?.currency || null;
  let todayCost = 0, todayTokens = 0;
  if (typeof runStore?.summary === 'function') {
    const dailySummary = await runStore.summary().catch(() => null);
    const today = dailySummary?.today || {};
    todayTokens = (today.inputTokens || 0) + (today.outputTokens || 0);
    if (effectiveCurrency) {
      todayCost = (today.costByCurrency?.[effectiveCurrency] || 0) + (today.approxByCurrency?.[effectiveCurrency] || 0);
    }
  }
  return { dailyCost, dailyTokens, lowBalanceAlert, currency: effectiveCurrency, pricingReady, hasReferencePricing: !!refMatch, todayCost, todayTokens };
}
async function fetchModelBalance(force = false) {
  const stored = await ext.storage.local.get(['modelConfig', 'analysisProviders', 'llmProfilesV1']);
  const chatCfg = savedProviderConfig(stored, 'chat');
  const spec = MJModelEndpoint.balanceSpec(chatCfg);
  if (!spec) {
    return { ok: true, supported: false, provider: '', label: '', reason: '当前供应商不支持通过普通 API Key 查询余额。' };
  }
  const apiKey = typeof chatCfg?.apiKey === 'string' ? chatCfg.apiKey.trim() : '';
  if (!apiKey) {
    return { ok: false, supported: true, provider: spec.provider, label: spec.label, error: '未配置 API Key。' };
  }
  if (typeof ext.permissions?.contains === 'function') {
    const origin = MJModelEndpoint.permissionOrigin(spec.url);
    const granted = await ext.permissions.contains({ origins: [origin] }).catch(() => false);
    if (!granted) {
      return { ok: false, supported: true, provider: spec.provider, label: spec.label, error: '未授予该接口访问权限，请在模型配置中重新保存。' };
    }
  }
  const cacheKey = `${spec.provider}|${spec.url}|${apiKey.length}:${apiKey.slice(0, 6)}:${apiKey.slice(-4)}`;
  const cached = balanceCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.fetchedAt < BALANCE_CACHE_TTL_MS) {
    return { ...cached.result, cached: true };
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const response = await fetch(spec.url, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + apiKey },
      ...(controller ? { signal: controller.signal } : {})
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) {}
    if (!response.ok) {
      const msg = data?.error?.message || data?.message || `HTTP ${response.status}`;
      return { ok: false, supported: true, provider: spec.provider, label: spec.label, status: response.status, error: `查询失败（${msg}）` };
    }
    const parsed = MJModelEndpoint.parseBalanceResponse(spec.provider, data);
    const result = { ok: true, supported: true, ...parsed, fetchedAt: Date.now() };
    balanceCache.set(cacheKey, { fetchedAt: result.fetchedAt, result });
    return result;
  } catch (error) {
    const aborted = error?.name === 'AbortError';
    return { ok: false, supported: true, provider: spec.provider, label: spec.label, error: aborted ? '查询余额超时，请稍后重试。' : '查询余额失败，请检查网络连接。' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
let budgetUpdateUntil = 0;
ext.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && budgetUpdateUntil && Date.now() <= budgetUpdateUntil && (changes.modelConfig || changes.llmProfilesV1 || changes.analysisProviders)) {
    budgetUpdateUntil = 0;
    return;
  }
  if (area === 'local' && (changes.modelConfig || changes.llmProfilesV1 || changes.analysisProviders)) {
    balanceCache.clear();
    modelDiagnostics.cancel();
  }
  if (area !== 'local' || !(changes.modelConfig || changes.analysisProviders || changes.llmProfilesV1)) return;
  const matchedModeSwitch = !!modeSwitchSignature && Date.now() <= modeSwitchUntil && !changes.llmProfilesV1 &&
    modeSignatureOf(changes.modelConfig?.newValue) === modeSwitchSignature;
  if (matchedModeSwitch) { modeSwitchSignature = ''; modeSwitchUntil = 0; }
  const matchedModelSwitch = !!modelSwitchTarget && Date.now() <= modelSwitchUntil && (
    changes.modelConfig?.newValue?.model === modelSwitchTarget ||
    changes.analysisProviders?.newValue?.chat?.model === modelSwitchTarget
  );
  if (matchedModelSwitch) { modelSwitchTarget = ''; modelSwitchUntil = 0; }
  analysisWorker.cancelAll();
  // Content scripts cannot observe changes to TRUSTED_CONTEXTS storage.
  // Send only an invalidation signal; credentials stay in the worker.
  memoryWorker.cancel();
  return Promise.allSettled([clearAgentData(false), memoryWorker.store.invalidate()])
    .then(() => notifyModelConfigChanged(matchedModeSwitch || matchedModelSwitch ? 'model:mode-switched' : 'model:config-changed'));
});
async function openExtensionOptionsPage() {
  try {
    await ext.runtime.openOptionsPage();
    return { ok: true };
  } catch (_) {
    const url = ext.runtime.getURL?.('options.html');
    if (url && typeof ext.tabs?.create === 'function') {
      try {
        await ext.tabs.create({ url });
        return { ok: true };
      } catch (_) {}
    }
    return { ok: false, error: '无法打开模型配置页，请前往浏览器扩展页打开。' };
  }
}
async function notifyModelConfigChanged(type = 'model:config-changed') {
  try {
    const tabs = await ext.tabs.query({ url: 'https://game.maj-soul.com/*' });
    await Promise.allSettled(tabs.filter(tab => Number.isInteger(tab.id)).map(tab =>
      Promise.resolve().then(() => ext.tabs.sendMessage(tab.id, { type }, { frameId: 0 })).catch(() => {})));
  } catch (_) { /* Tabs may close or unload while the configuration is saved. */ }
}
ext.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== ext.runtime.id) return;
  const game = sender.tab && sender.frameId === 0 && sender.url?.startsWith('https://game.maj-soul.com/');
  const optionsPage = MJBrowserApi.isOptionsSender(sender);
  if (optionsPage && ['model:diagnose', 'model:discover'].includes(message?.type)) {
    modelDiagnostics.run(message).then(async response => {
      if (message.type === 'model:discover' && response?.ok && ['models', 'cc-switch-models'].includes(message.action) && Array.isArray(response.models)) {
        await saveDiscoveredModels(message.config, response.models);
      }
      respond(response);
    });
    return true;
  }
  if (optionsPage && message?.type === 'model:cancel') {
    const valid = typeof message.requestId === 'string' && /^[\w-]{1,100}$/.test(message.requestId);
    respond({ ok: valid, cancelled: valid && modelDiagnostics.cancel(message.requestId) }); return;
  }
  if (optionsPage && message?.type === 'update:status') {
    if (!updateWorker) { respond({ ok: false, error: '读取更新状态失败。' }); return; }
    updateWorker.status().then(respond).catch(() => respond({ ok: false, error: '读取更新状态失败。' })); return true;
  }
  if (optionsPage && message?.type === 'update:configure') {
    if (!updateWorker) { respond({ ok: false, error: '保存更新设置失败。' }); return; }
    updateWorker.configure({ autoCheck: message.autoCheck === true }).then(respond).catch(() => respond({ ok: false, error: '保存更新设置失败。' })); return true;
  }
  if (optionsPage && message?.type === 'update:check') {
    if (!updateWorker) { respond({ ok: false, error: '检查更新失败，请稍后重试。' }); return; }
    updateWorker.check({ manual: message.manual !== false, force: message.force === true }).then(respond).catch(() => respond({ ok: false, error: '检查更新失败，请稍后重试。' })); return true;
  }
  if (message?.type === 'memory:status' && (game || optionsPage)) {
    memoryWorker.store.status().then(value => respond(game ? { enabled: value.enabled, generation: value.generation } : { ok: true, ...value })).catch(() => respond({ ok: false })); return true;
  }
  if (message?.type === 'memory:evidence' && game) {
    if (!Number.isSafeInteger(message.evidence?.generation)) { respond({ ok: false }); return; }
    memoryWorker.store.ingest(message.evidence).then(value => { respond({ ok: true, ...value }); memoryWorker.pump(); }).catch(() => respond({ ok: false })); return true;
  }
  if (message?.type === 'memory:round-start' && game) {
    const identity = message.identity || {};
    memoryWorker.store.pin(`${sender.tab.id}:${identity.matchId}:${identity.roundStartId}`).then(() => respond({ ok: true })).catch(() => respond({ ok: false })); return true;
  }
  if (['memory:configure', 'memory:edit', 'memory:clear'].includes(message?.type) && optionsPage) {
    memoryWorker.cancel();
    const operation = message.type === 'memory:clear' ? memoryWorker.store.clear()
      : message.type === 'memory:configure' ? memoryWorker.store.configure(message.enabled) : memoryWorker.store.edit(message.edit || {});
    Promise.all([operation, clearAgentData(false)]).then(([value]) => { respond({ ok: true, ...value }); notifyModelConfigChanged(); }).catch(() => respond({ ok: false, error: '记忆更新失败，请重试。' })); return true;
  }
  if (message?.type === 'agent:usage' && optionsPage) {
    Promise.all([runStore.list(), typeof runStore.summary === 'function' ? runStore.summary() : null])
      .then(([records, summary]) => respond({ ok: true, records, ...(summary ? { summary } : {}) }))
      .catch(() => respond({ ok: false, error: '读取用量记录失败。' })); return true;
  }
  if (message?.type === 'agent:clear-data' && !sender.tab?.url?.startsWith('https://game.maj-soul.com/') && optionsPage) {
    clearAgentData().then(async () => { await notifyModelConfigChanged(); respond({ ok: true }); }).catch(() => respond({ ok: false, error: '清除本地记录失败，请重试。' })); return true;
  }
  if (message?.type?.startsWith('discussion:') && game) {
    (async () => {
      await discussionReady;
      switch (message.type) {
        case 'discussion:list': return { ok: true, records: await discussions.list() };
        case 'discussion:save': return { ok: true, record: await discussions.save(message.record) };
        case 'discussion:patch': return { ok: true, record: await discussions.patch(message.id, message.patch || {}) };
        case 'discussion:ask': return { ok: true, record: await discussions.ask(message.id, message.question, message.token) };
      }
      throw new Error('未知讨论操作。');
    })().then(respond).catch(e => respond({ ok: false, error: e.message })); return true;
  }
  if (message?.type === 'model:settings' && game) {
    const targetTab = message.provider === 'mjai' ? 'mjai' : message.provider === 'chat' ? 'chat' : null;
    if (targetTab) {
      Promise.resolve(ext.storage.local.set({ pendingOptionsAction: { type: 'open-provider', provider: targetTab, at: Date.now() } }))
        .catch(() => {})
        .then(() => openExtensionOptionsPage())
        .then(respond);
      return true;
    }
    openExtensionOptionsPage().then(respond);
    return true;
  }
  if (message?.type === 'model:check-update' && game) {
    Promise.resolve(ext.storage.local.set({ pendingOptionsAction: { type: 'check-update', at: Date.now() } }))
      .catch(() => {})
      .then(() => openExtensionOptionsPage())
      .then(respond);
    return true;
  }
  if (message?.type === 'model:preferences' && game) {
    const p = message.preferences || {}, preferences = {};
    for (const key of ['danger', 'efficiency', 'strategy', 'automatic', 'useModel']) preferences[key] = p[key] === true;
    for (const [key, min, max, fallback] of [['modelFromTurn', 1, 18, 1], ['interval', 1, 60, 8], ['limit', 1, 100, 20]]) preferences[key] = Number.isFinite(p[key]) ? Math.min(max, Math.max(min, Math.trunc(p[key]))) : fallback;
    ext.storage.local.set({ analysisPreferences: preferences }).then(() => respond({ ok: true })).catch(() => respond({ ok: false }));
    return true;
  }
  if (message?.type === 'model:status' && game) {
    ext.storage.local.get(['modelConfig', 'analysisPreferences', 'analysisProviders', 'llmProfilesV1', 'discoveredChatModels']).then(async stored => {
      const c = stored.modelConfig;
      const { chat, mjai, mjaiEngine, mjaiExplain, chatCfg } = await inspectAllModes(stored);
      const spec = MJModelEndpoint.balanceSpec(chatCfg);
      const budgetStatus = await readBudgetStatus(chatCfg);
      respond({
        preferences: stored.analysisPreferences,
        enabled: !!c?.enabled,
        model: c?.model || '',
        chatModel: chatCfg?.model || '',
        availableModels: readDiscoveredModels(stored, chatCfg),
        provider: c?.provider === 'mjai' ? 'mjai' : 'chat',
        workflow: c?.workflow || 'llm',
        engineProfile: c?.engineProfile || 'legacy',
        modes: { chat, mjai, mjaiEngine, mjaiExplain },
        balanceProvider: spec ? { provider: spec.provider, label: spec.label } : null,
        budgetStatus
      });
    }).catch(() => respond({ enabled: false, provider: 'chat' })); return true;
  }
  if (message?.type === 'model:list-models' && game) {
    (async () => {
      const stored = await ext.storage.local.get(['modelConfig', 'analysisProviders', 'llmProfilesV1', 'discoveredChatModels']);
      const chatCfg = savedProviderConfig(stored, 'chat');
      if (!chatCfg?.endpoint) return { ok: false, error: '请先点这里配置大模型 API', settingsTab: 'chat' };
      const response = await modelDiagnostics.run({
        type: 'model:discover',
        config: chatCfg,
        action: 'models',
        requestId: 'panel-models-' + Date.now()
      });
      if (!response?.ok) return { ok: false, error: response?.error || '获取模型列表失败，请检查接口配置。' };
      await saveDiscoveredModels(chatCfg, response.models);
      return { ok: true, models: sanitizeDiscoveredModels(response.models) };
    })().then(respond).catch(() => respond({ ok: false, error: '获取模型列表失败，请稍后重试。' }));
    return true;
  }
  if (message?.type === 'model:switch-model' && game) {
    (async () => {
      const nextModel = typeof message.model === 'string' ? message.model.trim() : '';
      if (!nextModel || nextModel.length > 200 || /[\u0000-\u001f\u007f]/.test(nextModel)) {
        return { ok: false, error: '模型名称无效。' };
      }
      const stored = await ext.storage.local.get(['modelConfig', 'analysisProviders', 'llmProfilesV1', 'discoveredChatModels']);
      const chatCfg = savedProviderConfig(stored, 'chat');
      const nextChatCfg = chatCfg ? { ...chatCfg, provider: 'chat', model: nextModel } : null;
      const check = await inspectChatMode(nextChatCfg);
      if (!check.ready || !nextChatCfg) {
        return { ok: false, error: check.reason || '请先配置大模型 API。', settingsTab: check.settingsTab || 'chat' };
      }
      const providers = { ...(stored.analysisProviders && typeof stored.analysisProviders === 'object' ? stored.analysisProviders : {}) };
      providers.chat = { ...(providers.chat || {}), ...nextChatCfg };
      const active = stored.modelConfig;
      const activeIsChat = !active || active.provider !== 'mjai';
      const nextModelConfig = activeIsChat
        ? { ...(active && typeof active === 'object' ? active : {}), ...nextChatCfg, enabled: active ? !!active.enabled : true }
        : active;
      const patch = { analysisProviders: providers };
      if (nextModelConfig) patch.modelConfig = nextModelConfig;
      if (stored.llmProfilesV1 && Array.isArray(stored.llmProfilesV1.profiles)) {
        const dirKey = chatDirectoryKey(nextChatCfg);
        const activeId = stored.llmProfilesV1.activeId;
        const profiles = stored.llmProfilesV1.profiles.map(item =>
          item && item.id === activeId && item.config && chatDirectoryKey(item.config) === dirKey
            ? { ...item, config: { ...item.config, model: nextModel } }
            : item
        );
        patch.llmProfilesV1 = { ...stored.llmProfilesV1, profiles };
      }
      analysisWorker.cancelAll();
      memoryWorker.cancel();
      await Promise.allSettled([clearAgentData(false), memoryWorker.store.invalidate()]);
      modelSwitchTarget = nextModel;
      modelSwitchUntil = Date.now() + 3000;
      await ext.storage.local.set(patch);
      return {
        ok: true,
        enabled: !!nextModelConfig?.enabled,
        model: nextModelConfig?.model || nextModel,
        chatModel: nextModel,
        provider: nextModelConfig?.provider === 'mjai' ? 'mjai' : 'chat',
        workflow: nextModelConfig?.workflow || 'llm',
        availableModels: readDiscoveredModels(stored, nextChatCfg)
      };
    })().then(respond).catch(() => respond({ ok: false, error: '切换模型失败，请重试。' }));
    return true;
  }
  if (message?.type === 'model:balance' && (game || optionsPage)) {
    fetchModelBalance(message.force === true).then(respond).catch(() => respond({ ok: false, supported: false, error: '查询余额失败。' }));
    return true;
  }
  if (message?.type === 'model:update-budget' && game) {
    (async () => {
      const stored = await ext.storage.local.get(['modelConfig', 'analysisProviders', 'llmProfilesV1']);
      const chatCfg = savedProviderConfig(stored, 'chat');
      if (!chatCfg || !chatCfg.endpoint) {
        return { ok: false, error: '请先在模型配置中接入大模型 API。' };
      }
      const raw = message.budget && typeof message.budget === 'object' ? message.budget : {};
      const parseOptPos = (value, label) => {
        if (value === null || value === undefined || value === '') return null;
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) throw new Error(`${label}须为非负数字；留空或填 0 表示不限。`);
        return n === 0 ? null : n;
      };
      const dailyCost = parseOptPos(raw.dailyCost, '每日费用上限');
      const dailyTokensRaw = parseOptPos(raw.dailyTokens, '每日 Token 上限');
      const dailyTokens = dailyTokensRaw !== null ? Math.round(dailyTokensRaw) : null;
      const lowBalanceAlert = parseOptPos(raw.lowBalanceAlert, '余额预警阈值');
      let appliedPricing = null, appliedReferenceLabel = null;
      if (dailyCost !== null) {
        const p = chatCfg.pricing || {};
        const hasPricing = Boolean(p.currency && typeof p.input === 'number' && Number.isFinite(p.input) && typeof p.output === 'number' && Number.isFinite(p.output));
        if (!hasPricing) {
          const ref = typeof MJModelEndpoint.lookupReferencePricing === 'function'
            ? MJModelEndpoint.lookupReferencePricing(chatCfg.model, '', chatCfg.endpoint)
            : null;
          if (!ref) {
            return { ok: false, error: `未知模型「${chatCfg.model || '当前模型'}」，设置每日费用上限需先在模型配置中手动填写币种与输入/输出单价。` };
          }
          appliedPricing = {
            ...ref.pricing,
            ...(typeof p.multiplier === 'number' && Number.isFinite(p.multiplier) && p.multiplier !== 1 ? { multiplier: p.multiplier } : {})
          };
          appliedReferenceLabel = ref.label;
        }
      }
      const nextBudget = (dailyCost === null && dailyTokens === null && lowBalanceAlert === null)
        ? null
        : { dailyCost, dailyTokens, ...(lowBalanceAlert !== null ? { lowBalanceAlert } : {}) };
      const applyBudget = cfg => {
        if (!cfg || typeof cfg !== 'object') return cfg;
        const copy = { ...cfg };
        if (nextBudget) copy.budget = nextBudget;
        else delete copy.budget;
        if (appliedPricing) copy.pricing = { ...appliedPricing };
        return copy;
      };
      const patch = {};
      if (stored.modelConfig && typeof stored.modelConfig === 'object' && stored.modelConfig.provider !== 'mjai') {
        patch.modelConfig = applyBudget(stored.modelConfig);
      }
      if (stored.analysisProviders && typeof stored.analysisProviders === 'object') {
        const nextProviders = { ...stored.analysisProviders };
        if (nextProviders.chat && typeof nextProviders.chat === 'object') {
          nextProviders.chat = applyBudget(nextProviders.chat);
        } else {
          nextProviders.chat = applyBudget(chatCfg);
        }
        patch.analysisProviders = nextProviders;
      }
      if (stored.llmProfilesV1 && Array.isArray(stored.llmProfilesV1.profiles) && stored.llmProfilesV1.profiles.length) {
        const activeId = stored.llmProfilesV1.activeId || stored.llmProfilesV1.profiles[0]?.id;
        patch.llmProfilesV1 = {
          ...stored.llmProfilesV1,
          profiles: stored.llmProfilesV1.profiles.map(item =>
            item?.id === activeId && item?.config ? { ...item, config: applyBudget(item.config) } : item
          )
        };
      }
      const updatedChatCfg = applyBudget(chatCfg);
      budgetUpdateUntil = Date.now() + 3000;
      await ext.storage.local.set(patch);
      const budgetStatus = await readBudgetStatus(updatedChatCfg);
      return { ok: true, budgetStatus, ...(appliedReferenceLabel ? { appliedReferencePricing: appliedReferenceLabel } : {}) };
    })().then(respond).catch(e => respond({ ok: false, error: e?.message || '保存预算设置失败。' }));
    return true;
  }
  if (message?.type === 'model:switch-mode' && game) {
    (async () => {
      const target = message.provider === 'mjai' ? 'mjai' : message.provider === 'chat' ? 'chat' : null;
      if (!target) return { ok: false, error: '未知分析模式。' };
      const stored = await ext.storage.local.get(['modelConfig', 'analysisProviders', 'llmProfilesV1', 'discoveredChatModels']);
      const { chat, mjai, mjaiEngine, mjaiExplain, chatCfg, mjaiCfg } = await inspectAllModes(stored);
      const requestedWorkflow = target === 'mjai'
        ? (message.workflow === 'mortal-explain' ? 'mortal-explain' : message.workflow === 'engine' ? 'engine' : (mjaiCfg?.workflow === 'mortal-explain' ? 'mortal-explain' : 'engine'))
        : 'llm';
      const check = target === 'mjai' ? (requestedWorkflow === 'mortal-explain' ? mjaiExplain : mjaiEngine) : chat;
      const targetCfg = target === 'mjai' ? mjaiCfg : chatCfg;
      const modes = { chat, mjai, mjaiEngine, mjaiExplain };
      if (!check.ready || !targetCfg) {
        return { ok: false, error: check.reason || '所选模式尚未配置完成。', settingsTab: check.settingsTab || target, modes };
      }
      const providers = { ...(stored.analysisProviders && typeof stored.analysisProviders === 'object' ? stored.analysisProviders : {}) };
      const active = stored.modelConfig;
      if (active && typeof active === 'object') {
        const activeProvider = active.provider === 'mjai' ? 'mjai' : 'chat';
        providers[activeProvider] = { ...(providers[activeProvider] || {}), ...active, provider: activeProvider, enabled: false };
      }
      const nextConfig = target === 'mjai'
        ? { ...targetCfg, provider: 'mjai', workflow: requestedWorkflow, enabled: true }
        : { ...targetCfg, provider: 'chat', enabled: true };
      providers[target] = nextConfig;
      analysisWorker.cancelAll();
      memoryWorker.cancel();
      await Promise.allSettled([clearAgentData(false), memoryWorker.store.invalidate()]);
      modeSwitchSignature = modeSignatureOf(nextConfig);
      modeSwitchUntil = Date.now() + 3000;
      await ext.storage.local.set({ modelConfig: nextConfig, analysisProviders: providers });
      return {
        ok: true,
        enabled: true,
        model: nextConfig.model || '',
        chatModel: chatCfg?.model || '',
        availableModels: readDiscoveredModels(stored, chatCfg),
        provider: target,
        workflow: nextConfig.workflow || 'llm',
        engineProfile: nextConfig.engineProfile || 'legacy',
        modes: { chat, mjai: target === 'mjai' ? check : mjai, mjaiEngine, mjaiExplain }
      };
    })().then(respond).catch(() => respond({ ok: false, error: '切换模式失败，请重试。' }));
    return true;
  }
  if (message?.type === 'model:cancel' && game) { analysisWorker.cancel(sender.tab.id); respond({ ok: true }); return; }
  if (message?.type === 'model:prepare' && game) {
    analysisWorker.prepare(message).then(respond);
    return true;
  }
  if (message?.type !== 'model:analyze' || !game) return;
  analysisWorker.analyze(message, sender.tab.id).then(respond);
  return true;
});
