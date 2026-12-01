'use strict';
const root = typeof globalThis !== 'undefined' ? globalThis : this;
const ext = root.MJBrowserApi?.get?.() || (typeof browser !== 'undefined' && browser?.runtime ? browser : typeof chrome !== 'undefined' ? chrome : null);
const DEFAULT_RUNTIME_DOWNLOAD_URL = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.16.10/majsoul-model-manager-windows-x64-0.16.10.zip';
const DEFAULT_REPO_URL = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent';
const DEFAULT_RELEASES_PAGE_URL = DEFAULT_REPO_URL + '/releases';
const STAR_PROMPT_STORAGE_KEY = 'firstRunStarPromptSeenV1';
const STAR_PROMPT_FALLBACK_KEY = 'mj-star-prompt-seen-v1';
const UPDATE_PERMISSION_ORIGIN = 'https://api.github.com/*';
const UPDATE_WEB_PERMISSION_ORIGIN = 'https://github.com/*';
let runtimeDownloadUrl = DEFAULT_RUNTIME_DOWNLOAD_URL;
const $ = id => document.getElementById(id);
function inferTone(text) {
  if (!text) return '';
  if (/失败|无效|未授予|未找到|未检测到|不能|须为|请先|请填写|错误|拒绝|超时/.test(text)) return 'error';
  if (/尚未保存|草稿|取消|保持关闭|仍关闭/.test(text)) return 'warn';
  if (/已保存|已关闭|已停用|已清除|已导出|已连接|已完成|通过|已加载|已识别/.test(text)) return 'ok';
  return '';
}
function applyFeedback(el, text) {
  if (!el) return;
  el.textContent = text;
  if (el.dataset) {
    const tone = inferTone(text);
    if (tone) el.dataset.tone = tone; else delete el.dataset.tone;
  }
}
const status = text => { applyFeedback($('status'), text); };
let hasUnsavedChanges = false;
function resetKeyMask() {
  if ($('key')) $('key').type = 'password';
  if ($('toggleKey')) {
    $('toggleKey').setAttribute?.('aria-pressed', 'false');
    $('toggleKey').setAttribute?.('aria-label', '显示密钥');
    $('toggleKey').title = '显示';
  }
}
function syncHeaderState(dirty = null) {
  if (typeof dirty === 'boolean') hasUnsavedChanges = dirty;
  const badge = $('stateBadge');
  if (badge) {
    badge.textContent = currentEnabled ? '已启用' : '未启用';
    if (badge.dataset) badge.dataset.active = currentEnabled ? 'true' : 'false';
  }
  if ($('dirtyBadge')) $('dirtyBadge').hidden = !hasUnsavedChanges;
}
const providerOf = c => c?.provider === 'mjai' ? 'mjai' : 'chat';
let currentProvider = 'chat', currentEnabled = false, drafts = {}, profiles, engineProfiles;
let diagnosticGeneration = 0, diagnosticRequestId = null;
let pairingController = null;
function cancelPairing() {
  pairingController?.abort();
  pairingController = null;
  if ($('connectRuntime')) $('connectRuntime').disabled = false;
  if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = false;
}
// This identity stays in page memory only: never persist or display credentials.
let modelDirectoryIdentity = null;
function directoryIdentity() {
  let address = $('endpoint').value.trim();
  try { address = MJModelEndpoint.endpoint(address).href; } catch (_) { /* Invalid drafts must also invalidate an old directory. */ }
  return JSON.stringify([currentProvider, profiles?.activeId, address, $('key').value.trim()]);
}
function syncModelDirectory() {
  if (modelDirectoryIdentity !== null && modelDirectoryIdentity === directoryIdentity()) return;
  modelDirectoryIdentity = null;
  const select = $('discoveredModels'); select.replaceChildren(); select.disabled = true;
  const option = document.createElement('option'); option.value = ''; option.textContent = '请为当前配置加载模型（也可手填）'; select.appendChild(option); select.value = '';
}
function cancelDiagnostic() {
  cancelPairing();
  diagnosticGeneration++;
  if (diagnosticRequestId) ext?.runtime?.sendMessage?.({ type: 'model:cancel', requestId: diagnosticRequestId }).catch(() => {});
  diagnosticRequestId = null;
  $('diagnosticStatus').textContent = '';
}
function renderProfiles() {
  const select = $('profile'); select.replaceChildren();
  for (const item of profiles.profiles) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; select.appendChild(option); }
  select.value = profiles.activeId; $('profileName').value = MJModelProfiles.active(profiles).name;
}
function captureProfile() {
  if (currentProvider === 'chat') profiles = MJModelProfiles.upsert(profiles, { id: profiles.activeId, name: $('profileName').value, config: { ...MJModelProfiles.active(profiles).config, ...fields('chat') } });
}

const configStore = MJModelConfigStore.create({ storage: ext.storage.local, clearAgentData: () => ext?.runtime?.sendMessage?.({ type: 'agent:clear-data' }) });
const defaults = MJModelConfigStore.defaults;
const priceFields = { input: 'priceInput', output: 'priceOutput', cacheRead: 'priceCacheRead', cacheWrite: 'priceCacheWrite' };
function pricingFields() {
  return { currency: $('priceCurrency').value.trim() || null,
    ...Object.fromEntries(Object.entries(priceFields).map(([key, id]) => [key, $(id).value.trim() === '' ? null : Number($(id).value)])) };
}
function fields(provider) { return { provider, enabled: currentEnabled, endpoint: $('endpoint').value.trim(), model: provider === 'mjai' ? 'mjai' : $('model').value, apiKey: $('key').value.trim(),
  ...(provider === 'mjai' ? { workflow: $('engineExplain').checked ? 'mortal-explain' : 'engine', engineProfile: engineProfiles?.activeId || 'custom' } : {}),
  ...(provider === 'chat' ? { endpointInput: $('endpoint').value.trim(), thinking: !$('thinking').disabled && $('thinking').checked, maxTokens: Number($('maxTokens').value),
    contextMode: 'round', toolCalling: true, pricing: pricingFields() } : {}) }; }
