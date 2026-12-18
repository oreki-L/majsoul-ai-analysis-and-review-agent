'use strict';
const root = typeof globalThis !== 'undefined' ? globalThis : this;
const ext = root.MJBrowserApi?.get?.() || (typeof browser !== 'undefined' && browser?.runtime ? browser : typeof chrome !== 'undefined' ? chrome : null);
const DEFAULT_REPO_URL = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent';
const DEFAULT_RELEASES_PAGE_URL = DEFAULT_REPO_URL + '/releases';
const STAR_PROMPT_STORAGE_KEY = 'firstRunStarPromptSeenV1';
const STAR_PROMPT_FALLBACK_KEY = 'mj-star-prompt-seen-v1';
const UPDATE_PERMISSION_ORIGIN = 'https://api.github.com/*';
const UPDATE_WEB_PERMISSION_ORIGIN = 'https://github.com/*';
const $ = id => document.getElementById(id);
const RUNTIME_ASSET_PREFIX = 'majsoul-model-manager-windows-x64-';
const DEFAULT_RUNTIME_SEARCH_URL = `${DEFAULT_RELEASES_PAGE_URL}?q=majsoul-model-manager`;
const runtimeReleaseVersion = document.body?.dataset?.modelManagerRelease;
const bundledRuntimeVersion = /^\d+\.\d+\.\d+$/.test(runtimeReleaseVersion) ? runtimeReleaseVersion : '';
const bundledRuntimeDownloadUrl = bundledRuntimeVersion
  ? `${DEFAULT_RELEASES_PAGE_URL}/download/v${bundledRuntimeVersion}/${RUNTIME_ASSET_PREFIX}${bundledRuntimeVersion}.zip`
  : '';
function compareSemver(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}
function renderRuntimeDownload(latest) {
  const assetUrl = latest?.runtimeAsset?.url;
  const runtimeVersion = latest?.runtimeAsset?.version;
  const tagName = latest?.tagName;
  const expectedUrl = /^v\d+\.\d+\.\d+$/.test(tagName) && /^\d+\.\d+\.\d+$/.test(runtimeVersion)
    ? `${DEFAULT_RELEASES_PAGE_URL}/download/${tagName}/${RUNTIME_ASSET_PREFIX}${runtimeVersion}.zip`
    : '';
  const latestUrl = expectedUrl && expectedUrl === assetUrl ? expectedUrl : '';
  let downloadUrl = bundledRuntimeDownloadUrl;
  if (latestUrl && (!bundledRuntimeVersion || compareSemver(runtimeVersion, bundledRuntimeVersion) > 0)) {
    downloadUrl = latestUrl;
  }
  for (const id of ['runtimeDownload', 'guideRuntimeDownload']) {
    const link = $(id);
    if (!link) continue;
    link.href = downloadUrl || DEFAULT_RELEASES_PAGE_URL;
    link.textContent = downloadUrl ? '下载 Windows 运行包' : '前往发布页查找 Windows 运行包';
  }
  for (const id of ['runtimeFindGuide', 'guideRuntimeFindGuide']) {
    if ($(id)) $(id).hidden = Boolean(downloadUrl);
  }
  for (const id of ['runtimeSearchLink', 'guideRuntimeSearchLink']) {
    if ($(id)) $(id).href = DEFAULT_RUNTIME_SEARCH_URL;
  }
  if ($('guideModelRepo')) $('guideModelRepo').href = 'https://huggingface.co/xzhe121/Mortal-S42-onnx';
  if ($('guideMortalRepo')) $('guideMortalRepo').href = 'https://github.com/Equim-chan/Mortal';
}
renderRuntimeDownload();
for (const id of ['copyRuntimePrefix', 'copyGuideRuntimePrefix']) {
  const btn = $(id);
  if (!btn) continue;
  btn.onclick = async () => {
    try {
      if (!root.navigator?.clipboard?.writeText) throw new Error('UNSUPPORTED');
      await root.navigator.clipboard.writeText(RUNTIME_ASSET_PREFIX);
      btn.textContent = '已复制';
      setTimeout(() => { if (btn) btn.textContent = '复制前缀'; }, 1500);
    } catch (_) {
      btn.textContent = '请手动复制';
      setTimeout(() => { if (btn) btn.textContent = '复制前缀'; }, 1800);
    }
  };
}
function inferTone(text) {
  if (!text) return '';
  if (/失败|无效|未授予|未找到|未检测到|不能|须为|请先|请填写|错误|拒绝|超时|未响应|不支持/.test(text)) return 'error';
  if (/尚未保存|草稿|取消|保持关闭|仍关闭|已失效|已断开/.test(text)) return 'warn';
  if (/已保存|已关闭|已停用|已清除|已导出|已连接|已完成|已接管|已启动|已同步|通过|已加载|已识别/.test(text)) return 'ok';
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
let currentProvider = 'chat', currentEnabled = false, hasSavedChatConfig = false, drafts = {}, profiles, engineProfiles;
let diagnosticGeneration = 0, diagnosticRequestId = null;
let pairingController = null;
function cancelPairing() {
  pairingController?.abort();
  pairingController = null;
  if ($('connectRuntime')) $('connectRuntime').disabled = false;
  if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = false;
  if ($('cancelRuntime')) $('cancelRuntime').hidden = true;
}
// This identity stays in page memory only: never persist or display credentials.
let modelDirectoryIdentity = null;
let discoveredModelsCache = [];
let manualModelEntry = false;
function syncModelInputVisibility() {
  const showSelect = currentProvider === 'chat' && discoveredModelsCache.length > 0 && !manualModelEntry;
  if ($('discoveredModelsRow')) $('discoveredModelsRow').hidden = !showSelect;
  if ($('model')) $('model').hidden = showSelect;
}
let currentApiProtocol = 'openai-chat';
const LLM_PROVIDER_PRESETS = [
  { id: 'deepseek', group: '热门服务商', name: 'DeepSeek（推荐）', endpoint: 'https://api.deepseek.com', aliases: ['https://api.deepseek.com/v1'], models: ['deepseek-flash', 'deepseek-v4-pro'] },
  { id: 'qwen-cn', group: '热门服务商', name: '通义千问（国内）', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen3-max'] },
  { id: 'doubao', group: '热门服务商', name: '豆包（火山引擎）', endpoint: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-seed-1.8'] },
  { id: 'moonshot', group: '热门服务商', name: 'Kimi（月之暗面）', endpoint: 'https://api.moonshot.cn/v1', models: ['kimi-k3', 'kimi-k2.5'] },
  { id: 'zhipu', group: '热门服务商', name: '智谱清言（GLM）', endpoint: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-5.3', 'glm-5.3-flash', 'glm-4.7'] },
  { id: 'siliconflow', group: '热门服务商', name: '硅基流动', endpoint: 'https://api.siliconflow.cn/v1', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen3-32B'] },
  { id: 'openai', group: '热门服务商', name: 'OpenAI（ChatGPT）', endpoint: 'https://api.openai.com/v1', models: ['gpt-5.4', 'gpt-5.4-mini', 'o4-mini'] },
  { id: 'gemini', group: '热门服务商', name: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com', aliases: ['https://generativelanguage.googleapis.com/v1beta', 'https://generativelanguage.googleapis.com/v1beta/openai'], apiProtocol: 'gemini', models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash'] },
  { id: 'anthropic', group: '热门服务商', name: 'Claude（Anthropic）', endpoint: 'https://api.anthropic.com', aliases: ['https://api.anthropic.com/v1'], apiProtocol: 'anthropic', models: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'] },
  { id: 'openrouter', group: '热门服务商', name: 'OpenRouter（多模型聚合）', endpoint: 'https://openrouter.ai/api/v1', models: ['deepseek/deepseek-flash', 'openai/gpt-5.4-mini', 'anthropic/claude-sonnet-4.6'] },
  { id: 'qwen-intl', group: '热门服务商', name: '通义千问（国际）', endpoint: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-max', 'qwen3-max'] },
  { id: 'custom', group: '其他与本机服务', name: '自定义中转 / 其他服务', endpoint: '', apiProtocol: 'openai-chat', models: [] },
  { id: 'ollama', group: '其他与本机服务', name: 'Ollama（本机）', endpoint: 'http://127.0.0.1:11434/v1', aliases: ['http://localhost:11434/v1'], models: [] },
  { id: 'lmstudio', group: '其他与本机服务', name: 'LM Studio（本机）', endpoint: 'http://127.0.0.1:1234/v1', aliases: ['http://localhost:1234/v1'], models: [] },
  { id: 'magpie', group: '其他与本机服务', name: 'Magpie（本机）', endpoint: 'http://127.0.0.1:3425/v1', aliases: ['http://localhost:3425/v1'], defaultKey: 'magpie-majsoul-agent', models: [] },
  { id: 'cc-switch', group: '其他与本机服务', name: 'CC Switch（本机）', endpoint: 'http://127.0.0.1:15721/v1', aliases: ['http://localhost:15721/v1'], models: [] }
];
const ALL_PRESET_MODELS = new Set(LLM_PROVIDER_PRESETS.flatMap(item => item.models));
function lookupReferencePricing(modelName, presetId = '') {
  if (typeof MJModelEndpoint?.lookupReferencePricing === 'function') {
    return MJModelEndpoint.lookupReferencePricing(modelName, presetId, $('endpoint')?.value || '');
  }
  return null;
}
function normalizePresetBase(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const p = u.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages|responses|models\/[^/]+:generatecontent)$/i, '');
    return (u.origin + p).toLowerCase();
  } catch (_) {
    return raw.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages|responses)$/i, '').toLowerCase();
  }
}
function matchProviderPreset(address) {
  const norm = normalizePresetBase(address);
  if (!norm) return LLM_PROVIDER_PRESETS.find(p => p.id === 'custom');
  const found = LLM_PROVIDER_PRESETS.find(p =>
    (p.endpoint && normalizePresetBase(p.endpoint) === norm) ||
    (Array.isArray(p.aliases) && p.aliases.some(alias => normalizePresetBase(alias) === norm))
  );
  return found || LLM_PROVIDER_PRESETS.find(p => p.id === 'custom');
}
function syncProtocolRow(isCustom) {
  if ($('protocolRow')) $('protocolRow').hidden = currentProvider !== 'chat' || !isCustom;
  if ($('apiProtocol')) {
    $('apiProtocol').disabled = currentProvider !== 'chat';
    $('apiProtocol').value = currentApiProtocol || 'openai-chat';
  }
}
function updateEndpointHint() {
  if (!$('endpointHint')) return;
  if (currentProvider === 'mjai') {
    $('endpointHint').textContent = '仅支持 localhost / 127.0.0.1 的 HTTP /analyze 接口。';
    return;
  }
  const proto = MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol($('endpoint')?.value || '', currentApiProtocol) : 'openai-chat';
  $('endpointHint').textContent = proto === 'anthropic'
    ? '自动补全 /v1/messages，使用 x-api-key 鉴权（支持 Claude 官方与 Anthropic 格式中转）。'
    : proto === 'gemini'
      ? '使用 Gemini 原生接口（x-goog-api-key 鉴权）；填写 /v1beta/openai 则走 OpenAI 兼容模式。'
      : proto === 'openai-responses'
        ? '已识别为 OpenAI Responses 协议（/responses）。'
        : '自动补全 /chat/completions，也可直接填写 /responses 或完整接口地址。';
}
function renderModelSuggestions(preset) {
  const activePreset = preset || matchProviderPreset($('endpoint')?.value || '');
  const listEl = $('modelSuggestions');
  if (listEl && typeof listEl.replaceChildren === 'function') {
    const seen = new Set();
    const opts = [];
    const addOpt = (id, label = '') => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      const opt = document.createElement('option');
      opt.value = id;
      if (label && label !== id) opt.textContent = label;
      opts.push(opt);
    };
    for (const item of discoveredModelsCache) addOpt(item.id, item.name ? item.name + ' — ' + item.id : '');
    for (const id of activePreset?.models || []) addOpt(id);
    listEl.replaceChildren(...opts);
  }
  const currentModel = $('model')?.value?.trim() || '';
  const selectEl = $('discoveredModels');
  if (selectEl && discoveredModelsCache.length) {
    selectEl.value = discoveredModelsCache.some(item => item.id === currentModel) ? currentModel : '';
  }
  const chipsEl = $('presetModelChips');
  if (!chipsEl || typeof chipsEl.replaceChildren !== 'function') return;
  if (currentProvider !== 'chat' || discoveredModelsCache.length > 0 || !activePreset?.models?.length) {
    chipsEl.replaceChildren();
    chipsEl.hidden = true;
    return;
  }
  const items = [];
  const label = document.createElement('span');
  label.className = 'model-chips-label';
  label.textContent = '常用模型：';
  items.push(label);
  for (const id of activePreset.models) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'model-chip';
    btn.textContent = id;
    btn.setAttribute?.('aria-pressed', currentModel === id ? 'true' : 'false');
    btn.onclick = () => {
      $('model').value = id;
      cancelDiagnostic();
      configStore.invalidate();
      updateThinking();
      maybeAutofillReferencePricing();
      renderModelSuggestions(activePreset);
      syncHeaderState(true);
    };
    items.push(btn);
  }
  chipsEl.replaceChildren(...items);
  chipsEl.hidden = false;
}
function syncProviderPreset() {
  const select = $('providerPreset');
  const matched = matchProviderPreset($('endpoint')?.value || '', currentApiProtocol);
  if (select) {
    if (!select.children?.length && typeof select.replaceChildren === 'function') {
      const groups = new Map();
      for (const p of LLM_PROVIDER_PRESETS) {
        const groupLabel = p.group || '其他';
        if (!groups.has(groupLabel)) {
          const og = document.createElement('optgroup');
          og.label = groupLabel;
          groups.set(groupLabel, og);
        }
        const option = document.createElement('option');
        option.value = p.id;
        option.textContent = p.name;
        groups.get(groupLabel).appendChild(option);
      }
      select.replaceChildren(...groups.values());
    }
    select.value = matched.id;
  }
  syncProtocolRow(matched.id === 'custom');
  updateEndpointHint();
  renderModelSuggestions(matched);
}
function directoryIdentity() {
  let address = $('endpoint').value.trim();
  const proto = MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol(address, currentApiProtocol) : 'openai-chat';
  try { address = MJModelEndpoint.endpoint(address, proto).href; } catch (_) { /* Invalid drafts must also invalidate an old directory. */ }
  return JSON.stringify([currentProvider, profiles?.activeId, proto, address, $('key').value.trim()]);
}
function syncModelDirectory() {
  if (modelDirectoryIdentity !== null && modelDirectoryIdentity === directoryIdentity()) return;
  modelDirectoryIdentity = null;
  discoveredModelsCache = [];
  manualModelEntry = false;
  const select = $('discoveredModels'); select.replaceChildren(); select.disabled = true;
  const option = document.createElement('option'); option.value = ''; option.textContent = '点击「获取列表」拉取可用模型'; select.appendChild(option); select.value = '';
  syncModelInputVisibility();
  renderModelSuggestions();
}
function cancelDiagnostic() {
  cancelPairing();
  diagnosticGeneration++;
  if (diagnosticRequestId) ext?.runtime?.sendMessage?.({ type: 'model:cancel', requestId: diagnosticRequestId }).catch(() => {});
  diagnosticRequestId = null;
  if ($('cancelDiagnostic')) $('cancelDiagnostic').hidden = true;
  applyFeedback($('diagnosticStatus'), '');
}
function renderProfiles() {
  const select = $('profile'); select.replaceChildren();
  for (const item of profiles.profiles) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; select.appendChild(option); }
  select.value = profiles.activeId; $('profileName').value = MJModelProfiles.active(profiles).name;
}
function mergeChatConfig(base, next) {
  const merged = { ...base, ...next };
  for (const optKey of ['apiProtocol', 'maxTokens', 'timeoutSec', 'thinkingEffort', 'budget']) {
    if (!(optKey in next) || next[optKey] === undefined) delete merged[optKey];
  }
  return merged;
}
function captureProfile() {
  if (currentProvider === 'chat') profiles = MJModelProfiles.upsert(profiles, { id: profiles.activeId, name: $('profileName').value, config: mergeChatConfig(MJModelProfiles.active(profiles).config, fields('chat')) });
}