function updateThinking() {
  const supported = currentProvider === 'chat' && MJModelEndpoint.supportsThinking($('endpoint').value.trim(), $('model').value.trim());
  $('thinking').disabled = !supported;
  $('thinkingHint').textContent = supported ? '开启后可能增加耗时与费用。' : '仅支持 DeepSeek 官方接口；经网关请直接在网关侧配置。';
}
function show(provider) {
  const c = drafts[provider] || defaults(provider), engine = provider === 'mjai';
  currentProvider = provider;
  if ($('pageTitle')) $('pageTitle').textContent = engine ? '本地麻将模型' : '模型管理';
  if ($('pageDescription')) $('pageDescription').textContent = engine ? '本机运行 Mortal / Akagi 四麻引擎。' : '连接自有大模型 API。';
  for (const [id, active] of [['navChat', !engine], ['navEngine', engine]]) {
    const tab = $(id);
    if (tab) { if (active && !$('modelSettings')?.hidden) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current'); }
  }
  $('engineExplain').disabled = !engine; $('engineExplain').checked = c.workflow === 'mortal-explain';
  $('profilesPanel').hidden = engine;
  $('engineSetup').hidden = !engine;
  if ($('manualConnection')) { $('manualConnection').open = !engine; $('manualConnectionSummary').hidden = !engine; }
  const engineSelect = $('engineProfile'); engineSelect.replaceChildren();
  for (const item of engineProfiles?.profiles || []) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; engineSelect.appendChild(option); }
  engineSelect.value = engineProfiles?.activeId || 'custom';
  $('engineGuide').href = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/blob/main/docs/guides/MJAI.md';
  $('modelManager').href = 'http://127.0.0.1:17343/';
  if ($('runtimeDownload')) $('runtimeDownload').href = runtimeDownloadUrl;
  if ($('guideModelManager')) $('guideModelManager').href = 'http://127.0.0.1:17343/';
  if ($('guideRuntimeDownload')) $('guideRuntimeDownload').href = runtimeDownloadUrl;
  $('provider').value = provider; currentEnabled = !!c.enabled;
  $('endpoint').value = engine ? (c.endpoint || '') : (c.endpointInput || c.endpoint || ''); $('endpoint').placeholder = engine ? 'http://127.0.0.1:17341/analyze' : 'https://api.deepseek.com/v1';
  $('endpointHint').textContent = engine ? '仅支持 localhost / 127.0.0.1 的 HTTP /analyze 接口。' : '自动补全 /chat/completions，也可填写完整接口地址。';
  $('model').value = engine ? 'mjai' : c.model || ''; $('model').readOnly = engine;
  $('chatOptions').hidden = engine; $('maxTokens').disabled = engine;
  for (const id of ['priceCurrency', ...Object.values(priceFields)]) $(id).disabled = engine;
  $('thinking').checked = c.thinking === true;
  $('maxTokens').value = Number.isInteger(c.maxTokens) && c.maxTokens >= 1 && c.maxTokens <= 393216 ? c.maxTokens : MJModelEndpoint.defaultMaxTokens(c.thinking === true);
  $('priceCurrency').value = typeof c.pricing?.currency === 'string' ? c.pricing.currency : '';
  for (const [key, id] of Object.entries(priceFields)) $(id).value = typeof c.pricing?.[key] === 'number' ? String(c.pricing[key]) : '';
  updateThinking();
  $('key').value = c.apiKey || ''; $('key').required = false;
  resetKeyMask();
  $('key').placeholder = engine ? '填写本地服务的 Token' : '填写密钥；无密钥的本地服务可留空';
  $('keyLabel').textContent = engine ? '分析 Bearer Token（不是管理 Token）' : 'API Key';
  $('providerHint').textContent = engine ? '扩展与运行包不捆绑权重，按需安装模型并手动启动；自备 mjai 服务也可手动填写。仅支持可验证的四麻局面与动作。关闭分析停止请求。' : '';
  syncModelDirectory();
  syncHeaderState();
}
async function load(generation = configStore.generation) {
  const state = await configStore.load();
  if (generation !== configStore.generation) return;
  ({ profiles, drafts, engineProfiles } = state); renderProfiles(); show(state.provider); syncHeaderState(false);
}
load().catch(() => status('读取设置失败，请重新打开设置页。'));
$('provider').onchange = () => {
  cancelDiagnostic(); configStore.invalidate();
  try {
    captureProfile(); drafts[currentProvider] = fields(currentProvider);
    const next = $('provider').value === 'mjai' ? 'mjai' : 'chat';
    drafts[next] = { ...(drafts[next] || defaults(next)), enabled: false }; show(next); status('');
  } catch (error) { $('provider').value = currentProvider; status(error.message); }
};
for (const [id, provider] of [['navChat', 'chat'], ['navEngine', 'mjai']]) {
  if ($(id)) $(id).onclick = () => { if (currentProvider !== provider) { $('provider').value = provider; $('provider').onchange(); } };
}
$('engineProfile').onchange = () => {
  cancelDiagnostic(); configStore.invalidate();
  const next = $('engineProfile').value;
  if (!engineProfiles.profiles.some(p => p.id === next)) { $('engineProfile').value = engineProfiles.activeId; return; }
  const old = engineProfiles.profiles.find(p => p.id === engineProfiles.activeId);
  old.config = fields('mjai');
  engineProfiles.activeId = next;
  const chosen = engineProfiles.profiles.find(p => p.id === next);
  drafts.mjai = { ...chosen.config, enabled: false, engineProfile: next };
  show('mjai'); syncHeaderState(true); status('已切换草稿，分析关闭；请保存后明确开启。');
};
for (const id of ['endpoint', 'model', 'key', 'maxTokens', 'thinking']) $(id).oninput = () => { cancelDiagnostic(); configStore.invalidate(); syncModelDirectory(); updateThinking(); };
$('thinking').onchange = () => {
  const previousDefault = MJModelEndpoint.defaultMaxTokens(!$('thinking').checked);
  if (Number($('maxTokens').value) === previousDefault) $('maxTokens').value = MJModelEndpoint.defaultMaxTokens($('thinking').checked);
};
$('config').onsubmit = async event => {
  event.preventDefault();
  cancelDiagnostic();
  const generation = configStore.invalidate();
  try {
    const c = fields(currentProvider), adapter = c.provider === 'mjai' ? MJEngineEndpoint : MJModelEndpoint;
    const url = adapter.endpoint(c.endpoint);
    if (c.provider === 'chat') {
      MJModelEndpoint.outputOptions(c);
      if (Object.keys(priceFields).some(key => c.pricing[key] !== null && (!Number.isFinite(c.pricing[key]) || c.pricing[key] < 0))) throw new Error('每百万 token 的价格须为非负数字；未知价格请留空。');
      if (c.pricing.currency !== null && c.pricing.currency.length > 16) throw new Error('币种名称不能超过 16 个字符。');
    }
    if (!c.model.trim()) throw new Error('请填写模型名称。');
    if (c.provider === 'mjai' && !c.apiKey) {
      if ($('manualConnection')) $('manualConnection').open = true;
      throw new Error('请填写本地桥接服务的 Bearer Token。');
    }
    if (c.provider === 'chat') MJModelProfiles.validateName($('profileName').value);
    // Request inside the submit gesture, before any asynchronous storage work.
    const origins = [adapter.permissionOrigin(url.href)];
    if (c.workflow === 'mortal-explain') {
      const llm = drafts.chat;
      if (!llm?.endpoint || !llm?.model?.trim()) throw new Error('请先保存独立的 LLM 解释服务配置。');
      MJModelEndpoint.outputOptions(llm);
      origins.push(MJModelEndpoint.permissionOrigin(MJModelEndpoint.endpoint(llm.endpoint).href));
    }
    const allowed = await ext.permissions.request({ origins });
    if (generation !== configStore.generation) return;
    if (!allowed) throw new Error('未授予接口访问权限，设置尚未保存。');
    const rawEndpoint = c.endpoint;
    c.endpoint = url.href;
    c.enabled = true;
    if (c.provider === 'chat') {
      c.endpointInput = rawEndpoint;
      profiles = MJModelProfiles.upsert(profiles, { id: profiles.activeId, name: $('profileName').value, config: { ...MJModelProfiles.active(profiles).config, ...c } });
    }
    const providers = await configStore.save({ config: c, profiles, drafts, engineProfiles }, generation);
    if (providers && generation === configStore.generation) drafts = providers;
    if (generation === configStore.generation) {
      currentEnabled = true;
      if (currentProvider === c.provider) $('endpoint').value = c.provider === 'chat' ? (c.endpointInput || c.endpoint) : c.endpoint;
      if (c.provider === 'chat') renderProfiles();
      syncHeaderState(false);
      status('已保存并启用。回到牌局面板勾选「调用模型」即可使用。');
    }
  } catch (error) { if (generation === configStore.generation) status(error.message); }
};
$('config').addEventListener?.('invalid', event => {
  for (let parent = event.target.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
}, true);
$('disable').onclick = async () => {
  let generation;
  cancelDiagnostic();
  currentEnabled = false;
  profiles = { ...(profiles || MJModelProfiles.migrate({})), profiles: (profiles || MJModelProfiles.migrate({})).profiles.map(item => ({ ...item, config: { ...item.config, enabled: false } })) };
  for (const provider of ['chat', 'mjai']) if (drafts[provider]) drafts[provider].enabled = false;
  try {
    engineProfiles.profiles.forEach(p => { p.config.enabled = false; });
    const pending = configStore.disable({ drafts, profiles, engineProfiles }); generation = configStore.generation; await pending;
    if (generation === configStore.generation) { syncHeaderState(false); status('已停用模型，正在进行的请求将取消。'); }
  } catch (_) { if (generation === configStore.generation) status('停用失败，请重试。'); }
};
$('clear').onclick = async () => {
  let generation;
  cancelDiagnostic();
  profiles = MJModelProfiles.migrate({}); renderProfiles();
  drafts = {}; engineProfiles = MJModelConfigStore.engineProfiles({}); show('chat');
  try {
    const pending = configStore.clear(); generation = configStore.generation; await pending;
    if (generation === configStore.generation) { syncHeaderState(false); status('已清除所有服务配置、密钥、本地会话和运行用量。'); }
  } catch (_) { if (generation === configStore.generation) status('清除失败，请重试。'); }
};
$('clearAgentData').onclick = async () => {
  const button = $('clearAgentData'); button.disabled = true;
  try {
    const result = await configStore.enqueue(() => ext.runtime.sendMessage({ type: 'agent:clear-data' }));
    if (result?.ok === false) throw new Error(result.error || '清除失败，请重试。');
    status('已清除本地会话和运行用量。');
  } catch (error) { status(error.message || '清除失败，请重试。'); }
  finally { button.disabled = false; }
};
$('exportUsage').onclick = async () => {
  const button = $('exportUsage'); button.disabled = true;
  try {
    const response = await configStore.enqueue(() => ext.runtime.sendMessage({ type: 'agent:usage' }));
    if (response?.ok !== true || !Array.isArray(response.records)) throw new Error(response?.error || '读取用量记录失败，请重试。');
    const now = new Date().toISOString();
    const blob = new Blob([JSON.stringify({ format: 'mj-agent-usage-v1', exportedAt: now, records: response.records }, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    try {
      link.href = url; link.download = 'mahjong-usage-' + now.replace(/[:.]/g, '-') + '.json';
      link.hidden = true; document.body.appendChild(link); link.click();
    } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
    status('已导出 ' + response.records.length + ' 条本地用量记录。');
  } catch (error) { status(error.message || '导出失败，请重试。'); }
  finally { button.disabled = false; }
};

// Profile edits remain local until the user saves. Never enable on selection.
$('profile').onchange = () => {
  const id = $('profile').value;
  try { captureProfile(); profiles = MJModelProfiles.select(profiles, id); cancelDiagnostic(); configStore.invalidate();
    drafts.chat = { ...defaults('chat'), ...MJModelProfiles.active(profiles).config, enabled: false }; renderProfiles(); show('chat'); syncHeaderState(true); status('已选择配置；保存后应用，分析保持关闭。');
  } catch (error) { $('profile').value = profiles.activeId; status(error.message); }
};
function newProfile(preset) {
  try { captureProfile(); let name = preset === 'magpie' ? 'Magpie' : preset === 'cc-switch' ? 'CC Switch' : '新直连配置', suffix = 2;
    const base = name; while (profiles.profiles.some(item => item.name === name)) name = base + ' ' + suffix++;
    const config = { ...defaults('chat'), ...(preset === 'magpie' ? { endpoint: 'http://127.0.0.1:3425/v1', apiKey: 'magpie-majsoul-agent' } : preset === 'cc-switch' ? { endpoint: 'http://127.0.0.1:15721/v1' } : {}) };
    profiles = MJModelProfiles.upsert(profiles, { name, config }); cancelDiagnostic(); configStore.invalidate();
    drafts.chat = config; renderProfiles(); show('chat'); syncHeaderState(true); status('新配置尚未保存；分析保持关闭。');
  } catch (error) { status(error.message); }
}
$('newProfile').onclick = () => newProfile(false);
$('magpiePreset').onclick = () => newProfile('magpie');
$('ccSwitchPreset').onclick = () => newProfile('cc-switch');
$('deleteProfile').onclick = () => {
  try { profiles = MJModelProfiles.remove(profiles, profiles.activeId); cancelDiagnostic(); configStore.invalidate();
    drafts.chat = { ...defaults('chat'), ...MJModelProfiles.active(profiles).config, enabled: false }; renderProfiles(); show('chat'); syncHeaderState(true); status('删除尚未保存；保存后应用。');
  } catch (error) { status(error.message); }
};
$('discoveredModels').onchange = () => { if (modelDirectoryIdentity !== directoryIdentity()) { syncModelDirectory(); return; } if ($('discoveredModels').value) { $('model').value = $('discoveredModels').value; cancelDiagnostic(); configStore.invalidate(); updateThinking(); syncHeaderState(true); } };
async function modelOperation(action) {
  cancelDiagnostic();
  syncModelDirectory();
  const generation = diagnosticGeneration, c = fields('chat'), requestIdentity = directoryIdentity();
  try {
    const url = MJModelEndpoint.endpoint(c.endpoint); MJModelEndpoint.outputOptions(c);
    if (action === 'diagnose' && !c.model) throw new Error('请先填写模型名称。');
    const allowed = await ext.permissions.request({ origins: [MJModelEndpoint.permissionOrigin(url.href)] });
    if (generation !== diagnosticGeneration || requestIdentity !== directoryIdentity()) return;
    if (!allowed) { $('diagnosticStatus').textContent = '未授予接口访问权限，未发送请求。'; return; }
    diagnosticRequestId = 'options-' + Date.now() + '-' + generation;
    $('diagnosticStatus').textContent = action === 'diagnose' ? '正在发送人工测试请求（可能收费）…' : '正在请求服务…';
    const response = await ext.runtime.sendMessage({ type: action === 'diagnose' ? 'model:diagnose' : 'model:discover', config: c, requestId: diagnosticRequestId, ...(action !== 'diagnose' ? { action } : {}) });
    if (generation !== diagnosticGeneration || requestIdentity !== directoryIdentity()) return;
    if (!response?.ok) { $('diagnosticStatus').textContent = response?.error || '后台请求失败，请重试。'; return; }
    if (action === 'models' || action === 'cc-switch-models') {
      modelDirectoryIdentity = requestIdentity;
      const select = $('discoveredModels'); select.replaceChildren(); select.disabled = false;
      const empty = document.createElement('option'); empty.value = ''; empty.textContent = '请选择（不自动覆盖手填模型）'; select.appendChild(empty);
      for (const model of response.models) { const option = document.createElement('option'); option.value = model.id; option.textContent = model.name ? model.name + ' — ' + model.id : model.id; select.appendChild(option); }
      $('diagnosticStatus').textContent = action === 'cc-switch-models' && !response.models.length ? 'CC Switch 返回空目录；请检查 Codex 的受管理目录引用，也可继续手填模型 ID。' : '已加载 ' + response.models.length + ' 个模型；工具能力仍需单独测试。';
    } else $('diagnosticStatus').textContent = action === 'hello' ? '已识别 Magpie；未验证模型能力。' : '接口、固定工具往返和最终 JSON 最小合同通过；不代表麻将分析或真实网关全面兼容。';
  } catch (_) { if (generation === diagnosticGeneration) $('diagnosticStatus').textContent = '请求未完成，请检查地址、权限和后台服务。'; }
  finally { if (generation === diagnosticGeneration) diagnosticRequestId = null; }
}
$('diagnose').onclick = () => modelOperation('diagnose');
$('magpieHello').onclick = () => modelOperation('hello');
$('loadModels').onclick = () => modelOperation('models');
$('loadCcSwitchModels').onclick = () => modelOperation('cc-switch-models');
$('cancelDiagnostic').onclick = () => { cancelDiagnostic(); $('diagnosticStatus').textContent = '测试已取消。'; };

$('config').oninput = () => { cancelDiagnostic(); configStore.invalidate(); syncModelDirectory(); syncHeaderState(true); };
if ($('toggleKey')) $('toggleKey').onclick = () => {
  const input = $('key');
  if (!input) return;
  const visible = input.type === 'text';
  input.type = visible ? 'password' : 'text';
  $('toggleKey').setAttribute?.('aria-pressed', visible ? 'false' : 'true');
  $('toggleKey').setAttribute?.('aria-label', visible ? '显示密钥' : '隐藏密钥');
  $('toggleKey').title = visible ? '显示' : '隐藏';
};
if ($('themeToggle') && typeof document !== 'undefined' && document.documentElement) {
  const THEME_KEY = 'mj-options-theme-v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const buildThemeIcon = dark => {
    if (typeof document.createElementNS !== 'function') return null;
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.7'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']]) {
      svg.setAttribute(k, v);
    }
    if (dark) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z');
      svg.appendChild(path);
    } else {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '4');
      const rays = document.createElementNS(SVG_NS, 'path');
      rays.setAttribute('d', 'M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42');
      svg.appendChild(circle);
      svg.appendChild(rays);
    }
    return svg;
  };
  const applyTheme = mode => {
    const dark = mode === 'dark';
    const current = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = current;
    const icon = buildThemeIcon(dark);
    if (icon && typeof $('themeToggle').replaceChildren === 'function') $('themeToggle').replaceChildren(icon);
    else $('themeToggle').textContent = dark ? '浅色' : '深色';
    const label = dark ? '切换到白天模式' : '切换到黑夜模式';
    $('themeToggle').setAttribute?.('aria-label', label);
    $('themeToggle').title = label;
  };
  let initialTheme = 'light';
  try {
    const savedTheme = root.localStorage?.getItem(THEME_KEY);
    if (savedTheme === 'dark' || savedTheme === 'light') initialTheme = savedTheme;
    else if (root.matchMedia?.('(prefers-color-scheme: dark)').matches) initialTheme = 'dark';
  } catch (_) {}
  applyTheme(initialTheme);
  $('themeToggle').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { root.localStorage?.setItem(THEME_KEY, next); } catch (_) {}
  };
}
if (typeof root.addEventListener === 'function') {
  root.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || String(event.key || '').toLowerCase() !== 's') return;
    if ($('modelSettings')?.hidden) return;
    event.preventDefault();
    if (typeof $('config')?.requestSubmit === 'function') $('config').requestSubmit();
    else $('config')?.onsubmit?.({ preventDefault() {} });
  });
}

const PAIRING_STAGE_TEXT = {
  install: '管理页正在下载并安装模型与运行环境（首次可能需要几分钟），完成后将自动继续…',
  'verify-model': '管理页正在校验模型文件，完成后将自动继续…',
  'verify-runtime': '管理页正在校验运行环境，完成后将自动继续…',
  'load-model': '管理页正在加载模型，完成后将自动继续…',
  warmup: '管理页正在检查模型推理，完成后将自动继续…',
  listen: '管理页正在开启分析接口，完成后将自动继续…'
};
function selectEngineDraft(profile) {
  if ($('modelSettings')) $('modelSettings').hidden = false;
  if ($('channelSettings')) $('channelSettings').hidden = true;
  if (currentProvider !== 'mjai') {
    captureProfile();
    drafts[currentProvider] = fields(currentProvider);
  }
  const previous = engineProfiles?.profiles?.find(p => p.id === engineProfiles.activeId);
  if (previous && currentProvider === 'mjai') previous.config = fields('mjai');
  if (engineProfiles?.profiles?.some(p => p.id === profile)) {
    engineProfiles.activeId = profile;
    const chosen = engineProfiles.profiles.find(p => p.id === profile);
    drafts.mjai = { ...chosen.config, enabled: false, engineProfile: profile };
  }
  show('mjai');
  if ($('engineProfile')) $('engineProfile').value = engineProfiles?.activeId || profile;
}
async function startRuntimePairing({ profile, autoEnableAndSave = false, openManager = false, feedbackEl = null } = {}) {
  const report = text => { status(text); if (feedbackEl) applyFeedback(feedbackEl, text); };
  cancelDiagnostic();
  const generation = configStore.invalidate();
  if (currentProvider !== 'mjai' || !MJLocalRuntimePairing.supports(profile)) {
    report('请先选择需要的模型；自备服务可继续手动填写。');
    return;
  }
  const controller = new AbortController();
  pairingController = controller;
  if ($('connectRuntime')) $('connectRuntime').disabled = true;
  if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = true;
  const valid = () => !controller.signal.aborted && generation === configStore.generation && currentProvider === 'mjai' && engineProfiles.activeId === profile;
  let managerOpened = false;
  try {
    // Permission request remains directly inside the user's click gesture.
    const allowed = await ext.permissions.request({ origins: ['http://127.0.0.1/*'] });
    if (!valid()) return;
    if (!allowed) throw new Error('未授予本机访问权限，配置未改变。');
    const result = await MJLocalRuntimePairing.connect(profile, {
      signal: controller.signal,
      notify: state => {
        if (!valid()) return;
        if (state?.preparing === true) {
          report(PAIRING_STAGE_TEXT[state.stage] || '管理页正在自动准备并启动模型，完成后将自动继续…');
          return;
        }
        if (openManager && !managerOpened) {
          managerOpened = true;
          try { Promise.resolve(ext?.tabs?.create?.({ url: 'http://127.0.0.1:17343/' })).catch(() => {}); } catch (_) {}
        }
        report(autoEnableAndSave
          ? '已发送连接请求，请在管理页点一下「一键安装、启动并允许连接」（已安装模型点「启动并允许连接」），完成后将自动启用。'
          : '请在本机模型管理页点击允许连接（未安装或未启动时可直接点一键准备并连接）。');
      }
    });
    if (!valid()) return;
    const chosen = engineProfiles.profiles.find(p => p.id === profile);
    if (chosen) chosen.config = fields('mjai');
    ({ drafts, engineProfiles } = MJLocalRuntimePairing.apply({ drafts, engineProfiles }, result, profile));
    if (autoEnableAndSave) {
      const enabledConfig = { ...drafts.mjai, enabled: true };
      drafts = { ...drafts, mjai: enabledConfig };
      engineProfiles = {
        ...engineProfiles,
        activeId: profile,
        profiles: engineProfiles.profiles.map(p => (p.id === profile ? { ...p, config: enabledConfig } : p))
      };
      const providers = await configStore.save({ config: enabledConfig, profiles, drafts, engineProfiles }, generation);
      if (!valid()) return;
      if (providers) drafts = providers;
      show('mjai');
      syncHeaderState(false);
      report('已完成连接并开启推荐模型！回到牌局面板勾选「调用模型」即可使用。');
      return;
    }
    show('mjai');
    syncHeaderState(true);
    report('已连接，配置尚未保存，分析保持关闭。请检查后保存设置。');
  } catch (error) {
    if (!valid()) return;
    if (error.message === 'Failed to fetch') {
      report(autoEnableAndSave
        ? '未检测到本机运行包（127.0.0.1:17343 未运行）。请先完成第 1 步：下载解压并双击 start.cmd，再回来点此按钮。'
        : '未找到运行包。请下载并解压运行包，双击启动后重试；下载入口见下方。');
      if (autoEnableAndSave) $('guideRuntimeDownload')?.focus?.({ preventScroll: true });
    } else {
      report(error.message);
    }
  } finally {
    if (pairingController === controller) {
      pairingController = null;
      if ($('connectRuntime')) $('connectRuntime').disabled = false;
      if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = false;
    }
  }
}
if ($('connectRuntime')) $('connectRuntime').onclick = () => startRuntimePairing({ profile: engineProfiles.activeId, autoEnableAndSave: false });
if ($('quickSelectBestMortal')) $('quickSelectBestMortal').onclick = () => {
  if (!engineProfiles?.profiles?.some(p => p.id === 'yuchen-582500')) return;
  selectEngineDraft('yuchen-582500');
  return startRuntimePairing({ profile: 'yuchen-582500', autoEnableAndSave: true, openManager: true, feedbackEl: $('guideStatus') });
};
if ($('cancelRuntime')) $('cancelRuntime').onclick = () => { cancelPairing(); configStore.invalidate(); status('连接已取消，配置未改变。'); if ($('guideStatus')) applyFeedback($('guideStatus'), '连接已取消，配置未改变。'); };