const configStore = MJModelConfigStore.create({ storage: ext.storage.local, clearAgentData: () => ext?.runtime?.sendMessage?.({ type: 'agent:clear-data' }) });
const defaults = MJModelConfigStore.defaults;
const priceFields = { input: 'priceInput', output: 'priceOutput', cacheRead: 'priceCacheRead', cacheWrite: 'priceCacheWrite' };
function updatePricingUnitLabels() {
  const unit = formatCurrencyUnit($('priceCurrency')?.value || 'CNY') || '元';
  const perMillion = `${unit} / 百万 token`;
  if ($('labelPriceInput')) $('labelPriceInput').textContent = `未缓存输入（${perMillion}）`;
  if ($('labelPriceOutput')) $('labelPriceOutput').textContent = `输出含思考（${perMillion}）`;
  if ($('labelPriceCacheRead')) $('labelPriceCacheRead').textContent = `缓存读取（${perMillion}）`;
  if ($('labelPriceCacheWrite')) $('labelPriceCacheWrite').textContent = `缓存写入（${perMillion}）`;
  if ($('labelBudgetDailyCost')) $('labelBudgetDailyCost').textContent = `每日费用上限（${unit}）`;
  if ($('labelBudgetLowBalanceAlert')) $('labelBudgetLowBalanceAlert').textContent = `余额预警阈值（${unit}）`;
}
function applyCurrencyValue(value) {
  const select = $('priceCurrency');
  if (!select) return;
  const code = typeof value === 'string' && value.trim() ? value.trim() : 'CNY';
  if (Array.isArray(select.options) || select.options?.length) {
    const exists = [...select.options].some(opt => opt.value === code);
    if (!exists && typeof select.appendChild === 'function') {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = code;
      select.appendChild(opt);
    }
  }
  select.value = code;
  updatePricingUnitLabels();
}
function pricingFields() {
  const pricing = { currency: $('priceCurrency').value.trim() || null,
    ...Object.fromEntries(Object.entries(priceFields).map(([key, id]) => [key, $(id).value.trim() === '' ? null : Number($(id).value)])) };
  const rawMult = $('priceMultiplier')?.value?.trim() ?? '';
  if (rawMult !== '') {
    const mult = Number(rawMult);
    if (mult !== 1) pricing.multiplier = mult;
  }
  return pricing;
}
function budgetFields() {
  const rawCost = $('budgetDailyCost')?.value?.trim() ?? '';
  const rawTokensW = $('budgetDailyTokensW')?.value?.trim() ?? '';
  const rawLowBalance = $('budgetLowBalanceAlert')?.value?.trim() ?? '';
  const dailyCost = rawCost === '' ? null : (Number(rawCost) === 0 ? null : Number(rawCost));
  const tokensW = rawTokensW === '' ? null : (Number(rawTokensW) === 0 ? null : Number(rawTokensW));
  const dailyTokens = tokensW === null ? null : (Number.isFinite(tokensW) ? Math.round(tokensW * 10000) : tokensW);
  const lowBalanceAlert = rawLowBalance === '' ? null : (Number(rawLowBalance) === 0 ? null : Number(rawLowBalance));
  if (dailyCost === null && dailyTokens === null && lowBalanceAlert === null) return null;
  return { dailyCost, dailyTokens, ...(lowBalanceAlert !== null ? { lowBalanceAlert } : {}) };
}
function fields(provider) {
  const endpointVal = $('endpoint').value.trim();
  const resolvedProto = provider === 'chat' && MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol(endpointVal, currentApiProtocol) : 'openai-chat';
  const budget = provider === 'chat' ? budgetFields() : null;
  const thinkingOn = provider === 'chat' && !$('thinking').disabled && $('thinking').checked;
  const rawTimeout = $('timeoutSec')?.value?.trim() ?? '';
  const effort = $('thinkingEffort')?.value || 'medium';
  return { provider, enabled: currentEnabled, endpoint: endpointVal, model: provider === 'mjai' ? 'mjai' : $('model').value, apiKey: $('key').value.trim(),
    ...(provider === 'mjai' ? { workflow: $('engineExplain').checked ? 'mortal-explain' : 'engine', engineProfile: engineProfiles?.activeId || 'mortal-s42-onnx' } : {}),
    ...(provider === 'chat' ? { ...(resolvedProto !== 'openai-chat' ? { apiProtocol: resolvedProto } : {}), endpointInput: endpointVal, thinking: thinkingOn,
      ...(thinkingOn && ['low', 'high'].includes(effort) ? { thinkingEffort: effort } : {}),
      ...(rawTimeout !== '' ? { timeoutSec: Number(rawTimeout) } : {}),
      contextMode: 'round', toolCalling: true, pricing: pricingFields(), ...(budget ? { budget } : {}) } : {}) };
}
function updateThinking() {
  const endpointVal = $('endpoint').value.trim();
  const proto = MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol(endpointVal, currentApiProtocol) : 'openai-chat';
  const supported = currentProvider === 'chat' && MJModelEndpoint.supportsThinking(endpointVal, $('model').value.trim(), proto);
  $('thinking').disabled = !supported;
  const effortActive = supported && $('thinking').checked;
  if ($('thinkingEffortRow')) $('thinkingEffortRow').hidden = !effortActive;
  if ($('thinkingEffort')) $('thinkingEffort').disabled = !effortActive;
  $('thinkingHint').textContent = supported
    ? '开启后将按该服务商协议启用深度思考，可能增加耗时与费用。'
    : '支持 DeepSeek / Claude / OpenAI 推理 / Gemini / Qwen / 智谱 / Kimi / 豆包；其他网关请在网关侧配置。';
}
const ENGINE_PROFILE_LINKS = {
  'mortal-s42-onnx': { label: 'Hugging Face 模型主页 ↗', href: 'https://huggingface.co/xzhe121/Mortal-S42-onnx' },
  'mortal-s42': { label: 'Hugging Face 模型主页 ↗', href: 'https://huggingface.co/haor/Mortal-S42' },
  'yuchen-582500': { label: 'Hugging Face 模型主页 ↗', href: 'https://huggingface.co/Yuchen1457/mortal-582500' },
  'akagi-v3-native': { label: 'Akagi 开源项目 ↗', href: 'https://github.com/shinkuan/Akagi' },
  'akagi-v3-native-3p': { label: 'Akagi 开源项目 ↗', href: 'https://github.com/shinkuan/Akagi' },
  'hakugin-v8-3p-replay': { label: 'Hakugin 开源项目 ↗', href: 'https://github.com/Nagarashima/sanma-mahjong-ai-hakugin' }
};
const ENGINE_PROFILE_SUMMARIES = {
  'mortal-s42-onnx': '推荐 · 四麻 · Mortal v4（192 通道 / 40 残差块 · 雀魂高段位+天凤适配 · 41.6 MiB），轻量 ONNX Runtime 免装 PyTorch。',
  'mortal-s42': '四麻 · Mortal v4（192 通道 / 40 残差块 · 雀魂高段位+天凤适配 · 41.6 MiB），PyTorch 原版权重，与 Yuchen 共享 Python 环境。',
  'yuchen-582500': '四麻 · Mortal v4（192 通道 / 40 残差块 · 582.5k 步续训 · 124.7 MiB），纯天凤路线社区权重，首次会自动配置 Python 运行环境。',
  'akagi-v3-native': '四麻 · 轻量免 Python · 行为克隆 CNN（64 通道 / 3 残差块 / FC 256 · 2.5 MiB），Rust 原生 CPU 推理，启动和响应最快。',
  'akagi-v3-native-3p': '三麻专用 · 轻量免 Python · 行为克隆 CNN（64 通道 / 3 残差块 / FC 256 · 2.1 MiB），支持拔北，Rust 原生 CPU 推理。',
  'hakugin-v8-3p-replay': '仅限三麻牌谱复盘 · 24.8M 27 牌同変架构（95.2 MiB · CC-BY-NC-SA 4.0），与 PyTorch 共享环境；遵循作者 Fair-Play 声明，扩展与本地进程双层硬禁止实时对局。',
  custom: '自备 mjai 服务：展开下方「手动连接自备服务」填写接口地址与 Token。',
  legacy: '已迁移的本机服务配置：可在下方「手动连接自备服务」核对地址与 Token。'
};
function orderedEngineProfiles(list = []) {
  const order = MJModelConfigStore.engineProfileOrder || ['mortal-s42-onnx', 'mortal-s42', 'yuchen-582500', 'akagi-v3-native', 'akagi-v3-native-3p', 'hakugin-v8-3p-replay', 'custom', 'legacy'];
  const rank = id => { const i = order.indexOf(id); return i === -1 ? order.length : i; };
  return [...list].sort((a, b) => rank(a.id) - rank(b.id));
}
function engineProfileLabel(item) {
  return MJModelConfigStore.engineProfileLabels?.[item.id] || item.name;
}
function syncNavCurrent(activeId) {
  for (const id of ['navChat', 'navEngine', 'headerCheckUpdate', 'navChannels']) {
    const tab = $(id);
    if (!tab) continue;
    if (id === activeId) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}
let refreshUpdateNotesLayout = null;
function showUpdateView() {
  if ($('modelSettings')) $('modelSettings').hidden = true;
  if ($('channelSettings')) $('channelSettings').hidden = true;
  if ($('updateSettings')) $('updateSettings').hidden = false;
  syncNavCurrent('headerCheckUpdate');
  refreshUpdateNotesLayout?.();
}
function show(provider) {
  const c = drafts[provider] || defaults(provider), engine = provider === 'mjai';
  currentProvider = provider;
  if ($('pageTitle')) $('pageTitle').textContent = engine ? '本地麻将模型' : '模型管理';
  if ($('pageDescription')) $('pageDescription').textContent = engine ? '本机运行 Mortal / Akagi 四麻与三麻引擎。' : '连接自有大模型 API。';
  if ($('privacyNoticeText')) {
    $('privacyNoticeText').textContent = engine
      ? '开源免费 · 本地引擎仅在本机运行，不上传第三方且不产生 API 费用。按所选模型支持四麻或三麻对局。'
      : '开启后公开牌局与自家手牌会发送至所选服务，可能产生费用。';
  }
  if (!$('modelSettings')?.hidden) {
    syncNavCurrent(engine ? 'navEngine' : 'navChat');
  }
  $('engineExplain').disabled = !engine; $('engineExplain').checked = c.workflow === 'mortal-explain';
  $('profilesPanel').hidden = engine;
  $('engineSetup').hidden = !engine;
  if ($('mortalGuideSection')) $('mortalGuideSection').hidden = engine;
  if ($('usageSection')) $('usageSection').hidden = engine;
  const engineSelect = $('engineProfile'); engineSelect.replaceChildren();
  for (const item of orderedEngineProfiles(engineProfiles?.profiles || [])) { const option = document.createElement('option'); option.value = item.id; option.textContent = engineProfileLabel(item); engineSelect.appendChild(option); }
  const activeEngineId = engineProfiles?.activeId || 'mortal-s42-onnx';
  engineSelect.value = activeEngineId;
  const isCustomEngine = engine && (activeEngineId === 'custom' || activeEngineId === 'legacy');
  const needManualSave = !engine || isCustomEngine;
  if ($('saveSettings')) $('saveSettings').hidden = !needManualSave;
  if ($('saveShortcutHint')) $('saveShortcutHint').hidden = !needManualSave;
  if ($('manualConnection')) {
    $('manualConnection').hidden = engine && !isCustomEngine;
    $('manualConnection').open = !engine || isCustomEngine;
    if ($('manualConnectionSummary')) $('manualConnectionSummary').hidden = !isCustomEngine;
  }
  if ($('engineProfileSummary')) $('engineProfileSummary').textContent = ENGINE_PROFILE_SUMMARIES[activeEngineId] || '';
  const profileLinkEl = $('engineProfileLink');
  if (profileLinkEl) {
    const linkInfo = ENGINE_PROFILE_LINKS[activeEngineId];
    profileLinkEl.hidden = !linkInfo;
    if (linkInfo) {
      profileLinkEl.href = linkInfo.href;
      profileLinkEl.textContent = linkInfo.label;
    } else {
      profileLinkEl.removeAttribute?.('href');
      profileLinkEl.textContent = '';
    }
  }
  if ($('connectRuntime')) $('connectRuntime').hidden = isCustomEngine;
  if ($('cancelRuntime')) $('cancelRuntime').hidden = !pairingController;
  $('engineGuide').href = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/blob/main/docs/guides/MJAI.md';
  $('modelManager').href = 'http://127.0.0.1:17343/';
  if ($('guideModelManager')) $('guideModelManager').href = 'http://127.0.0.1:17343/';
  $('provider').value = provider; currentEnabled = !!c.enabled;
  const isFreshChat = !engine && !c.endpoint && !c.endpointInput && !c.model && !c.apiKey && !c.apiProtocol;
  const defaultPreset = isFreshChat ? LLM_PROVIDER_PRESETS[0] : null;
  currentApiProtocol = !engine && MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol(c) : 'openai-chat';
  if ($('providerPresetGroup')) $('providerPresetGroup').hidden = engine;
  if ($('loadModels')) $('loadModels').hidden = engine;
  $('endpoint').value = engine ? (c.endpoint || '') : (c.endpointInput || c.endpoint || defaultPreset?.endpoint || ''); $('endpoint').placeholder = engine ? 'http://127.0.0.1:17341/analyze' : 'https://api.deepseek.com';
  updateEndpointHint();
  $('model').value = engine ? 'mjai' : (c.model || defaultPreset?.models?.[0] || ''); $('model').readOnly = engine;
  $('chatOptions').hidden = engine;
  for (const id of ['timeoutSec', 'priceCurrency', 'priceMultiplier', 'fillRefPricing', 'budgetDailyCost', 'budgetDailyTokensW', 'budgetLowBalanceAlert', ...Object.values(priceFields)]) {
    if ($(id)) $(id).disabled = engine;
  }
  $('thinking').checked = c.thinking === true;
  if ($('thinkingEffort')) $('thinkingEffort').value = ['low', 'medium', 'high'].includes(c.thinkingEffort) ? c.thinkingEffort : 'medium';
  if ($('timeoutSec')) $('timeoutSec').value = Number.isInteger(c.timeoutSec) && c.timeoutSec >= 10 && c.timeoutSec <= 180 ? String(c.timeoutSec) : '';
  applyCurrencyValue(c.pricing?.currency);
  if ($('priceMultiplier')) $('priceMultiplier').value = typeof c.pricing?.multiplier === 'number' && c.pricing.multiplier !== 1 ? String(c.pricing.multiplier) : '';
  for (const [key, id] of Object.entries(priceFields)) $(id).value = typeof c.pricing?.[key] === 'number' ? String(c.pricing[key]) : '';
  if ($('budgetDailyCost')) $('budgetDailyCost').value = typeof c.budget?.dailyCost === 'number' ? String(c.budget.dailyCost) : '';
  if ($('budgetDailyTokensW')) $('budgetDailyTokensW').value = typeof c.budget?.dailyTokens === 'number' ? String(Math.round((c.budget.dailyTokens / 10000) * 1000) / 1000) : '';
  if ($('budgetLowBalanceAlert')) $('budgetLowBalanceAlert').value = typeof c.budget?.lowBalanceAlert === 'number' ? String(c.budget.lowBalanceAlert) : '';
  if ($('refPricingHint')) $('refPricingHint').textContent = '按每百万 token 填写，未知项留空。';
  updateThinking();
  $('key').value = c.apiKey || ''; $('key').required = false;
  resetKeyMask();
  $('key').placeholder = engine ? '填写本地服务的 Token' : '填写密钥；无密钥的本地服务可留空';
  $('keyLabel').textContent = engine ? '分析 Bearer Token（不是管理 Token）' : 'API Key';
  $('providerHint').textContent = engine ? '扩展与运行包不捆绑权重，按需安装模型并手动启动；自备 mjai 服务也可手动填写。仅支持可验证的四麻局面与动作。关闭分析停止请求。' : '';
  syncModelDirectory();
  syncProviderPreset();
  syncHeaderState();
}
async function load(generation = configStore.generation) {
  const [state, pendingStored] = await Promise.all([
    configStore.load(),
    ext?.storage?.local?.get?.('pendingOptionsAction').catch(() => ({}))
  ]);
  if (generation !== configStore.generation) return;
  let initialProvider = state.provider;
  const action = pendingStored?.pendingOptionsAction;
  if (action?.type === 'open-provider' && ['chat', 'mjai'].includes(action.provider) && Number.isFinite(action.at) && Date.now() - action.at < 15000) {
    initialProvider = action.provider;
    try { await ext?.storage?.local?.remove?.('pendingOptionsAction'); } catch (_) {}
  }
  ({ profiles, drafts, engineProfiles } = state);
  hasSavedChatConfig = Boolean(drafts?.chat?.endpoint && drafts?.chat?.model?.trim());
  renderProfiles(); show(initialProvider); syncHeaderState(false);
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
  if ($(id)) $(id).onclick = () => {
    if ($('modelSettings')) $('modelSettings').hidden = false;
    if ($('updateSettings')) $('updateSettings').hidden = true;
    if ($('channelSettings')) $('channelSettings').hidden = true;
    if (currentProvider !== provider) { $('provider').value = provider; $('provider').onchange(); }
    else syncNavCurrent(id);
  };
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
  const isCustomNext = next === 'custom' || next === 'legacy';
  show('mjai');
  syncHeaderState(isCustomNext);
  status(isCustomNext ? '已切换草稿，分析关闭；填写地址与 Token 后点「保存设置」启用。' : '已切换本地模型选项；点击「切换并连接」即可自动启用。');
};
if ($('engineExplain')) $('engineExplain').onchange = async () => {
  if (currentProvider !== 'mjai') return;
  const checkbox = $('engineExplain');
  const wantExplain = checkbox.checked === true;
  const nextWorkflow = wantExplain ? 'mortal-explain' : 'engine';
  cancelDiagnostic();
  const generation = configStore.invalidate();
  try {
    if (wantExplain) {
      const llm = drafts.chat;
      if (!hasSavedChatConfig || !llm?.endpoint || !llm?.model?.trim()) {
        checkbox.checked = false;
        status('请先在左侧「模型管理」配置并保存大模型 API，再开启大模型讲解。');
        return;
      }
      MJModelEndpoint.outputOptions(llm);
      if (typeof ext?.permissions?.request === 'function') {
        const origin = MJModelEndpoint.permissionOrigin(MJModelEndpoint.endpoint(llm.endpoint, llm.apiProtocol).href, llm.apiProtocol);
        const allowed = await ext.permissions.request({ origins: [origin] });
        if (generation !== configStore.generation) return;
        if (!allowed) {
          checkbox.checked = false;
          status('未授予大模型接口访问权限，已保持关闭。');
          return;
        }
      }
    }
    const baseMjai = fields('mjai');
    const updatedMjai = { ...baseMjai, workflow: nextWorkflow, enabled: currentEnabled };
    drafts = { ...drafts, mjai: updatedMjai };
    const activeId = engineProfiles?.activeId || updatedMjai.engineProfile || 'mortal-s42-onnx';
    engineProfiles = {
      ...engineProfiles,
      activeId,
      profiles: (engineProfiles?.profiles || []).map(p => (p.id === activeId ? { ...p, config: { ...p.config, ...updatedMjai, engineProfile: p.id } } : p))
    };
    if (updatedMjai.apiKey) {
      const providers = await configStore.save({ config: updatedMjai, profiles, drafts, engineProfiles }, generation);
      if (generation !== configStore.generation) return;
      if (providers) drafts = providers;
      syncHeaderState(false);
      status(wantExplain ? '已自动保存：开启大模型讲解引擎建议。' : '已自动保存：仅使用本地引擎。');
    } else {
      await configStore.enqueue(async () => {
        if (generation !== configStore.generation) return;
        const stored = await ext.storage.local.get(['analysisProviders']);
        if (generation !== configStore.generation) return;
        const providers = { ...(stored?.analysisProviders || {}), mjai: { ...(stored?.analysisProviders?.mjai || {}), ...updatedMjai } };
        await ext.storage.local.set({ analysisProviders: providers, mjaiEngineProfilesV1: structuredClone(engineProfiles) });
      });
      if (generation !== configStore.generation) return;
      syncHeaderState(false);
      status(wantExplain ? '已自动保存：连接本地模型后将使用大模型讲解。' : '已自动保存：已关闭大模型讲解。');
    }
  } catch (error) {
    if (generation === configStore.generation) {
      checkbox.checked = !wantExplain;
      status(error?.message || '保存失败，请重试。');
    }
  }
};
if ($('providerPreset')) $('providerPreset').onchange = () => {
  const preset = LLM_PROVIDER_PRESETS.find(p => p.id === $('providerPreset').value);
  if (!preset || currentProvider !== 'chat') return;
  if (preset.id !== 'custom') {
    currentApiProtocol = preset.apiProtocol || 'openai-chat';
  }
  if (preset.endpoint) $('endpoint').value = preset.endpoint;
  if (preset.defaultKey && !$('key').value.trim()) $('key').value = preset.defaultKey;
  const currentModel = $('model').value.trim();
  if (preset.models.length && (!currentModel || ALL_PRESET_MODELS.has(currentModel))) {
    $('model').value = preset.models[0];
  }
  cancelDiagnostic();
  configStore.invalidate();
  syncProtocolRow(preset.id === 'custom');
  syncModelDirectory();
  updateEndpointHint();
  updateThinking();
  maybeAutofillReferencePricing();
  renderModelSuggestions(preset);
  syncHeaderState(true);
};
if ($('apiProtocol')) $('apiProtocol').onchange = () => {
  if (currentProvider !== 'chat') return;
  currentApiProtocol = $('apiProtocol').value || 'openai-chat';
  cancelDiagnostic();
  configStore.invalidate();
  syncModelDirectory();
  updateEndpointHint();
  updateThinking();
  syncHeaderState(true);
};
for (const id of ['endpoint', 'model', 'key', 'timeoutSec', 'thinking']) {
  if ($(id)) $(id).oninput = () => {
    if (id === 'endpoint' && currentProvider === 'chat') {
      const detected = MJModelEndpoint.apiProtocol ? MJModelEndpoint.apiProtocol($('endpoint').value) : 'openai-chat';
      if (detected !== 'openai-chat') currentApiProtocol = detected;
      else {
        const matched = matchProviderPreset($('endpoint').value);
        if (matched.endpoint) currentApiProtocol = matched.apiProtocol || 'openai-chat';
      }
    }
    cancelDiagnostic(); configStore.invalidate(); syncModelDirectory(); updateThinking();
    if (id === 'endpoint' || id === 'model') syncProviderPreset();
  };
}
$('thinking').onchange = () => {
  updateThinking();
};
$('config').onsubmit = async event => {
  event.preventDefault();
  cancelDiagnostic();
  const generation = configStore.invalidate();
  if ($('localManagerStatus') && $('localManagerStatus').dataset?.tone === 'error') {
    applyFeedback($('localManagerStatus'), '');
    if ($('retryLocalManager')) $('retryLocalManager').hidden = true;
  }
  try {
    const c = fields(currentProvider), adapter = c.provider === 'mjai' ? MJEngineEndpoint : MJModelEndpoint;
    const url = c.provider === 'mjai' ? adapter.endpoint(c.endpoint) : adapter.endpoint(c.endpoint, c.apiProtocol);
    if (c.provider === 'chat') {
      MJModelEndpoint.outputOptions(c);
      if (c.timeoutSec !== undefined && (!Number.isInteger(c.timeoutSec) || c.timeoutSec < 10 || c.timeoutSec > 180)) throw new Error('请求超时须为 10–180 的整数秒；留空表示自动。');
      if (Object.keys(priceFields).some(key => c.pricing[key] !== null && (!Number.isFinite(c.pricing[key]) || c.pricing[key] < 0))) throw new Error('每百万 token 的价格须为非负数字；未知价格请留空。');
      if (c.pricing.currency !== null && c.pricing.currency.length > 16) throw new Error('币种名称不能超过 16 个字符。');
      if (c.pricing.multiplier !== undefined && (!Number.isFinite(c.pricing.multiplier) || c.pricing.multiplier < 0 || c.pricing.multiplier > 1000)) throw new Error('价格倍率须为 0 至 1000 之间的数字；默认 1 可留空。');
      if (c.budget) {
        if (c.budget.dailyCost !== null && (!Number.isFinite(c.budget.dailyCost) || c.budget.dailyCost <= 0)) throw new Error('每日费用上限须为大于 0 的数字；不限制请留空。');
        if (c.budget.dailyCost !== null && (!c.pricing.currency || c.pricing.input === null || c.pricing.output === null)) throw new Error('设置每日费用上限时请先填写币种、输入与输出价格（可点「填入参考价」）。');
        if (c.budget.dailyTokens !== null && (!Number.isFinite(c.budget.dailyTokens) || c.budget.dailyTokens <= 0)) throw new Error('每日 Token 上限须为大于 0 的数字；不限制请留空。');
        if (c.budget.lowBalanceAlert !== undefined && c.budget.lowBalanceAlert !== null && (!Number.isFinite(c.budget.lowBalanceAlert) || c.budget.lowBalanceAlert <= 0)) throw new Error('余额预警阈值须为大于 0 的数字；不预警请留空。');
      }
    }
    if (!c.model.trim()) throw new Error('请填写模型名称。');
    if (c.provider === 'mjai' && !c.apiKey) {
      const isCustomEngine = c.engineProfile === 'custom' || c.engineProfile === 'legacy';
      if (isCustomEngine) {
        if ($('manualConnection')) {
          $('manualConnection').hidden = false;
          $('manualConnection').open = true;
        }
        $('key')?.focus?.();
        throw new Error('请填写自备服务的 Bearer Token。');
      }
      throw new Error('请先点击「连接并管理模型」完成连接并启用模型（或展开「切换本地模型」获取本地 Bearer Token）。');
    }
    if (c.provider === 'chat') MJModelProfiles.validateName($('profileName').value);
    // Request inside the submit gesture, before any asynchronous storage work.
    const origins = [c.provider === 'mjai' ? adapter.permissionOrigin(url.href) : adapter.permissionOrigin(url.href, c.apiProtocol)];
    if (c.workflow === 'mortal-explain') {
      const llm = drafts.chat;
      if (!llm?.endpoint || !llm?.model?.trim()) throw new Error('请先保存独立的 LLM 解释服务配置。');
      MJModelEndpoint.outputOptions(llm);
      origins.push(MJModelEndpoint.permissionOrigin(MJModelEndpoint.endpoint(llm.endpoint, llm.apiProtocol).href, llm.apiProtocol));
    }
    const allowed = await ext.permissions.request({ origins });
    if (generation !== configStore.generation) return;
    if (!allowed) throw new Error('未授予接口访问权限，设置尚未保存。');
    const rawEndpoint = c.endpoint;
    c.endpoint = url.href;
    c.enabled = true;
    if (c.provider === 'chat') {
      c.endpointInput = rawEndpoint;
      profiles = MJModelProfiles.upsert(profiles, { id: profiles.activeId, name: $('profileName').value, config: mergeChatConfig(MJModelProfiles.active(profiles).config, c) });
    }
    const providers = await configStore.save({ config: c, profiles, drafts, engineProfiles }, generation);
    if (providers && generation === configStore.generation) drafts = providers;
    if (generation === configStore.generation) {
      currentEnabled = true;
      if (c.provider === 'chat') hasSavedChatConfig = true;
      if (currentProvider === c.provider) $('endpoint').value = c.provider === 'chat' ? (c.endpointInput || c.endpoint) : c.endpoint;
      if (c.provider === 'chat') renderProfiles();
      syncHeaderState(false);
      status(c.provider === 'mjai'
        ? '已保存并启用。回到牌局面板勾选「本地模型(mortal)」即可使用。'
        : '已保存并启用。回到牌局面板勾选「调用模型」即可使用。');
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
function maybeAutofillReferencePricing() {
  if (currentProvider !== 'chat') return false;
  const anyFilled = Object.values(priceFields).some(id => ($(id)?.value?.trim() || '') !== '');
  if (anyFilled) return false;
  const matched = lookupReferencePricing($('model')?.value, $('providerPreset')?.value);
  if (!matched) return false;
  const p = matched.pricing;
  applyCurrencyValue(p.currency || 'CNY');
  for (const [key, id] of Object.entries(priceFields)) {
    if ($(id)) $(id).value = typeof p[key] === 'number' ? String(p[key]) : '';
  }
  if ($('refPricingHint')) $('refPricingHint').textContent = `已自动预填 ${matched.label} 参考价（可自行修改）。`;
  if (lastUsageSummary) renderUsageDashboard(lastUsageSummary);
  return true;
}
if ($('fillRefPricing')) $('fillRefPricing').onclick = () => {
  if (currentProvider !== 'chat') return;
  const matched = lookupReferencePricing($('model')?.value, $('providerPreset')?.value);
  if (!matched) {
    if ($('refPricingHint')) $('refPricingHint').textContent = '暂未内置该模型参考价，请按服务商计费页每百万 token 价格手动填写。';
    return;
  }
  const p = matched.pricing;
  applyCurrencyValue(p.currency || 'CNY');
  for (const [key, id] of Object.entries(priceFields)) $(id).value = typeof p[key] === 'number' ? String(p[key]) : '';
  if ($('refPricingHint')) $('refPricingHint').textContent = `已填入 ${matched.label} 参考价（请以服务商计费页为准，可自行修改）。`;
  if (lastUsageSummary) renderUsageDashboard(lastUsageSummary);
  cancelDiagnostic(); configStore.invalidate(); syncHeaderState(true);
};
if ($('priceCurrency')) {
  $('priceCurrency').onchange = () => {
    updatePricingUnitLabels();
    if (lastUsageSummary) renderUsageDashboard(lastUsageSummary);
    cancelDiagnostic();
    configStore.invalidate();
    syncHeaderState(true);
  };
}
function formatUsageTokens(count) {
  const n = typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : 0;
  if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
  if (n >= 10000) return (n / 10000).toFixed(1) + '万';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(Math.round(n));
}
function formatCurrencyUnit(cur) {
  const raw = String(cur || '').trim();
  return raw.toUpperCase() === 'CNY' ? '元' : raw;
}
function estimateBucketFallbackCost(bucket) {
  const inputTok = Number.isFinite(bucket?.inputTokens) ? bucket.inputTokens : 0;
  const outputTok = Number.isFinite(bucket?.outputTokens) ? bucket.outputTokens : 0;
  if (inputTok + outputTok <= 0) return null;
  const p = pricingFields();
  if (!p?.currency || !Number.isFinite(p.input) || !Number.isFinite(p.output) || p.input < 0 || p.output < 0) return null;
  const mult = Number.isFinite(p.multiplier) && p.multiplier >= 0 ? p.multiplier : 1;
  const cacheReadTok = Math.min(inputTok, Number.isFinite(bucket?.cacheReadTokens) ? bucket.cacheReadTokens : 0);
  const uncachedIn = Math.max(0, inputTok - cacheReadTok);
  const cacheRate = Number.isFinite(p.cacheRead) && p.cacheRead >= 0 ? p.cacheRead : p.input;
  const amount = ((uncachedIn * p.input + cacheReadTok * cacheRate + outputTok * p.output) / 1e6) * mult;
  if (!Number.isFinite(amount)) return null;
  return { currency: p.currency, amount };
}
function formatUsageCost(bucket) {
  const exact = bucket?.costByCurrency || {};
  const approx = bucket?.approxByCurrency || {};
  const currencies = [...new Set([...Object.keys(exact), ...Object.keys(approx)])].sort();
  if (!currencies.length) {
    const est = estimateBucketFallbackCost(bucket);
    if (!est) return '未计费 / 未配价';
    const formatted = est.amount >= 1 ? est.amount.toFixed(2) : est.amount.toFixed(4);
    const unit = formatCurrencyUnit(est.currency);
    return unit === '元' ? `≈ ${formatted} 元` : `≈ ${unit} ${formatted}`;
  }
  return currencies.map(cur => {
    const exactVal = Number.isFinite(exact[cur]) ? exact[cur] : 0;
    const approxVal = Number.isFinite(approx[cur]) ? approx[cur] : 0;
    const total = exactVal + approxVal;
    const formatted = total >= 1 ? total.toFixed(2) : total.toFixed(4);
    const unit = formatCurrencyUnit(cur);
    const amountText = unit === '元' ? `${formatted} 元` : `${unit} ${formatted}`;
    return approxVal > 0 ? `≤ ${amountText}` : amountText;
  }).join(' · ');
}
let usageChartRange = '7d', lastUsageSummary = null;
function emptyUsageBucket() {
  return { requests: 0, calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheHitRate: null, costByCurrency: {}, approxByCurrency: {} };
}
function renderUsageDashboard(summary) {
  const container = $('usageDashboard');
  if (!container || typeof container.replaceChildren !== 'function') return;
  const today = summary?.today || emptyUsageBucket();
  const total = summary?.total || emptyUsageBucket();
  const days = Number.isFinite(summary?.days) ? summary.days : 0;
  const buildCard = (title, sub, bucket) => {
    const card = document.createElement('div');
    card.className = 'usage-stat-card';
    const head = document.createElement('div');
    head.className = 'usage-stat-head';
    const titleEl = document.createElement('span');
    titleEl.className = 'usage-stat-title';
    titleEl.textContent = title;
    const subEl = document.createElement('span');
    subEl.className = 'usage-stat-sub';
    subEl.textContent = sub;
    head.appendChild(titleEl);
    head.appendChild(subEl);
    card.appendChild(head);
    const totalTok = (bucket.inputTokens || 0) + (bucket.outputTokens || 0);
    const rows = [
      ['请求', `${bucket.requests || 0} 次`],
      ['Token', formatUsageTokens(totalTok)],
      ['缓存命中', bucket.cacheHitRate !== null && bucket.cacheHitRate !== undefined ? `${bucket.cacheHitRate}%` : '—'],
      ['估算费用', formatUsageCost(bucket)]
    ];
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'usage-stat-row';
      const l = document.createElement('span');
      l.className = 'usage-stat-label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'usage-stat-value';
      v.textContent = value;
      row.appendChild(l);
      row.appendChild(v);
      card.appendChild(row);
    }
    return card;
  };
  lastUsageSummary = summary;
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const setStyle = (node, prop, val) => { if (node?.style) node.style[prop] = val; };
  const sumBuckets = list => {
    const out = { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheHitRate: null, costByCurrency: {}, approxByCurrency: {} };
    for (const item of list || []) {
      out.requests += item.requests || 0;
      out.inputTokens += item.inputTokens || 0;
      out.outputTokens += item.outputTokens || 0;
      out.cacheReadTokens += item.cacheReadTokens || 0;
      for (const [c, v] of Object.entries(item.costByCurrency || {})) out.costByCurrency[c] = (out.costByCurrency[c] || 0) + v;
      for (const [c, v] of Object.entries(item.approxByCurrency || {})) out.approxByCurrency[c] = (out.approxByCurrency[c] || 0) + v;
    }
    if (out.inputTokens > 0) out.cacheHitRate = Math.min(100, Math.round((out.cacheReadTokens / out.inputTokens) * 1000) / 10);
    return out;
  };
  const views = [
    ['runs', '按次'],
    ['match', '整场'],
    ['24h', '24小时'],
    ['7d', '7天'],
    ['30d', '30天']
  ];
  const switcher = el('div', 'usage-range-bar');
  for (const [id, label] of views) {
    const btn = el('button', `usage-range-btn${usageChartRange === id ? ' is-active' : ''}`, label);
    btn.type = 'button';
    btn.setAttribute?.('aria-pressed', usageChartRange === id ? 'true' : 'false');
    btn.onclick = () => {
      if (usageChartRange === id) return;
      usageChartRange = id;
      renderUsageDashboard(lastUsageSummary);
    };
    switcher.appendChild(btn);
  }
  // Prepare series for selected dimension first so right summary card stays in sync
  let series = [], chartTitle = '近 7 天用量（按天）', dense = false;
  let rightTitle = '近 7 天', rightSub = '7 天汇总', rightBucket = total;
  if (usageChartRange === '24h') {
    series = (Array.isArray(summary?.recent24Hours) ? summary.recent24Hours : []).map((h, i, arr) => ({
      tick: i % 6 === 0 || i === arr.length - 1 ? h.hour.slice(0, 2) + '时' : '',
      tooltip: `${h.label}\n请求：${h.requests || 0} 次\nToken：${formatUsageTokens((h.inputTokens || 0) + (h.outputTokens || 0))}\n估算费用：${formatUsageCost(h)}`,
      highlight: i === arr.length - 1,
      ...h
    }));
    chartTitle = '近 24 小时用量（按小时）';
    dense = true;
    rightTitle = '近 24 小时';
    rightSub = '按小时';
    rightBucket = series.length ? sumBuckets(series) : today;
  } else if (usageChartRange === '30d') {
    series = (Array.isArray(summary?.recent30Days) ? summary.recent30Days : []).map((d, i, arr) => ({
      tick: i === 0 || i === 14 || i === arr.length - 1 ? String(d.date || '').slice(5) : '',
      tooltip: `${d.date}\n请求：${d.requests || 0} 次\nToken：${formatUsageTokens((d.inputTokens || 0) + (d.outputTokens || 0))}\n估算费用：${formatUsageCost(d)}`,
      highlight: d.date === summary?.todayKey,
      ...d
    }));
    chartTitle = '近 30 天用量（按天）';
    dense = true;
    const activeDays = series.filter(d => (d.requests || 0) > 0 || (d.inputTokens || 0) + (d.outputTokens || 0) > 0).length;
    rightTitle = '近 30 天';
    rightSub = activeDays > 0 ? `活跃 ${activeDays} 天` : '30 天汇总';
    rightBucket = series.length ? sumBuckets(series) : total;
  } else if (usageChartRange === 'match') {
    series = (Array.isArray(summary?.recentMatches) ? summary.recentMatches : []).map((m, i, arr) => ({
      tick: arr.length <= 6 || i === 0 || i === arr.length - 1 ? `${m.matchType === '南风场' ? '南' : '东'} ${m.time}` : '',
      tooltip: `${m.matchType}（${m.date} ${m.time}）\n请求：${m.requests || 0} 次\nToken：${formatUsageTokens((m.inputTokens || 0) + (m.outputTokens || 0))}\n缓存命中：${m.cacheHitRate !== null && m.cacheHitRate !== undefined ? m.cacheHitRate + '%' : '—'}\n估算费用：${formatUsageCost(m)}`,
      highlight: i === arr.length - 1,
      ...m
    }));
    chartTitle = '整场消耗（东风场 / 南风场）';
    rightBucket = sumBuckets(series);
    const avgTok = series.length > 0 ? Math.round(((rightBucket.inputTokens || 0) + (rightBucket.outputTokens || 0)) / series.length) : 0;
    rightTitle = series.length > 0 ? `近 ${series.length} 场` : '整场汇总';
    rightSub = series.length > 0 ? `均 ${formatUsageTokens(avgTok)}/场` : '暂无新对局';
  } else if (usageChartRange === 'runs') {
    series = (Array.isArray(summary?.recentRuns) ? summary.recentRuns : []).map((r, i, arr) => ({
      tick: i === 0 || i === arr.length - 1 || arr.length <= 6 ? r.time : '',
      tooltip: `${r.time}（${r.mode}）\nToken：${formatUsageTokens((r.inputTokens || 0) + (r.outputTokens || 0))}\n缓存命中：${r.cacheHitRate !== null && r.cacheHitRate !== undefined ? r.cacheHitRate + '%' : '—'}\n估算费用：${formatUsageCost(r)}`,
      highlight: i === arr.length - 1,
      ...r
    }));
    chartTitle = '最近决策消耗（按次）';
    rightBucket = sumBuckets(series);
    const avgTok = series.length > 0 ? Math.round(((rightBucket.inputTokens || 0) + (rightBucket.outputTokens || 0)) / series.length) : 0;
    rightTitle = '最近决策';
    rightSub = series.length > 0 ? `均 ${formatUsageTokens(avgTok)}/次` : '暂无记录';
  } else {
    series = (Array.isArray(summary?.recentDays) ? summary.recentDays : []).map(d => ({
      tick: String(d.date || '').slice(5),
      tooltip: `${d.date}\n请求：${d.requests || 0} 次\nToken：${formatUsageTokens((d.inputTokens || 0) + (d.outputTokens || 0))}\n估算费用：${formatUsageCost(d)}`,
      highlight: d.date === summary?.todayKey,
      ...d
    }));
    const activeDays = series.filter(d => (d.requests || 0) > 0 || (d.inputTokens || 0) + (d.outputTokens || 0) > 0).length;
    rightTitle = '近 7 天';
    rightSub = activeDays > 0 ? `活跃 ${activeDays} 天` : (days > 0 ? `${days} 天` : '7 天汇总');
    rightBucket = series.length ? sumBuckets(series) : total;
  }
  const cards = [
    switcher,
    buildCard('今日', summary?.todayKey || '', today),
    buildCard(rightTitle, rightSub, rightBucket)
  ];
  // 1. Optional today budget progress bar
  const b = budgetFields();
  const todayTokens = (today.inputTokens || 0) + (today.outputTokens || 0);
  const priceCur = $('priceCurrency')?.value?.trim() || '';
  const recordedTodayCost = priceCur ? ((today.costByCurrency?.[priceCur] || 0) + (today.approxByCurrency?.[priceCur] || 0)) : 0;
  const fallbackToday = recordedTodayCost === 0 ? estimateBucketFallbackCost(today) : null;
  const todayCost = recordedTodayCost > 0 ? recordedTodayCost : (fallbackToday && fallbackToday.currency === priceCur ? fallbackToday.amount : 0);
  const budgetItems = [];
  if (b?.dailyCost > 0 && priceCur) {
    const pct = Math.min(100, Math.round((todayCost / b.dailyCost) * 100));
    const unit = formatCurrencyUnit(priceCur);
    const label = unit === '元'
      ? `今日费用 (${todayCost.toFixed(4)} 元 / ${b.dailyCost} 元)`
      : `今日费用 (${unit} ${todayCost.toFixed(4)} / ${b.dailyCost})`;
    budgetItems.push({ label, pct });
  }
  if (b?.dailyTokens > 0) {
    const pct = Math.min(100, Math.round((todayTokens / b.dailyTokens) * 100));
    budgetItems.push({ label: `今日 Token (${formatUsageTokens(todayTokens)} / ${formatUsageTokens(b.dailyTokens)})`, pct });
  }
  if (budgetItems.length) {
    const budgetCard = el('div', 'usage-viz-card');
    budgetCard.appendChild(el('div', 'usage-viz-title', '今日预算进度'));
    for (const item of budgetItems) {
      const row = el('div', 'usage-progress-item');
      const head = el('div', 'usage-progress-head');
      head.appendChild(el('span', 'usage-stat-label', item.label));
      head.appendChild(el('span', `usage-stat-value${item.pct >= 80 ? ' is-warn' : ''}`, `${item.pct}%`));
      const track = el('div', 'usage-progress-track');
      const fill = el('div', `usage-progress-fill${item.pct >= 80 ? ' is-warn' : ''}`);
      setStyle(fill, 'width', `${item.pct}%`);
      track.appendChild(fill);
      row.appendChild(head);
      row.appendChild(track);
      budgetCard.appendChild(row);
    }
    cards.push(budgetCard);
  }
  // 2. Token composition stacked bar for current range (fallback to total/today)
  const rangeSum = series.length ? sumBuckets(series) : null;
  const compBucket = rangeSum && (rangeSum.inputTokens + rangeSum.outputTokens) > 0
    ? rangeSum
    : (((total.inputTokens || 0) + (total.outputTokens || 0)) > 0 ? total : today);
  const compTotal = (compBucket.inputTokens || 0) + (compBucket.outputTokens || 0);
  if (compTotal > 0) {
    const cacheRead = Math.min(compBucket.inputTokens || 0, compBucket.cacheReadTokens || 0);
    const uncachedIn = Math.max(0, (compBucket.inputTokens || 0) - cacheRead);
    const outTok = compBucket.outputTokens || 0;
    const pctOf = v => Math.round((v / compTotal) * 1000) / 10;
    const compCard = el('div', 'usage-viz-card');
    const head = el('div', 'usage-viz-head');
    head.appendChild(el('span', 'usage-viz-title', 'Token 构成'));
    head.appendChild(el('span', 'usage-stat-sub', formatUsageTokens(compTotal)));
    compCard.appendChild(head);
    const bar = el('div', 'usage-stack-bar');
    const segs = [
      ['is-input', uncachedIn, '未缓存输入'],
      ['is-cache', cacheRead, '缓存读取'],
      ['is-output', outTok, '输出']
    ];
    for (const [cls, val, name] of segs) {
      if (val <= 0) continue;
      const seg = el('div', `usage-stack-seg ${cls}`);
      setStyle(seg, 'width', `${pctOf(val)}%`);
      seg.title = `${name}：${formatUsageTokens(val)}（${pctOf(val)}%）`;
      bar.appendChild(seg);
    }
    compCard.appendChild(bar);
    const legend = el('div', 'usage-stack-legend');
    for (const [cls, val, name] of segs) {
      const item = el('span', 'usage-legend-item');
      item.appendChild(el('span', `usage-legend-dot ${cls}`));
      item.appendChild(el('span', '', `${name} ${pctOf(val)}%`));
      legend.appendChild(item);
    }
    compCard.appendChild(legend);
    cards.push(compCard);
  }
  // 3. Trend bar chart for active dimension
  if (series.length) {
    const totals = series.map(d => (d.inputTokens || 0) + (d.outputTokens || 0));
    const peak = Math.max(...totals, 0);
    const chartCard = el('div', 'usage-viz-card');
    const head = el('div', 'usage-viz-head');
    head.appendChild(el('span', 'usage-viz-title', chartTitle));
    head.appendChild(el('span', 'usage-stat-sub', peak > 0 ? `峰值 ${formatUsageTokens(peak)}` : '暂无记录'));
    chartCard.appendChild(head);
    const chart = el('div', `usage-chart${dense ? ' is-dense' : ''}`);
    setStyle(chart, 'gridTemplateColumns', `repeat(${series.length}, minmax(0, 1fr))`);
    series.forEach((d, idx) => {
      const tok = totals[idx];
      const hPct = peak > 0 && tok > 0 ? Math.max(10, Math.round((tok / peak) * 100)) : 4;
      const col = el('div', `usage-chart-col${d.highlight ? ' is-today' : ''}`);
      col.title = d.tooltip;
      const barWrap = el('div', 'usage-chart-bar-wrap');
      const barEl = el('div', `usage-chart-bar${tok > 0 ? ' has-data' : ''}`);
      setStyle(barEl, 'height', `${hPct}%`);
      barWrap.appendChild(barEl);
      col.appendChild(barWrap);
      col.appendChild(el('span', 'usage-chart-day', d.tick || ''));
      chart.appendChild(col);
    });
    chartCard.appendChild(chart);
    cards.push(chartCard);
  } else if (usageChartRange === 'match') {
    const emptyCard = el('div', 'usage-viz-card');
    emptyCard.appendChild(el('div', 'usage-viz-title', '整场消耗（东风场 / 南风场）'));
    emptyCard.appendChild(el('p', 'usage-stat-empty', '完成新对局后将自动按东风场 / 南风场整场汇总。'));
    cards.push(emptyCard);
  }
  container.replaceChildren(...cards);
}
async function refreshUsageDashboard() {
  if (!$('usageDashboard')) return;
  const btn = $('refreshUsage');
  if (btn) btn.disabled = true;
  try {
    const response = await ext?.runtime?.sendMessage?.({ type: 'agent:usage' });
    if (response?.ok === true) renderUsageDashboard(response.summary || null);
  } catch (_) { /* ignore */ }
  finally { if (btn) btn.disabled = false; }
}
if ($('refreshUsage')) $('refreshUsage').onclick = () => refreshUsageDashboard();
if ($('usageSection')) {
  $('usageSection').addEventListener?.('toggle', () => {
    if ($('usageSection').open) refreshUsageDashboard();
  });
  if ($('usageSection').open) refreshUsageDashboard();
}
$('clear').onclick = async () => {
  let generation;
  cancelDiagnostic();
  hasSavedChatConfig = false;
  profiles = MJModelProfiles.migrate({}); renderProfiles();
  drafts = {}; engineProfiles = MJModelConfigStore.engineProfiles({}); show('chat');
  try {
    const pending = configStore.clear(); generation = configStore.generation; await pending;
    if (generation === configStore.generation) { renderUsageDashboard(null); syncHeaderState(false); status('已清除所有服务配置、密钥、本地会话和运行用量。'); }
  } catch (_) { if (generation === configStore.generation) status('清除失败，请重试。'); }
};
$('clearAgentData').onclick = async () => {
  const button = $('clearAgentData'); button.disabled = true;
  try {
    const result = await configStore.enqueue(() => ext.runtime.sendMessage({ type: 'agent:clear-data' }));
    if (result?.ok === false) throw new Error(result.error || '清除失败，请重试。');
    renderUsageDashboard(null);
    status('已清除本地会话和运行用量。');
  } catch (error) { status(error.message || '清除失败，请重试。'); }
  finally { button.disabled = false; }
};
$('exportUsage').onclick = async () => {
  const button = $('exportUsage'); button.disabled = true;
  try {
    const response = await configStore.enqueue(() => ext.runtime.sendMessage({ type: 'agent:usage' }));
    if (response?.ok !== true || !Array.isArray(response.records)) throw new Error(response?.error || '读取用量记录失败，请重试。');
    if (response.summary) renderUsageDashboard(response.summary);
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
$('discoveredModels').onchange = () => {
  if (modelDirectoryIdentity !== directoryIdentity()) { syncModelDirectory(); return; }
  const val = $('discoveredModels').value;
  if (val === '__manual__') {
    manualModelEntry = true;
    syncModelInputVisibility();
    $('model').focus?.();
    return;
  }
  if (val) {
    $('model').value = val;
    cancelDiagnostic();
    configStore.invalidate();
    updateThinking();
    maybeAutofillReferencePricing();
    syncProviderPreset();
    syncHeaderState(true);
  }
};
async function modelOperation(action) {
  cancelDiagnostic();
  syncModelDirectory();
  const generation = diagnosticGeneration, c = fields('chat'), requestIdentity = directoryIdentity();
  const setDiag = text => applyFeedback($('diagnosticStatus'), text);
  try {
    const url = MJModelEndpoint.endpoint(c.endpoint, c.apiProtocol); MJModelEndpoint.outputOptions(c);
    if (action === 'diagnose' && !c.model) throw new Error('请先填写模型名称。');
    const allowed = await ext.permissions.request({ origins: [MJModelEndpoint.permissionOrigin(url.href, c.apiProtocol)] });
    if (generation !== diagnosticGeneration || requestIdentity !== directoryIdentity()) return;
    if (!allowed) { setDiag('未授予接口访问权限，未发送请求。'); return; }
    diagnosticRequestId = 'options-' + Date.now() + '-' + generation;
    if ($('cancelDiagnostic')) $('cancelDiagnostic').hidden = false;
    setDiag(action === 'diagnose' ? '正在测试连接…' : '正在获取列表…');
    const response = await ext.runtime.sendMessage({ type: action === 'diagnose' ? 'model:diagnose' : 'model:discover', config: c, requestId: diagnosticRequestId, ...(action !== 'diagnose' ? { action } : {}) });
    if (generation !== diagnosticGeneration || requestIdentity !== directoryIdentity()) return;
    if (!response?.ok) { setDiag(response?.error || '请求失败，请检查地址与密钥后重试。'); return; }
    if (action === 'models' || action === 'cc-switch-models') {
      modelDirectoryIdentity = requestIdentity;
      discoveredModelsCache = response.models;
      manualModelEntry = false;
      const select = $('discoveredModels'); select.replaceChildren(); select.disabled = false;
      const currentVal = $('model')?.value?.trim() || '';
      const hasCurrent = response.models.some(m => m.id === currentVal);
      const empty = document.createElement('option'); empty.value = ''; empty.disabled = true; empty.hidden = hasCurrent; empty.textContent = currentVal && !hasCurrent ? `${currentVal}（当前填写 · 点此切换）` : `选择可用模型（共 ${response.models.length} 个）`; select.appendChild(empty);
      for (const model of response.models) { const option = document.createElement('option'); option.value = model.id; option.textContent = model.name ? model.name + ' — ' + model.id : model.id; select.appendChild(option); }
      const manualOpt = document.createElement('option'); manualOpt.value = '__manual__'; manualOpt.textContent = '手动输入其他模型…'; select.appendChild(manualOpt);
      select.value = hasCurrent ? currentVal : '';
      syncModelInputVisibility();
      renderModelSuggestions();
      setDiag(action === 'cc-switch-models' && !response.models.length
        ? 'CC Switch 返回空目录；请检查 Codex 路由配置，也可直接手填模型名称。'
        : '已加载 ' + response.models.length + ' 个可用模型。');
    } else setDiag(action === 'hello' ? '已识别 Magpie 网关。' : '连接测试通过：接口、工具调用与 JSON 返回正常。');
  } catch (error) {
    if (generation === diagnosticGeneration) setDiag(error?.message || '请求未完成，请检查服务地址、权限与网络。');
  } finally {
    if (generation === diagnosticGeneration) {
      diagnosticRequestId = null;
      if ($('cancelDiagnostic')) $('cancelDiagnostic').hidden = true;
    }
  }
}
$('diagnose').onclick = () => modelOperation('diagnose');
$('magpieHello').onclick = () => modelOperation('hello');
$('loadModels').onclick = () => modelOperation('models');
$('loadCcSwitchModels').onclick = () => modelOperation('cc-switch-models');
$('cancelDiagnostic').onclick = () => { cancelDiagnostic(); applyFeedback($('diagnosticStatus'), '测试已取消。'); };

$('config').oninput = event => {
  if (event?.target?.id === 'engineExplain') return;
  cancelDiagnostic(); configStore.invalidate(); syncModelDirectory(); syncHeaderState(true);
};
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
    if ($('modelSettings')?.hidden || $('saveSettings')?.hidden) return;
    event.preventDefault();
    if (typeof $('config')?.requestSubmit === 'function') $('config').requestSubmit();
    else $('config')?.onsubmit?.({ preventDefault() {} });
  });
  root.addEventListener('beforeunload', event => {
    if (!hasUnsavedChanges) return;
    event.preventDefault();
    event.returnValue = '';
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
  if ($('updateSettings')) $('updateSettings').hidden = true;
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
const LOCAL_MANAGER_URL = 'http://127.0.0.1:17343/';
async function openOrFocusManagerTab() {
  try {
    if (typeof ext?.tabs?.query === 'function' && typeof ext?.tabs?.update === 'function') {
      const existing = await ext.tabs.query({ url: 'http://127.0.0.1:17343/*' });
      const target = Array.isArray(existing)
        ? (existing.find(tab => Number.isInteger(tab?.id) && tab.url === LOCAL_MANAGER_URL) || existing.find(tab => Number.isInteger(tab?.id)))
        : null;
      if (target) {
        await ext.tabs.update(target.id, { active: true });
        if (Number.isInteger(target.windowId) && typeof ext?.windows?.update === 'function') {
          try { await ext.windows.update(target.windowId, { focused: true }); } catch (_) {}
        }
        return true;
      }
    }
  } catch (_) {}
  try {
    if (typeof ext?.tabs?.create === 'function') {
      await ext.tabs.create({ url: LOCAL_MANAGER_URL });
      return true;
    }
  } catch (_) {}
  return false;
}
async function startRuntimePairing({ profile, autoEnableAndSave = false, openManager = false, feedbackEls = [] } = {}) {
  const targets = feedbackEls.filter(Boolean);
  const report = text => {
    status(text);
    for (const el of targets) applyFeedback(el, text);
  };
  cancelDiagnostic();
  const generation = configStore.invalidate();
  if ($('localManagerStatus') && $('localManagerStatus').dataset?.tone === 'error') {
    applyFeedback($('localManagerStatus'), '');
    if ($('retryLocalManager')) $('retryLocalManager').hidden = true;
  }
  if (currentProvider !== 'mjai' || !MJLocalRuntimePairing.supports(profile)) {
    report('请先选择运行包支持的模型；自备服务请展开下方「手动连接自备服务」填写。');
    return;
  }
  const controller = new AbortController();
  pairingController = controller;
  if ($('connectRuntime')) $('connectRuntime').disabled = true;
  if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = true;
  if ($('cancelRuntime')) $('cancelRuntime').hidden = false;
  const valid = () => !controller.signal.aborted && generation === configStore.generation && currentProvider === 'mjai' && engineProfiles.activeId === profile;
  let managerOpened = false;
  try {
    // Permission request remains directly inside the user's click gesture.
    const allowed = await ext.permissions.request({ origins: ['http://127.0.0.1/*'] });
    if (!valid()) return;
    if (!allowed) throw new Error('未授予本机访问权限，配置未改变。');
    const result = await MJLocalRuntimePairing.connect(profile, {
      signal: controller.signal,
      onWaiting: () => {
        if (!valid()) return;
        report('正在等待本机服务启动（start.cmd 启动可能需要几秒）…');
      },
      notify: state => {
        if (!valid()) return;
        if (state?.preparing === true) {
          report(PAIRING_STAGE_TEXT[state.stage] || '管理页正在自动准备并启动模型，完成后将自动继续…');
          return;
        }
        if (openManager && !managerOpened) {
          managerOpened = true;
          openOrFocusManagerTab().catch(() => {});
        }
        report(autoEnableAndSave
          ? '已发送连接请求，请在管理页点一下「一键安装、启动并允许连接」（已安装模型点「启动并允许连接」），完成后将自动启用。'
          : '已发送连接请求，请在管理页点一下确认（未安装或未启动时可直接一键准备并连接）。');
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
      report('已完成连接并开启本地模型！回到牌局面板勾选「本地模型(mortal)」即可使用。');
      return;
    }
    show('mjai');
    syncHeaderState(true);
    report('已连接，配置尚未保存，分析保持关闭。请点底部「保存设置」启用。');
  } catch (error) {
    if (!valid()) return;
    if (error.message === 'Failed to fetch') {
      report('未检测到本机运行包（127.0.0.1:17343 未运行）。请先完成第 1～2 步：下载解压并双击 start.cmd，再回来点此按钮。');
      ($('runtimeDownload') || $('guideRuntimeDownload'))?.focus?.({ preventScroll: true });
    } else {
      report(error.message);
    }
  } finally {
    if (pairingController === controller) {
      pairingController = null;
      if ($('connectRuntime')) $('connectRuntime').disabled = false;
      if ($('quickSelectBestMortal')) $('quickSelectBestMortal').disabled = false;
      if ($('cancelRuntime')) $('cancelRuntime').hidden = true;
    }
  }
}
if ($('connectRuntime')) $('connectRuntime').onclick = () => startRuntimePairing({
  profile: engineProfiles.activeId,
  autoEnableAndSave: true,
  openManager: true,
  feedbackEls: [$('enginePairStatus')]
});
let quickEnableLocalModel = null;
if ($('quickSelectBestMortal')) $('quickSelectBestMortal').onclick = () => {
  if (!engineProfiles?.profiles?.some(p => p.id === 'mortal-s42-onnx')) return;
  selectEngineDraft('mortal-s42-onnx');
  if (typeof quickEnableLocalModel === 'function') {
    return quickEnableLocalModel('mortal-s42-onnx', [$('guideStatus'), $('enginePairStatus')]);
  }
  return startRuntimePairing({
    profile: 'mortal-s42-onnx',
    autoEnableAndSave: true,
    openManager: true,
    feedbackEls: [$('guideStatus'), $('enginePairStatus')]
  });
};
if ($('guideOpenEngineTab')) $('guideOpenEngineTab').onclick = () => {
  if (currentProvider !== 'mjai') {
    $('provider').value = 'mjai';
    $('provider').onchange();
  }
};
if ($('cancelRuntime')) $('cancelRuntime').onclick = () => {
  cancelPairing();
  configStore.invalidate();
  status('连接已取消，配置未改变。');
  if ($('guideStatus')) applyFeedback($('guideStatus'), '连接已取消，配置未改变。');
  if ($('enginePairStatus')) applyFeedback($('enginePairStatus'), '连接已取消，配置未改变。');
};

if ($('localManagerPanel') && typeof MJLocalRuntimePairing?.requestManage === 'function') {
  const LOCAL_MANAGER_SESSION_KEY = 'localManagerSessionV1';
  const LM_STATES = { 'not-installed': '未安装', installed: '已安装', invalid: '校验未通过', installing: '正在安装', removing: '正在删除', starting: '正在启动', running: '运行中', error: '操作失败', stopped: '未运行', stopping: '正在停止' };
  const LM_STAGES = { install: '正在下载并安装模型与运行环境（首次可能需要几分钟）…', 'verify-model': '正在校验模型文件…', 'verify-runtime': '正在校验运行环境…', 'load-model': '正在加载模型…', warmup: '正在检查模型推理…', listen: '正在开启分析接口…' };
  const managerSession = MJLocalRuntimePairing.createManagerSession();
  const managerSessionExpired = error => error?.status === 401;
  const managerExpiredMessage = '本机管理会话已失效，请重新点「连接并管理模型」。';
  let managerToken = '';
  let managerSnapshot = null;
  let managerMutation = null;
  let managerPollTimer = null;
  let managerGeneration = 0;
  let takeoverController = null;
  let tokenExchangeController = null;
  let pendingAutoApplyProfile = null;
  let pendingAutoPrepareProfile = null;
  let lastManagerModelsKey = null;
  let managerStorage = Promise.resolve();
  let managerPageHidden = false;

  let lastTakeoverRetry = null;
  const setManagerRetry = retryFn => {
    lastTakeoverRetry = typeof retryFn === 'function' ? retryFn : null;
    if ($('retryLocalManager')) $('retryLocalManager').hidden = !lastTakeoverRetry;
  };
  const setManagerFeedback = (text, { retry = null } = {}) => {
    applyFeedback($('localManagerStatus'), text);
    setManagerRetry(retry);
  };
  const formatMiB = bytes => (Number.isFinite(bytes) ? (bytes / 1048576).toFixed(1) + ' MiB' : '大小待确认');
  const readSessionToken = async () => {
    try {
      const stored = await ext?.storage?.session?.get?.(LOCAL_MANAGER_SESSION_KEY);
      return typeof stored?.[LOCAL_MANAGER_SESSION_KEY] === 'string' ? stored[LOCAL_MANAGER_SESSION_KEY] : '';
    } catch (_) { return ''; }
  };
  const queueManagerStorage = run => {
    managerStorage = managerStorage.then(run).catch(() => {});
    return managerStorage;
  };
  const clearManagerPoll = () => {
    if (managerPollTimer) { clearTimeout(managerPollTimer); managerPollTimer = null; }
  };
  const scheduleManagerPoll = () => {
    clearManagerPoll();
    if (!managerToken || managerPageHidden || managerMutation || managerSession.refreshing) return;
    const activeOp = managerSnapshot?.operation?.state === 'running' || ['starting', 'stopping'].includes(managerSnapshot?.bridge?.state);
    if (currentProvider !== 'mjai' && !activeOp && !pendingAutoApplyProfile && !pendingAutoPrepareProfile) return;
    managerPollTimer = setTimeout(() => { refreshLocalManager({ silent: true }); }, managerSession.retryDelay() || (activeOp ? 1200 : 2500));
  };
  const syncManagerHeader = (state = managerToken ? managerSession.state : ((takeoverController || tokenExchangeController) ? 'waiting' : 'idle')) => {
    const hasSession = ['checking', 'connected', 'reconnecting'].includes(state);
    const labels = { checking: '正在验证', connected: '已连接', reconnecting: '正在重连', waiting: '等待确认', idle: '未连接' };
    const badge = $('localManagerBadge');
    if (badge) {
      badge.textContent = labels[state];
      if (badge.dataset) badge.dataset.active = state === 'connected' ? 'true' : 'false';
    }
    if ($('localManagerConnectBox')) $('localManagerConnectBox').hidden = hasSession;
    if ($('localManagerWorkspace')) $('localManagerWorkspace').hidden = !hasSession;
    if ($('takeoverManager')) $('takeoverManager').disabled = state === 'waiting' || hasSession;
    if ($('cancelTakeover')) $('cancelTakeover').hidden = !takeoverController;
    if ($('connectManagerWithToken')) $('connectManagerWithToken').disabled = Boolean(tokenExchangeController) || hasSession;
  };
  const isBridgeApplied = (profile, bridge) => Boolean(
    bridge?.state === 'running' && bridge.profile === profile && bridge.url && bridge.token &&
    drafts.mjai?.enabled === true && drafts.mjai?.engineProfile === profile &&
    drafts.mjai?.endpoint === bridge.url && drafts.mjai?.apiKey === bridge.token
  );
  const applyRunningBridge = async (profile, bridge, modelName, isCurrent = () => true) => {
    const generation = configStore.invalidate();
    try {
      if (!MJLocalRuntimePairing.supports(profile)) throw new Error('暂不支持自动接入该模型。');
      const pairResult = { format: 'local-analysis-pair-v1', profile, endpoint: bridge.url, apiKey: bridge.token };
      const chosen = engineProfiles?.profiles?.find(p => p.id === profile);
      if (chosen && currentProvider === 'mjai') chosen.config = fields('mjai');
      ({ drafts, engineProfiles } = MJLocalRuntimePairing.apply({ drafts, engineProfiles }, pairResult, profile));
      const enabledConfig = { ...drafts.mjai, enabled: true };
      drafts = { ...drafts, mjai: enabledConfig };
      engineProfiles = {
        ...engineProfiles,
        activeId: profile,
        profiles: engineProfiles.profiles.map(p => (p.id === profile ? { ...p, config: enabledConfig } : p))
      };
      const providers = await configStore.save({ config: enabledConfig, profiles, drafts, engineProfiles }, generation);
      if (generation !== configStore.generation) return;
      if (providers) drafts = providers;
      if (currentProvider === 'mjai') show('mjai');
      syncHeaderState(false);
      const msg = '已启动并启用 ' + (modelName || profile) + '！回到牌局面板勾选「本地模型(mortal)」即可使用。';
      if (isCurrent()) {
        status(msg);
        setManagerFeedback(msg);
        if ($('guideStatus')) applyFeedback($('guideStatus'), msg);
        lastManagerModelsKey = null;
        renderLocalManager();
      }
    } catch (error) {
      if (generation === configStore.generation && isCurrent()) setManagerFeedback(error.message || '应用模型配置失败，请重试。');
    }
  };
  const renderLocalManager = () => {
    syncManagerHeader();
    if (!managerToken) return;
    if ($('localRefreshManager')) $('localRefreshManager').disabled = Boolean(managerMutation) || managerSession.refreshing;
    if ($('localStopEngine')) $('localStopEngine').disabled = true;
    if (!managerSnapshot) {
      if ($('localRunningState')) $('localRunningState').textContent = '状态待确认';
      if ($('localRunningBar')?.dataset) $('localRunningBar').dataset.running = 'false';
      return;
    }
    const bridge = managerSnapshot.bridge || { state: 'stopped' };
    const unavailable = managerSession.state !== 'connected';
    const controlsLocked = unavailable || Boolean(managerMutation);
    const busy = controlsLocked || managerSnapshot.operation?.state === 'running' || ['starting', 'stopping'].includes(bridge.state);
    const activeModel = managerSnapshot.models.find(m => m.id === bridge.profile);
    if ($('localRunningState')) {
      $('localRunningState').textContent = (LM_STATES[bridge.state] || bridge.state) + (bridge.profile ? '：' + (activeModel?.name || bridge.profile) : '') + (unavailable ? '（上次同步）' : '');
    }
    if ($('localRunningBar')?.dataset) $('localRunningBar').dataset.running = !unavailable && bridge.state === 'running' ? 'true' : 'false';
    if ($('localStopEngine')) $('localStopEngine').disabled = controlsLocked || !['running', 'error'].includes(bridge.state) || managerSnapshot.operation?.state === 'running';
    if ($('localDataDir')) $('localDataDir').textContent = managerSnapshot.dataDir || managerSnapshot.root || '服务未提供';
    if ($('localRuntimesList') && typeof document.createElement === 'function') {
      const rtNodes = [];
      for (const rt of managerSnapshot.runtimes || []) {
        const p = document.createElement('p');
        p.textContent = (rt.name || rt.id) + '：' + (LM_STATES[rt.state] || rt.state || (rt.installed ? '已安装' : '未安装')) + (rt.models?.length ? '（' + rt.models.join('、') + '）' : '');
        rtNodes.push(p);
      }
      $('localRuntimesList').replaceChildren?.(...rtNodes);
    }
    const modelsHost = $('localModelsList');
    if (!modelsHost || typeof document.createElement !== 'function' || typeof modelsHost.replaceChildren !== 'function') return;
    const viewKey = JSON.stringify([managerSnapshot.models, managerSnapshot.operation, bridge, controlsLocked, drafts.mjai?.enabled, drafts.mjai?.engineProfile, drafts.mjai?.apiKey]);
    if (viewKey === lastManagerModelsKey) return;
    lastManagerModelsKey = viewKey;
    const cards = [];
    for (const model of managerSnapshot.models) {
      const running = bridge.state === 'running' && bridge.profile === model.id;
      const applied = running && isBridgeApplied(model.id, bridge);
      const card = document.createElement('article');
      card.className = 'lm-card' + (running ? ' is-running' : '');
      const head = document.createElement('div');
      head.className = 'lm-card-head';
      const title = document.createElement('strong');
      title.textContent = model.name || model.id;
      const stateTag = document.createElement('span');
      stateTag.className = 'lm-state-tag' + (running ? ' running' : model.error ? ' error' : '');
      stateTag.textContent = model.installable === false && !model.installed ? '待验证' : (LM_STATES[model.state] || model.state || '未知');
      head.appendChild(title); head.appendChild(stateTag);
      card.appendChild(head);

      const chips = document.createElement('div');
      chips.className = 'lm-chips';
      const addChip = (text, accent = false) => {
        const chip = document.createElement('span');
        chip.className = 'lm-chip' + (accent ? ' accent' : '');
        chip.textContent = text;
        chips.appendChild(chip);
      };
      if (model.id === 'mortal-s42-onnx') addChip('推荐 · 雀魂适配 ONNX', true);
      else if (model.id === 'mortal-s42') addChip('雀魂适配 · PyTorch');
      else if (model.replayOnly || model.id === 'hakugin-v8-3p-replay') addChip('仅三麻牌谱复盘 · 禁实时', true);
      else if (model.playerCount === 3 || model.id === 'akagi-v3-native-3p') addChip('三麻专用', true);
      addChip(formatMiB(model.weightBytes ?? model.bytes));
      if (model.runtimeKind === 'native') addChip('免 Python · 原生推理', true);
      else if (model.runtimeKind === 'onnx') addChip('ONNX · 免 PyTorch', true);
      else if (model.runtimeKind === 'python') addChip('Python');
      if (model.scope) addChip(model.scope);
      card.appendChild(chips);

      if (managerSnapshot.operation?.state === 'running' && managerSnapshot.operation.profile === model.id) {
        const stageP = document.createElement('p');
        stageP.className = 'hint';
        stageP.textContent = LM_STAGES[managerSnapshot.operation.stage] || '操作进行中，请稍候…';
        card.appendChild(stageP);
      }
      if (model.error) {
        const errP = document.createElement('p');
        errP.className = 'lm-card-error';
        errP.textContent = '失败：' + model.error;
        card.appendChild(errP);
      }

      const actions = document.createElement('div');
      actions.className = 'actions compact lm-card-actions';
      const canInstall = !busy && model.installable === true && !model.installed;
      const canStart = !busy && model.installed === true && model.installable === true && !running && model.state !== 'invalid';
      const canRemove = !busy && model.installed === true && !running;
      if (!model.installed) {
        const installBtn = document.createElement('button');
        installBtn.type = 'button';
        installBtn.className = model.installable ? 'primary-secondary' : '';
        installBtn.textContent = '安装';
        installBtn.disabled = !canInstall;
        installBtn.onclick = () => mutateLocalManager('/api/models/' + encodeURIComponent(model.id) + '/install', {}, '正在安装 ' + (model.name || model.id) + '…');
        actions.appendChild(installBtn);
      } else {
        if (running) {
          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = applied ? '' : 'primary-secondary';
          applyBtn.textContent = applied ? '已启用' : '应用并启用';
          applyBtn.disabled = applied || controlsLocked;
          applyBtn.onclick = () => applyRunningBridge(model.id, bridge, model.name);
          actions.appendChild(applyBtn);
        } else {
          const startBtn = document.createElement('button');
          startBtn.type = 'button';
          startBtn.className = 'primary-secondary';
          startBtn.textContent = bridge.state === 'running' ? '切换并启用' : '启动并启用';
          startBtn.disabled = !canStart;
          startBtn.onclick = () => mutateLocalManager('/api/models/' + encodeURIComponent(model.id) + '/start', {}, '正在启动 ' + (model.name || model.id) + '，启动完成后将自动启用…', model.id);
          actions.appendChild(startBtn);
        }
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'danger-ghost';
        removeBtn.textContent = '删除';
        removeBtn.disabled = !canRemove;
        removeBtn.onclick = () => mutateLocalManager('/api/models/' + encodeURIComponent(model.id) + '/remove', {}, '正在删除 ' + (model.name || model.id) + '…');
        actions.appendChild(removeBtn);
      }
      card.appendChild(actions);
      cards.push(card);
    }
    modelsHost.replaceChildren(...cards);
  };
  const disconnectLocalManager = async ({ notifyServer = false, messageText = '' } = {}) => {
    const oldToken = managerToken;
    if (!oldToken) return;
    const generation = ++managerGeneration;
    clearManagerPoll();
    managerSession.reset();
    managerMutation?.abort();
    managerMutation = null;
    takeoverController?.abort();
    takeoverController = null;
    tokenExchangeController?.abort();
    tokenExchangeController = null;
    pendingAutoApplyProfile = null;
    pendingAutoPrepareProfile = null;
    managerToken = '';
    managerSnapshot = null;
    lastManagerModelsKey = null;
    if ($('localModelsList')?.replaceChildren) $('localModelsList').replaceChildren();
    if ($('localRuntimesList')?.replaceChildren) $('localRuntimesList').replaceChildren();
    if ($('localDataDir')) $('localDataDir').textContent = '未提供';
    syncManagerHeader('idle');
    const removeToken = queueManagerStorage(async () => {
      if (await readSessionToken() === oldToken) await ext?.storage?.session?.remove?.(LOCAL_MANAGER_SESSION_KEY);
    });
    if (!notifyServer) {
      setManagerFeedback(messageText);
      await removeToken;
      return;
    }
    setManagerFeedback('正在撤销本机管理授权…');
    let revoked = false;
    try {
      await MJLocalRuntimePairing.disconnectManage(oldToken);
      revoked = true;
    } catch (error) {
      revoked = managerSessionExpired(error);
    }
    await removeToken;
    if (generation === managerGeneration) setManagerFeedback(revoked ? messageText : '已在扩展内断开，未能确认本机运行包已撤销授权。');
  };
  const managerUnavailable = () => {
    const wasReconnecting = managerSession.state === 'reconnecting';
    managerSession.unavailable();
    if (!wasReconnecting) setManagerFeedback('暂时无法同步本机管理状态，已保留连接授权并自动重试。请确认 start.cmd 正在运行，或点「刷新」立即重试。');
  };
  const refreshLocalManager = async ({ silent = false } = {}) => {
    if (!managerToken || managerMutation || managerPageHidden) return;
    const signal = managerSession.begin();
    if (!signal) return;
    clearManagerPoll();
    renderLocalManager();
    const generation = managerGeneration;
    const isCurrent = () => generation === managerGeneration && managerSession.owns(signal);
    let followUpAction = null;
    try {
      const next = await MJLocalRuntimePairing.managerRequest(managerToken, '/api/status', { signal });
      if (!isCurrent()) return;
      const previousState = managerSession.state;
      managerSession.connected();
      managerSnapshot = next;
      const idle = next.operation?.state !== 'running' && !['starting', 'stopping'].includes(next.bridge?.state);
      if (pendingAutoApplyProfile && idle) {
        const target = pendingAutoApplyProfile;
        pendingAutoApplyProfile = null;
        if (next.bridge?.state === 'running' && next.bridge.profile === target && next.bridge.url && next.bridge.token) {
          const model = next.models.find(m => m.id === target);
          await applyRunningBridge(target, next.bridge, model?.name, isCurrent);
          return;
        } else if (next.operation?.state === 'failed') {
          setManagerFeedback('启动失败：' + (next.operation.error || '请查看运行包终端。'));
          return;
        }
      } else if (pendingAutoPrepareProfile && idle) {
        const target = pendingAutoPrepareProfile;
        const model = next.models.find(m => m.id === target);
        if (next.operation?.state === 'failed' && (!next.operation.profile || next.operation.profile === target)) {
          pendingAutoPrepareProfile = null;
          setManagerFeedback('操作失败：' + (next.operation.error || '请查看运行包终端。'));
        } else if (!model || model.installable !== true || model.state === 'invalid') {
          pendingAutoPrepareProfile = null;
          setManagerFeedback('该模型当前不可自动安装或启动，请在下方检查安装状态。');
        } else if (next.bridge?.state === 'running' && next.bridge.profile === target && next.bridge.url && next.bridge.token) {
          pendingAutoPrepareProfile = null;
          await applyRunningBridge(target, next.bridge, model.name, isCurrent);
        } else if (!model.installed) {
          followUpAction = () => mutateLocalManager(
            '/api/models/' + encodeURIComponent(target) + '/install',
            {},
            '正在安装 ' + (model.name || target) + '，安装完成后将自动启动并启用…',
            null,
            target
          );
        } else {
          pendingAutoPrepareProfile = null;
          followUpAction = () => mutateLocalManager(
            '/api/models/' + encodeURIComponent(target) + '/start',
            {},
            '正在启动 ' + (model.name || target) + '，启动完成后将自动启用…',
            target,
            null
          );
        }
      } else if (next.operation?.state === 'failed') {
        setManagerFeedback('操作失败：' + (next.operation.error || '请查看运行包终端。'));
      } else if (next.operation?.state === 'running') {
        setManagerFeedback(LM_STAGES[next.operation.stage] || '操作进行中，请稍候…');
      } else if (previousState === 'reconnecting') {
        setManagerFeedback('已恢复本机管理连接，模型状态已同步。');
      } else if (previousState === 'checking') {
        setManagerFeedback('已连接本机模型服务，可直接在下方安装、启停和切换模型。');
      } else if (!silent) {
        setManagerFeedback('已同步本机模型状态。');
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (managerSessionExpired(error)) await disconnectLocalManager({ messageText: managerExpiredMessage });
      else managerUnavailable();
    } finally {
      if (isCurrent()) {
        managerSession.finish(signal);
        renderLocalManager();
        if (!followUpAction) scheduleManagerPoll();
      }
    }
    if (followUpAction && generation === managerGeneration) {
      await followUpAction();
    }
  };
  const mutateLocalManager = async (path, body = {}, pendingText = '已发送操作，等待本机服务响应…', autoApplyProfile = null, autoPrepareProfile = null) => {
    if (!managerToken || managerMutation || managerSession.state !== 'connected' || managerPageHidden) return;
    const controller = new AbortController();
    managerMutation = controller;
    pendingAutoApplyProfile = autoApplyProfile;
    pendingAutoPrepareProfile = autoPrepareProfile;
    clearManagerPoll();
    managerSession.cancel();
    renderLocalManager();
    setManagerFeedback(pendingText);
    const generation = managerGeneration;
    let shouldAdvance = false;
    try {
      const next = await MJLocalRuntimePairing.managerRequest(managerToken, path, { method: 'POST', body, signal: controller.signal });
      if (generation !== managerGeneration) return;
      managerSnapshot = next;
      if (next.operation?.state === 'failed') {
        pendingAutoApplyProfile = null;
        pendingAutoPrepareProfile = null;
        setManagerFeedback('操作失败：' + (next.operation.error || '请重试。'));
      } else if (next.operation?.state !== 'running' && !['starting', 'stopping'].includes(next.bridge?.state)) {
        if (pendingAutoPrepareProfile) {
          const targetModel = next.models?.find(m => m.id === pendingAutoPrepareProfile);
          if (targetModel?.installed) shouldAdvance = true;
          else pendingAutoPrepareProfile = null;
        } else if (pendingAutoApplyProfile && next.bridge?.state === 'running' && next.bridge.profile === pendingAutoApplyProfile) {
          shouldAdvance = true;
        }
      }
    } catch (error) {
      if (generation !== managerGeneration) return;
      if (managerSessionExpired(error)) {
        await disconnectLocalManager({ messageText: managerExpiredMessage });
        return;
      }
      if (!error?.status || error.status >= 500) managerUnavailable();
      else {
        pendingAutoApplyProfile = null;
        pendingAutoPrepareProfile = null;
        setManagerFeedback(error.message || '操作失败，请重试。');
      }
    } finally {
      if (generation === managerGeneration) {
        managerMutation = null;
        renderLocalManager();
        if (!shouldAdvance) scheduleManagerPoll();
      }
    }
    if (shouldAdvance && generation === managerGeneration) {
      await refreshLocalManager({ silent: true });
    }
  };
  const activateManagerSession = async (token, gen) => {
    managerToken = token;
    managerSession.reset();
    renderLocalManager();
    setManagerFeedback('正在验证本机管理会话并读取模型目录…');
    await queueManagerStorage(() => ext?.storage?.session?.set?.({ [LOCAL_MANAGER_SESSION_KEY]: token }));
    if (gen !== managerGeneration) return;
    await refreshLocalManager({ silent: true });
  };
  const startManagerTakeover = async ({ autoPrepareProfile = null, fallbackLegacyPair = false, feedbackEls = [] } = {}) => {
    if (takeoverController || tokenExchangeController || managerToken) return;
    const retryAction = () => startManagerTakeover({ autoPrepareProfile, fallbackLegacyPair, feedbackEls });
    const reportAll = (text, opts = {}) => {
      setManagerFeedback(text, opts);
      for (const el of feedbackEls) if (el) applyFeedback(el, text);
    };
    const controller = new AbortController();
    takeoverController = controller;
    if (autoPrepareProfile) pendingAutoPrepareProfile = autoPrepareProfile;
    const gen = ++managerGeneration;
    syncManagerHeader('waiting');
    reportAll('正在请求本机访问权限…');
    let opened = false;
    try {
      const allowed = await ext.permissions.request({ origins: ['http://127.0.0.1/*'] });
      if (gen !== managerGeneration || controller.signal.aborted) return;
      if (!allowed) throw new Error('未授予本机访问权限，无法连接本机服务。');
      const result = await MJLocalRuntimePairing.requestManage({
        signal: controller.signal,
        onWaiting: () => {
          if (gen !== managerGeneration || controller.signal.aborted) return;
          reportAll('正在等待本机服务启动（start.cmd 启动可能需要几秒）…');
        },
        notify: () => {
          if (gen !== managerGeneration || controller.signal.aborted) return;
          reportAll('已自动打开本机确认页，请在页面顶部点击允许（跨浏览器或不想跳转也可直接展开下方粘贴终端管理 Token）；确认后全程在此页内管理。');
          if (!opened) {
            opened = true;
            openOrFocusManagerTab().catch(() => {});
          }
        }
      });
      if (gen !== managerGeneration || controller.signal.aborted) return;
      takeoverController = null;
      await activateManagerSession(result.token, gen);
    } catch (error) {
      if (gen !== managerGeneration) return;
      takeoverController = null;
      syncManagerHeader('idle');
      if (controller.signal.aborted) {
        pendingAutoPrepareProfile = null;
        reportAll('已取消等待连接授权。');
      } else if (error.message === 'Failed to fetch') {
        pendingAutoPrepareProfile = null;
        reportAll(opened
          ? '与本机服务的连接暂时中断，请确认 start.cmd 仍在运行后重试。'
          : '未检测到本机运行包（127.0.0.1:17343 未运行）。请先完成第 1～2 步：下载解压并双击 start.cmd，再点右侧「重试」。', { retry: retryAction });
      } else if (error.code === 'MANAGE_UNSUPPORTED') {
        pendingAutoPrepareProfile = null;
        if ($('legacyPairDetails')) $('legacyPairDetails').open = true;
        if (fallbackLegacyPair && autoPrepareProfile) {
          return startRuntimePairing({
            profile: autoPrepareProfile,
            autoEnableAndSave: true,
            openManager: true,
            feedbackEls
          });
        }
        reportAll(error.message);
      } else {
        pendingAutoPrepareProfile = null;
        reportAll(error.message || '连接授权未完成，请重试。', { retry: retryAction });
      }
    }
  };
  const connectManagerWithToken = async () => {
    if (tokenExchangeController || managerToken || typeof MJLocalRuntimePairing?.exchangeManageToken !== 'function') return;
    const rawToken = ($('managerManualToken')?.value || '').trim();
    if (!rawToken) {
      setManagerFeedback('请先粘贴 start.cmd 终端显示的完整管理 Token。');
      return;
    }
    if (takeoverController) {
      takeoverController.abort();
      takeoverController = null;
    }
    const controller = new AbortController();
    tokenExchangeController = controller;
    const gen = ++managerGeneration;
    syncManagerHeader('waiting');
    setManagerFeedback('正在请求本机访问权限…');
    try {
      const allowed = await ext.permissions.request({ origins: ['http://127.0.0.1/*'] });
      if (gen !== managerGeneration || controller.signal.aborted) return;
      if (!allowed) throw new Error('未授予本机访问权限，无法连接本机服务。');
      setManagerFeedback('正在使用管理 Token 验证并接管本机服务…');
      const result = await MJLocalRuntimePairing.exchangeManageToken(rawToken, { signal: controller.signal });
      if (gen !== managerGeneration || controller.signal.aborted) return;
      tokenExchangeController = null;
      if ($('managerManualToken')) $('managerManualToken').value = '';
      await activateManagerSession(result.token, gen);
    } catch (error) {
      if (gen !== managerGeneration) return;
      tokenExchangeController = null;
      syncManagerHeader('idle');
      if (controller.signal.aborted) {
        setManagerFeedback('已取消本机管理连接。');
      } else if (error.message === 'Failed to fetch') {
        setManagerFeedback('未检测到本机运行包（127.0.0.1:17343 未运行）。请先完成第 1～2 步：下载解压并双击 start.cmd，再点右侧「重试」。', { retry: () => connectManagerWithToken() });
      } else {
        setManagerFeedback(error.message || '管理 Token 授权未完成，请重试。');
      }
    }
  };
  quickEnableLocalModel = async (profile, feedbackEls = []) => {
    if (!MJLocalRuntimePairing.supports(profile)) return;
    if (managerToken) {
      pendingAutoPrepareProfile = profile;
      if (!managerMutation) await refreshLocalManager({ silent: true });
      return;
    }
    return startManagerTakeover({ autoPrepareProfile: profile, fallbackLegacyPair: true, feedbackEls });
  };

  if ($('takeoverManager')) $('takeoverManager').onclick = () => startManagerTakeover();
  if ($('retryLocalManager')) $('retryLocalManager').onclick = () => {
    const fn = lastTakeoverRetry;
    setManagerRetry(null);
    if (typeof fn === 'function') return fn();
    return startManagerTakeover();
  };
  if ($('cancelTakeover')) $('cancelTakeover').onclick = () => { pendingAutoPrepareProfile = null; takeoverController?.abort(); };
  if ($('connectManagerWithToken')) $('connectManagerWithToken').onclick = () => connectManagerWithToken();
  if ($('managerManualToken')) {
    $('managerManualToken').onkeydown = event => {
      if (event?.key === 'Enter') { event.preventDefault?.(); connectManagerWithToken(); }
    };
  }
  if ($('toggleManagerManualToken') && $('managerManualToken')) {
    $('toggleManagerManualToken').onclick = () => {
      const input = $('managerManualToken');
      const btn = $('toggleManagerManualToken');
      const revealed = input.type === 'text';
      input.type = revealed ? 'password' : 'text';
      btn.textContent = revealed ? '显示' : '隐藏';
      btn.setAttribute?.('aria-pressed', String(!revealed));
    };
  }
  if ($('localRefreshManager')) $('localRefreshManager').onclick = () => refreshLocalManager({ silent: false });
  if ($('localStopEngine')) $('localStopEngine').onclick = () => mutateLocalManager('/api/stop', {}, '正在停止分析服务…');
  if ($('localDisconnectManager')) $('localDisconnectManager').onclick = () => disconnectLocalManager({ notifyServer: true, messageText: '已断开本机服务连接。' });

  const restoreGeneration = managerGeneration;
  Promise.resolve().then(async () => {
    const savedToken = await readSessionToken();
    if (!savedToken || managerToken || takeoverController) return;
    const hasPerm = typeof ext?.permissions?.contains === 'function'
      ? await ext.permissions.contains({ origins: ['http://127.0.0.1/*'] }).catch(() => false)
      : false;
    if (!hasPerm || restoreGeneration !== managerGeneration || managerToken || takeoverController) return;
    managerToken = savedToken;
    await refreshLocalManager({ silent: true });
  }).catch(() => {});

  const prevProviderChange = $('provider')?.onchange;
  if (typeof prevProviderChange === 'function') {
    $('provider').onchange = (...args) => {
      const result = prevProviderChange(...args);
      if (currentProvider === 'mjai' && managerToken) refreshLocalManager({ silent: true });
      else scheduleManagerPoll();
      return result;
    };
  }
  root.addEventListener?.('pagehide', () => {
    managerPageHidden = true;
    clearManagerPoll();
    managerSession.cancel();
    takeoverController?.abort();
  });
  root.addEventListener?.('pageshow', event => {
    if (!event.persisted) return;
    managerPageHidden = false;
    if (currentProvider === 'mjai') refreshLocalManager({ silent: true });
    else scheduleManagerPoll();
  });
}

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
    const tokenRe = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*/g;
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
          link.href = safeHref; link.target = '_blank'; link.rel = 'noopener noreferrer';
          appendInlineMarkdown(link, match[2]);
          parent.appendChild(link);
        } else {
          parent.appendChild(document.createTextNode(match[0]));
        }
      } else if (match[4] !== undefined) {
        const strong = document.createElement('strong');
        appendInlineMarkdown(strong, match[4]);
        parent.appendChild(strong);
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
    const nodes = [];
    let paraLines = [], listStack = [];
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
    for (const line of String(markdown || '').replace(/\r\n?/g, '\n').split('\n')) {
      if (/^\s*$/.test(line)) { flushParagraph(); listStack = []; continue; }
      const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
      if (heading) {
        flushParagraph(); listStack = [];
        const level = heading[1].length;
        const h = document.createElement(level <= 2 ? 'h4' : 'h5');
        h.className = level <= 2 ? 'md-h2' : 'md-h3';
        appendInlineMarkdown(h, heading[2]);
        nodes.push(h);
        continue;
      }
      const listItem = line.match(/^([ \t]*)([-*+]|\d+\.)\s+(.*)$/);
      if (listItem) {
        flushParagraph();
        const indent = listItem[1].replace(/\t/g, '  ').length;
        const type = /^\d+\.$/.test(listItem[2]) ? 'ol' : 'ul';
        while (listStack.length && indent < listStack[listStack.length - 1].indent) listStack.pop();
        if (listStack.length && indent === listStack[listStack.length - 1].indent && listStack[listStack.length - 1].type !== type) listStack.pop();
        if (!listStack.length || indent > listStack[listStack.length - 1].indent) {
          const listEl = document.createElement(type);
          const parentEntry = listStack[listStack.length - 1];
          if (parentEntry) (parentEntry.lastLi || parentEntry.listEl).appendChild(listEl);
          else nodes.push(listEl);
          listStack.push({ indent, type, listEl, lastLi: null });
        }
        const li = document.createElement('li');
        appendInlineMarkdown(li, listItem[3]);
        const current = listStack[listStack.length - 1];
        current.listEl.appendChild(li);
        current.lastLi = li;
        continue;
      }
      listStack = [];
      paraLines.push(line.trim());
    }
    flushParagraph();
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
    showUpdateView();
    if ($('updateSection')) {
      $('updateSection').open = true;
      $('updateSection').scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  };
  const syncUpdateStateBadge = (data, { checking = false } = {}) => {
    const badge = $('updateStateBadge');
    if (!badge) return;
    if (checking) {
      badge.hidden = false;
      badge.textContent = '正在检查…';
      if (badge.dataset) {
        badge.dataset.active = 'false';
        badge.dataset.state = 'checking';
      }
      return;
    }
    if (data?.latest && typeof data.latest === 'object') {
      const hasUpdate = data.latest.hasUpdate === true;
      badge.hidden = false;
      badge.textContent = hasUpdate && data.latest.tagName ? '有新版本 ' + data.latest.tagName : '已是最新版本';
      if (badge.dataset) {
        badge.dataset.active = String(!hasUpdate);
        badge.dataset.state = hasUpdate ? 'available' : 'latest';
      }
    } else {
      badge.hidden = true;
      badge.textContent = '';
      if (badge.dataset) { delete badge.dataset.active; delete badge.dataset.state; }
    }
  };
  const setUpdateButtonsBusy = busy => {
    if ($('checkUpdate')) $('checkUpdate').disabled = busy;
    if ($('headerCheckUpdate')) $('headerCheckUpdate').disabled = busy;
    if ($('headerCheckUpdateLabel') && busy) $('headerCheckUpdateLabel').textContent = '检查中…';
    if (busy && $('updateStatus')) $('updateStatus').textContent = '';
    syncUpdateStateBadge(latestUpdateStatus, { checking: busy });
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
  const syncUpdateNotesClamp = (expanded = false, rawNotes = '') => {
    const wrap = $('updateNotesWrap');
    const notesEl = $('updateNotes');
    const toggle = $('updateNotesToggle');
    if (!wrap || !notesEl) return;
    if (wrap.dataset) wrap.dataset.expanded = String(expanded);
    if (!expanded) notesEl.scrollTop = 0;
    const hasLayout = Number.isFinite(notesEl.scrollHeight) && Number.isFinite(notesEl.clientHeight) && notesEl.scrollHeight > 0 && notesEl.clientHeight > 0;
    const overflow = hasLayout
      ? (expanded ? notesEl.scrollHeight > 122 : notesEl.scrollHeight > notesEl.clientHeight + 4)
      : (rawNotes.length > 120 || rawNotes.split('\n').length > 3);
    if (wrap.dataset) wrap.dataset.clamped = String(overflow);
    if (toggle) {
      toggle.hidden = !overflow;
      toggle.setAttribute?.('aria-expanded', String(expanded));
      toggle.textContent = expanded ? '收起' : '展开';
    }
    if (notesEl) {
      notesEl.title = !expanded && overflow ? '点击展开更新说明' : '';
    }
  };
  refreshUpdateNotesLayout = () => {
    const notes = latestUpdateStatus?.latest?.notes;
    if (typeof notes !== 'string' || !notes || $('updateNotesWrap')?.hidden) return;
    const measure = () => syncUpdateNotesClamp($('updateNotesWrap')?.dataset?.expanded === 'true', notes);
    if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(measure);
    else measure();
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
    renderRuntimeDownload(data.latest);
    if ($('updateMeta')) {
      const targetLabel = data.target === 'firefox' ? 'Firefox' : 'Chromium';
      const profileSuffix = data.profile === 'chat' ? ' · Chat' : '';
      const versionLabel = data.currentVersion ? 'v' + data.currentVersion : '未知';
      const checkedTime = formatUpdateTime(data.lastCheckedAt);
      $('updateMeta').textContent = '当前版本：' + versionLabel + '（' + targetLabel + profileSuffix + '） · ' + (checkedTime ? '上次检查更新：' + checkedTime : '尚未检查更新');
    }
    syncUpdateStateBadge(data, { checking: false });
    if ($('autoCheckUpdate') && typeof data.autoCheck === 'boolean') $('autoCheckUpdate').checked = data.autoCheck;
    if ($('updateResult')) {
      const latest = data.latest;
      if (latest && typeof latest === 'object') {
        $('updateResult').hidden = false;
        const hasUpdate = latest.hasUpdate === true;
        if ($('updateHeadline')) {
          const published = formatUpdateTime(latest.publishedAt);
          const titleText = hasUpdate
            ? '发现新版本 ' + (latest.tagName || '')
            : (latest.tagName ? latest.tagName + ' 更新说明' : '当前版本更新说明');
          $('updateHeadline').textContent = titleText + (published ? ' · ' + published.split(' ')[0] : '');
        }
        setUpdateLink($('updateDownload'), hasUpdate ? latest.asset : null, '下载更新包');
        if ($('updateDownload')) {
          $('updateDownload').title = hasUpdate && latest.asset?.name ? latest.asset.name : '';
        }
        if ($('updateNotes')) {
          if (typeof latest.notes === 'string' && latest.notes) {
            renderMarkdownNotes($('updateNotes'), latest.notes);
            $('updateNotes').hidden = false;
            if ($('updateNotesWrap')) $('updateNotesWrap').hidden = false;
            syncUpdateNotesClamp(false, latest.notes);
            if (typeof root.requestAnimationFrame === 'function') {
              root.requestAnimationFrame(() => syncUpdateNotesClamp($('updateNotesWrap')?.dataset?.expanded === 'true', latest.notes));
            }
          } else {
            if (typeof $('updateNotes').replaceChildren === 'function') $('updateNotes').replaceChildren();
            else $('updateNotes').textContent = '';
            $('updateNotes').hidden = true;
            if ($('updateNotesWrap')) {
              if ($('updateNotesWrap').dataset) {
                $('updateNotesWrap').dataset.expanded = 'false';
                $('updateNotesWrap').dataset.clamped = 'false';
              }
              $('updateNotesWrap').hidden = true;
            }
            if ($('updateNotesToggle')) $('updateNotesToggle').hidden = true;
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
      } else if (data.latest?.hasUpdate || source === 'check') {
        text = '';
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
  if ($('reloadExtension')) $('reloadExtension').hidden = typeof ext?.runtime?.reload !== 'function';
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
    if (!action || !Number.isFinite(action.at) || Date.now() - action.at >= 15000) return;
    if (action.type === 'open-provider' && ['chat', 'mjai'].includes(action.provider)) {
      Promise.resolve(ext?.storage?.local?.remove?.('pendingOptionsAction')).catch(() => {});
      const navId = action.provider === 'mjai' ? 'navEngine' : 'navChat';
      $(navId)?.onclick?.();
      return;
    }
    if (action.type !== 'check-update') return;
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
  if ($('updateNotesToggle')) $('updateNotesToggle').onclick = () => {
    const next = $('updateNotesWrap')?.dataset?.expanded !== 'true';
    syncUpdateNotesClamp(next, latestUpdateStatus?.latest?.notes || '');
  };
  if ($('updateNotes')) $('updateNotes').onclick = event => {
    const wrap = $('updateNotesWrap');
    if (wrap?.dataset?.expanded === 'true' || wrap?.dataset?.clamped !== 'true') return;
    if (event?.target?.closest?.('a')) return;
    if (typeof root.getSelection === 'function' && String(root.getSelection()?.toString() || '')) return;
    syncUpdateNotesClamp(true, latestUpdateStatus?.latest?.notes || '');
  };
  if ($('reloadExtension')) $('reloadExtension').onclick = () => {
    if (hasUnsavedChanges) {
      applyFeedback($('updateStatus'), '当前有未保存的设置，请先保存后再重载扩展，以免配置丢失。');
      return;
    }
    if (typeof ext?.runtime?.reload !== 'function') {
      applyFeedback($('updateStatus'), '当前环境不支持直接重载，请前往浏览器扩展管理页点刷新。');
      return;
    }
    const btn = $('reloadExtension');
    btn.disabled = true;
    applyFeedback($('updateStatus'), '正在重载扩展…');
    try {
      ext.runtime.reload();
    } catch (_) {
      btn.disabled = false;
      applyFeedback($('updateStatus'), '直接重载失败，请前往浏览器扩展管理页点刷新。');
    }
  };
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