if ($('updateSection') || $('checkUpdate') || $('headerCheckUpdate')) {
  let updateGeneration = 0;
  let updatePermissionOrigins = [UPDATE_PERMISSION_ORIGIN, UPDATE_WEB_PERMISSION_ORIGIN];
  let pendingCheckFromPanel = false;
  let latestUpdateStatus = null;
  const formatUpdateTime = value => {
    if (value === null || value === undefined || value === '') return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    try { return date.toLocaleString('zh-CN', { hour12: false }); } catch (_) { return date.toISOString(); }
  };
  const appendInlineMarkdown = (parent, text) => {
    const tokenRe = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*/g;
    let cursor = 0, match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
      if (match[1] !== undefined) {
        const code = document.createElement('code');
        code.textContent = match[1];
        parent.appendChild(code);
      } else if (match[2] !== undefined && match[3] !== undefined) {
        let safeHref = '';
        try {
          const parsed = new URL(match[3]);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') safeHref = parsed.href;
        } catch (_) {}
        if (safeHref) {
          const link = document.createElement('a');
          link.href = safeHref;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          appendInlineMarkdown(link, match[2]);
          parent.appendChild(link);
        } else {
          parent.appendChild(document.createTextNode(match[0]));
        }
      } else if (match[4] !== undefined || match[5] !== undefined) {
        const strong = document.createElement('strong');
        appendInlineMarkdown(strong, match[4] ?? match[5]);
        parent.appendChild(strong);
      } else if (match[6] !== undefined) {
        const em = document.createElement('em');
        appendInlineMarkdown(em, match[6]);
        parent.appendChild(em);
      }
      cursor = tokenRe.lastIndex;
    }
    if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
  };
  const renderMarkdownNotes = (container, markdown) => {
    if (!container) return;
    if (typeof document.createTextNode !== 'function' || typeof container.replaceChildren !== 'function') {
      container.textContent = markdown;
      return;
    }
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const nodes = [];
    let paraLines = [];
    let listStack = [];
    const flushLists = () => { listStack = []; };
    const flushParagraph = () => {
      if (!paraLines.length) return;
      const p = document.createElement('p');
      paraLines.forEach((line, idx) => {
        if (idx > 0) p.appendChild(document.createElement('br'));
        appendInlineMarkdown(p, line);
      });
      nodes.push(p);
      paraLines = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        flushParagraph();
        flushLists();
        const codeLines = [];
        for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i++) codeLines.push(lines[i]);
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        nodes.push(pre);
        continue;
      }
      if (/^\s*$/.test(line)) {
        flushParagraph();
        flushLists();
        continue;
      }
      const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
      if (heading) {
        flushParagraph();
        flushLists();
        const level = heading[1].length;
        const h = document.createElement(level <= 2 ? 'h4' : 'h5');
        h.className = level === 1 ? 'md-h1' : level === 2 ? 'md-h2' : 'md-h3';
        appendInlineMarkdown(h, heading[2]);
        nodes.push(h);
        continue;
      }
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
        flushParagraph();
        flushLists();
        nodes.push(document.createElement('hr'));
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        flushParagraph();
        flushLists();
        const quote = document.createElement('blockquote');
        const quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        i--;
        const p = document.createElement('p');
        quoteLines.forEach((ql, idx) => {
          if (idx > 0) p.appendChild(document.createElement('br'));
          appendInlineMarkdown(p, ql);
        });
        quote.appendChild(p);
        nodes.push(quote);
        continue;
      }
      const listItem = line.match(/^([ \t]*)([-*+]|\d+\.)\s+(.*)$/);
      if (listItem) {
        flushParagraph();
        const indent = listItem[1].replace(/\t/g, '  ').length;
        const type = /^\d+\.$/.test(listItem[2]) ? 'ol' : 'ul';
        while (listStack.length > 0 && indent < listStack[listStack.length - 1].indent) listStack.pop();
        if (listStack.length > 0 && indent === listStack[listStack.length - 1].indent && listStack[listStack.length - 1].type !== type) listStack.pop();
        if (listStack.length === 0) {
          const listEl = document.createElement(type);
          nodes.push(listEl);
          listStack.push({ indent, type, listEl, lastLi: null });
        } else if (indent > listStack[listStack.length - 1].indent) {
          const listEl = document.createElement(type);
          const parentEntry = listStack[listStack.length - 1];
          (parentEntry.lastLi || parentEntry.listEl).appendChild(listEl);
          listStack.push({ indent, type, listEl, lastLi: null });
        }
        const li = document.createElement('li');
        appendInlineMarkdown(li, listItem[3]);
        const current = listStack[listStack.length - 1];
        current.listEl.appendChild(li);
        current.lastLi = li;
        continue;
      }
      flushLists();
      paraLines.push(line.trim());
    }
    flushParagraph();
    flushLists();
    container.replaceChildren(...nodes);
  };
  const setUpdateLink = (element, asset, label) => {
    if (!element) return;
    if (asset?.url) {
      element.href = asset.url;
      element.textContent = label;
      element.hidden = false;
    } else {
      element.hidden = true;
      element.href = '';
      element.removeAttribute?.('href');
    }
  };
  const focusUpdateSection = () => {
    if ($('modelSettings')) $('modelSettings').hidden = false;
    if ($('channelSettings')) $('channelSettings').hidden = true;
    if ($('updateSection')) {
      $('updateSection').open = true;
      $('updateSection').scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  };
  const setUpdateButtonsBusy = busy => {
    if ($('checkUpdate')) $('checkUpdate').disabled = busy;
    if ($('headerCheckUpdate')) $('headerCheckUpdate').disabled = busy;
    if ($('headerCheckUpdateLabel') && busy) $('headerCheckUpdateLabel').textContent = '检查中…';
  };
  const syncHeaderUpdateButton = data => {
    const btn = $('headerCheckUpdate');
    const label = $('headerCheckUpdateLabel');
    if (!btn) return;
    const hasUpdate = data?.latest?.hasUpdate === true;
    if (btn.dataset) btn.dataset.hasUpdate = String(hasUpdate);
    if (label && !btn.disabled) {
      label.textContent = hasUpdate && data.latest?.tagName ? '发现新版本 ' + data.latest.tagName : '检查更新';
    }
    btn.title = hasUpdate && data.latest?.tagName ? '发现新版本 ' + data.latest.tagName + '，点击查看或重新检查' : '检查新版本';
  };
  const renderUpdateState = (data, { source = 'status' } = {}) => {
    if (!data || typeof data !== 'object') return;
    latestUpdateStatus = data;
    if (Array.isArray(data.permissionOrigins) && data.permissionOrigins.length) {
      updatePermissionOrigins = data.permissionOrigins.filter(item => typeof item === 'string' && item);
    } else if (typeof data.permissionOrigin === 'string' && data.permissionOrigin) {
      updatePermissionOrigins = [data.permissionOrigin];
    }
    if ($('updateReleasePage')) $('updateReleasePage').href = data.releasesPageUrl || DEFAULT_RELEASES_PAGE_URL;
    if (data.latest?.runtimeAsset?.url) {
      runtimeDownloadUrl = data.latest.runtimeAsset.url;
      if ($('runtimeDownload')) $('runtimeDownload').href = runtimeDownloadUrl;
      if ($('guideRuntimeDownload')) $('guideRuntimeDownload').href = runtimeDownloadUrl;
    }
    if ($('updateMeta')) {
      const targetLabel = data.target === 'firefox' ? 'Firefox' : 'Chromium';
      const profileSuffix = data.profile === 'chat' ? ' · Chat' : '';
      const versionLabel = data.currentVersion ? 'v' + data.currentVersion : '未知';
      const checkedTime = formatUpdateTime(data.lastCheckedAt);
      $('updateMeta').textContent = '当前版本：' + versionLabel + '（' + targetLabel + profileSuffix + '） · ' + (checkedTime ? '上次检查更新：' + checkedTime : '尚未检查更新');
    }
    if ($('autoCheckUpdate') && typeof data.autoCheck === 'boolean') $('autoCheckUpdate').checked = data.autoCheck;
    if ($('updateResult')) {
      const latest = data.latest;
      if (latest && typeof latest === 'object') {
        $('updateResult').hidden = false;
        if ($('updateHeadline')) {
          const published = formatUpdateTime(latest.publishedAt);
          const prefix = latest.hasUpdate ? '发现新版本 ' : '最新正式版 ';
          $('updateHeadline').textContent = prefix + (latest.tagName || '') + (published ? ' · ' + published.split(' ')[0] : '');
        }
        setUpdateLink($('updateDownload'), latest.asset, '下载更新包');
        if ($('updateDownload')) {
          if (latest.asset?.name) $('updateDownload').title = latest.asset.name;
          if ($('updateDownload').parentElement) $('updateDownload').parentElement.hidden = !latest.asset?.url;
        }
        if ($('updateNotes')) {
          if (typeof latest.notes === 'string' && latest.notes) {
            renderMarkdownNotes($('updateNotes'), latest.notes);
            $('updateNotes').hidden = false;
          } else {
            if (typeof $('updateNotes').replaceChildren === 'function') $('updateNotes').replaceChildren();
            else $('updateNotes').textContent = '';
            $('updateNotes').hidden = true;
          }
        }
      } else {
        $('updateResult').hidden = true;
      }
    }
    if ($('updateStatus')) {
      let text = '';
      if (data.ok === false) {
        text = data.code === 'permission_required'
          ? '未授予 GitHub 更新检查权限，可点「查看发布页」查看。'
          : (data.error || '检查失败，可重试或点「查看发布页」查看。');
      } else if (source === 'configure') {
        text = data.autoCheck ? '已开启每日自动检查。' : '已关闭每日自动检查。';
      } else if (data.latest?.hasUpdate) {
        text = '';
      } else if (source === 'check') {
        text = data.cached || data.notModified ? '已是最新版本（缓存）。' : '已是最新版本。';
      } else if (data.lastError) {
        text = data.lastError;
      }
      $('updateStatus').textContent = text;
    }
    syncHeaderUpdateButton(data);
  };
  const runManualUpdateCheck = async ({ openSection = false } = {}) => {
    const generation = ++updateGeneration;
    if (openSection) focusUpdateSection();
    setUpdateButtonsBusy(true);
    try {
      // Request directly inside the click gesture before any other asynchronous work.
      const allowed = await ext?.permissions?.request?.({ origins: updatePermissionOrigins });
      if (generation !== updateGeneration) return;
      if (!allowed) {
        if ($('updateStatus')) $('updateStatus').textContent = '未授予 GitHub 更新检查权限，可点「查看发布页」查看。';
        return;
      }
      if ($('updateStatus')) $('updateStatus').textContent = '正在检查…';
      const response = await ext?.runtime?.sendMessage?.({ type: 'update:check', manual: true });
      if (generation !== updateGeneration) return;
      if (!response || typeof response !== 'object') {
        if ($('updateStatus')) $('updateStatus').textContent = '检查失败，可重试或点「查看发布页」查看。';
        return;
      }
      renderUpdateState(response, { source: 'check' });
    } catch (_) {
      if (generation === updateGeneration && $('updateStatus')) $('updateStatus').textContent = '检查失败，可重试或点「查看发布页」查看。';
    } finally {
      if (generation === updateGeneration) {
        setUpdateButtonsBusy(false);
        syncHeaderUpdateButton(latestUpdateStatus);
      }
    }
  };
  const runPendingPanelUpdateCheck = async statusData => {
    focusUpdateSection();
    if (statusData?.hasPermission === true) {
      const generation = ++updateGeneration;
      setUpdateButtonsBusy(true);
      if ($('updateStatus')) $('updateStatus').textContent = '正在检查…';
      try {
        const checked = await ext?.runtime?.sendMessage?.({ type: 'update:check', manual: true });
        if (generation !== updateGeneration || !checked || typeof checked !== 'object') return;
        renderUpdateState(checked, { source: 'check' });
      } catch (_) {
        if (generation === updateGeneration && $('updateStatus')) $('updateStatus').textContent = '检查失败，可重试或点「查看发布页」查看。';
      } finally {
        if (generation === updateGeneration) {
          setUpdateButtonsBusy(false);
          syncHeaderUpdateButton(latestUpdateStatus);
        }
      }
    } else {
      if ($('updateStatus')) $('updateStatus').textContent = '点击上方「检查更新」授权并核对版本。';
      $('checkUpdate')?.focus?.({ preventScroll: true });
    }
  };
  const consumePendingOptionsAction = async () => {
    try {
      const stored = await ext?.storage?.local?.get?.('pendingOptionsAction');
      const action = stored?.pendingOptionsAction;
      if (action?.type === 'check-update' && Number.isFinite(action.at) && Date.now() - action.at < 15000) {
        pendingCheckFromPanel = true;
        try { await ext?.storage?.local?.remove?.('pendingOptionsAction'); } catch (_) {}
        return true;
      }
    } catch (_) {}
    return false;
  };
  if ($('updateReleasePage')) $('updateReleasePage').href = DEFAULT_RELEASES_PAGE_URL;
  if (typeof ext?.runtime?.sendMessage === 'function') {
    const initialGeneration = ++updateGeneration;
    Promise.all([
      Promise.resolve().then(() => ext.runtime.sendMessage({ type: 'update:status' })),
      consumePendingOptionsAction()
    ])
      .then(async ([response, fromPanel]) => {
        if (initialGeneration !== updateGeneration || !response || typeof response !== 'object' || response.ok !== true) return;
        renderUpdateState(response, { source: 'status' });
        if (fromPanel || pendingCheckFromPanel) {
          pendingCheckFromPanel = false;
          await runPendingPanelUpdateCheck(response);
          return;
        }
        if (response.autoCheck === true && response.hasPermission === true) {
          const checked = await ext.runtime.sendMessage({ type: 'update:check', manual: false }).catch(() => null);
          if (initialGeneration !== updateGeneration || !checked || typeof checked !== 'object' || !('ok' in checked)) return;
          renderUpdateState(checked, { source: 'auto' });
        }
      })
      .catch(() => {});
  }
  ext?.storage?.onChanged?.addListener?.((changes, area) => {
    if (area && area !== 'local') return;
    const action = changes?.pendingOptionsAction?.newValue;
    if (action?.type !== 'check-update' || !Number.isFinite(action.at) || Date.now() - action.at >= 15000) return;
    Promise.resolve(ext?.storage?.local?.remove?.('pendingOptionsAction')).catch(() => {});
    Promise.resolve(ext?.runtime?.sendMessage?.({ type: 'update:status' }))
      .then(response => {
        if (response?.ok === true) renderUpdateState(response, { source: 'status' });
        return runPendingPanelUpdateCheck(response?.ok === true ? response : latestUpdateStatus);
      })
      .catch(() => focusUpdateSection());
  });
  if ($('checkUpdate')) $('checkUpdate').onclick = () => runManualUpdateCheck({ openSection: false });
  if ($('headerCheckUpdate')) $('headerCheckUpdate').onclick = () => runManualUpdateCheck({ openSection: true });
  if ($('autoCheckUpdate')) $('autoCheckUpdate').onchange = async () => {
    const checkbox = $('autoCheckUpdate');
    const wantEnabled = checkbox.checked === true;
    const generation = ++updateGeneration;
    checkbox.disabled = true;
    try {
      if (wantEnabled) {
        // Request directly inside the user toggle gesture before saving autoCheck.
        const allowed = await ext?.permissions?.request?.({ origins: updatePermissionOrigins });
        if (generation !== updateGeneration) return;
        if (!allowed) {
          checkbox.checked = false;
          if ($('updateStatus')) $('updateStatus').textContent = '未授予 GitHub 更新检查权限，已保持关闭。';
          return;
        }
      }
      const response = await ext?.runtime?.sendMessage?.({ type: 'update:configure', autoCheck: wantEnabled });
      if (generation !== updateGeneration) return;
      if (!response?.ok) {
        checkbox.checked = !wantEnabled;
        if ($('updateStatus')) $('updateStatus').textContent = response?.error || '保存更新设置失败，请重试。';
        return;
      }
      renderUpdateState(response, { source: 'configure' });
    } catch (_) {
      if (generation === updateGeneration) {
        checkbox.checked = !wantEnabled;
        if ($('updateStatus')) $('updateStatus').textContent = '保存更新设置失败，请重试。';
      }
    } finally {
      checkbox.disabled = false;
    }
  };
}

if ($('starPrompt')) {
  const promptEl = $('starPrompt');
  const actionEl = $('starPromptAction');
  if (actionEl) actionEl.href = DEFAULT_REPO_URL;
  const markStarPromptSeen = () => {
    try { root.localStorage?.setItem(STAR_PROMPT_FALLBACK_KEY, '1'); } catch (_) {}
    try { Promise.resolve(ext?.storage?.local?.set?.({ [STAR_PROMPT_STORAGE_KEY]: true })).catch(() => {}); } catch (_) {}
  };
  const closeStarPrompt = () => {
    promptEl.hidden = true;
    markStarPromptSeen();
  };
  if ($('starPromptClose')) $('starPromptClose').onclick = closeStarPrompt;
  if ($('starPromptDismiss')) $('starPromptDismiss').onclick = closeStarPrompt;
  if (actionEl) actionEl.onclick = closeStarPrompt;
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !promptEl.hidden) closeStarPrompt();
    });
  }
  const hasLocalSeen = () => {
    try { return root.localStorage?.getItem(STAR_PROMPT_FALLBACK_KEY) === '1'; } catch (_) { return false; }
  };
  Promise.resolve()
    .then(() => (typeof ext?.storage?.local?.get === 'function' ? ext.storage.local.get(STAR_PROMPT_STORAGE_KEY) : {}))
    .then(stored => {
      if (stored?.[STAR_PROMPT_STORAGE_KEY] === true || hasLocalSeen()) {
        promptEl.hidden = true;
        return;
      }
      // Persist immediately when first shown so closing the tab without clicking still keeps it strictly once.
      markStarPromptSeen();
      promptEl.hidden = false;
    })
    .catch(() => {
      if (hasLocalSeen()) return;
      markStarPromptSeen();
      promptEl.hidden = false;
    });
}
