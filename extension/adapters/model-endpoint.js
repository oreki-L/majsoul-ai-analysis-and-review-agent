(function (root) {
  'use strict';
  function parseBaseUrl(value) {
    let u; try { u = new URL(value); } catch (_) { throw new Error('请输入有效的 API 请求地址。'); }
    if (u.username || u.password || u.search || u.hash || !(u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))) throw new Error('接口须使用 HTTPS；本机 localhost / 127.0.0.1 可使用 HTTP，且不能包含账号、查询或片段。');
    return u;
  }
  function apiProtocol(configOrAddress, explicitProtocol) {
    const raw = typeof configOrAddress === 'string' ? configOrAddress : configOrAddress?.endpoint;
    const explicit = explicitProtocol || (typeof configOrAddress === 'object' ? configOrAddress?.apiProtocol : null);
    if (['anthropic', 'openai-responses', 'gemini', 'openai-chat'].includes(explicit)) return explicit;
    try {
      const u = new URL(String(raw || '').trim());
      const path = u.pathname.replace(/\/+$/, '').toLowerCase();
      if (path.endsWith('/chat/completions')) return 'openai-chat';
      if (path.endsWith('/responses')) return 'openai-responses';
      if (path.endsWith('/messages') || path.endsWith('/anthropic') || path.endsWith('/anthropic/v1')) return 'anthropic';
      if (u.hostname === 'api.anthropic.com') return 'anthropic';
      if (/:generatecontent$/i.test(path)) return 'gemini';
      if (u.hostname === 'generativelanguage.googleapis.com' && !path.includes('/openai')) return 'gemini';
    } catch (_) {}
    return 'openai-chat';
  }
  function resolveConfig(config) {
    return { ...config, apiProtocol: apiProtocol(config) };
  }
  function endpoint(value, protocol) {
    const u = parseBaseUrl(value);
    const resolved = apiProtocol(value, protocol);
    const path = u.pathname.replace(/\/+$/, '');
    if (resolved === 'anthropic') {
      if (path.endsWith('/messages')) u.pathname = path;
      else if (path.endsWith('/v1')) u.pathname = path + '/messages';
      else u.pathname = path + '/v1/messages';
    } else if (resolved === 'openai-responses') {
      if (path.endsWith('/responses')) u.pathname = path;
      else if (path.endsWith('/v1')) u.pathname = path + '/responses';
      else u.pathname = path + '/v1/responses';
    } else if (resolved === 'gemini') {
      if (/:generatecontent$/i.test(path)) u.pathname = path;
      else if (/\/v1(?:beta)?$/i.test(path)) u.pathname = path;
      else u.pathname = path + '/v1beta';
    } else {
      u.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
    }
    return u;
  }
  function requestUrl(config) {
    const resolved = apiProtocol(config);
    const u = endpoint(config.endpoint, resolved);
    if (resolved !== 'gemini') return u;
    if (/:generatecontent$/i.test(u.pathname)) return u;
    const modelId = String(config.model || '').trim().replace(/^models\//, '');
    if (!modelId || /[\s/?#\\]/.test(modelId)) throw new Error('请输入有效的 Gemini 模型名称。');
    u.pathname = u.pathname.replace(/\/+$/, '') + '/models/' + encodeURIComponent(modelId) + ':generateContent';
    return u;
  }
  function modelsUrl(value, protocol) {
    const resolved = apiProtocol(value, protocol);
    const u = endpoint(value, resolved);
    if (resolved === 'anthropic') return u.href.replace(/\/messages$/, '/models');
    if (resolved === 'openai-responses') return u.href.replace(/\/responses$/, '/models');
    if (resolved === 'gemini') {
      if (/:generatecontent$/i.test(u.pathname)) {
        u.pathname = u.pathname.replace(/\/models\/[^/]+:generatecontent$/i, '/models');
        return u.href;
      }
      u.pathname = u.pathname.replace(/\/+$/, '') + '/models';
      return u.href;
    }
    return u.href.replace(/\/chat\/completions$/, '/models');
  }
  // Chrome match patterns use hostnames without ports; the actual fetch retains the port.
  function permissionOrigin(value, protocol) {
    const u = endpoint(value, protocol);
    return u.protocol + '//' + u.hostname + '/*';
  }
  function headers(config) {
    const resolved = apiProtocol(config);
    if (resolved === 'anthropic') {
      return {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(config?.apiKey ? { 'x-api-key': config.apiKey } : {})
      };
    }
    if (resolved === 'gemini') {
      return {
        'Content-Type': 'application/json',
        ...(config?.apiKey ? { 'x-goog-api-key': config.apiKey } : {})
      };
    }
    return {
      'Content-Type': 'application/json',
      ...(config?.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {})
    };
  }
  function thinkingModeFor(address, model, protocol) {
    const resolved = apiProtocol(address, protocol);
    const id = String(model || '').trim().toLowerCase();
    if (resolved === 'anthropic') return id ? 'anthropic' : null;
    if (resolved === 'gemini') return id ? 'gemini-native' : null;
    if (resolved === 'openai-responses') return id ? 'openai-responses' : null;
    let host = '';
    try { host = endpoint(address, resolved).hostname.toLowerCase(); } catch (_) { return null; }
    if (host === 'api.deepseek.com') {
      return ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(id) ? 'deepseek' : null;
    }
    if (host === 'dashscope.aliyuncs.com' || host === 'dashscope-intl.aliyuncs.com' || host === 'dashscope-us.aliyuncs.com' || host.endsWith('.maas.aliyuncs.com')) {
      return id ? 'qwen' : null;
    }
    if (host === 'api.openai.com') {
      return /^(?:o[1-9]|gpt-5|gpt-6)/.test(id) ? 'openai-reasoning' : null;
    }
    if (host === 'generativelanguage.googleapis.com') {
      return id ? 'gemini-reasoning' : null;
    }
    if (host === 'api.moonshot.cn' || host === 'api.moonshot.ai') {
      return /(?:^kimi-k3|^kimi-k2\.5|thinking)/.test(id) ? 'kimi-reasoning' : null;
    }
    if (host === 'open.bigmodel.cn') {
      return /^glm-(?:4\.[5-9]|[5-9])/.test(id) ? 'zhipu' : null;
    }
    if (host.endsWith('.volces.com')) {
      return id ? 'doubao' : null;
    }
    return null;
  }
  function supportsThinking(address, model, protocol) {
    return thinkingModeFor(address, model, protocol) !== null;
  }
  function usesMaxCompletionTokens(address, model, protocol) {
    if (apiProtocol(address, protocol) !== 'openai-chat') return false;
    try {
      const host = endpoint(address, protocol).hostname.toLowerCase();
      return host === 'api.openai.com' && /^(?:o[1-9]|gpt-5|gpt-6)/.test(String(model || '').trim().toLowerCase());
    } catch (_) { return false; }
  }
  const defaultMaxTokens = thinking => thinking ? 32768 : 8192;
  const normalizeThinkingEffort = value => ['low', 'medium', 'high'].includes(value) ? value : 'medium';
  function outputOptions(config) {
    const resolved = apiProtocol(config);
    const mode = thinkingModeFor(config.endpoint, config.model, resolved);
    const thinking = mode !== null && config.thinking === true;
    const effort = normalizeThinkingEffort(config.thinkingEffort);
    const max = config.maxTokens ?? defaultMaxTokens(thinking);
    if (!Number.isInteger(max) || max < 1 || max > 393216) throw new Error('输出上限须为 1–393216 的整数，请按模型支持范围设置。');
    if (resolved === 'openai-responses') {
      const out = { max_output_tokens: max };
      if (thinking) out.reasoning = { effort };
      return out;
    }
    if (resolved === 'gemini') {
      const out = { maxOutputTokens: max };
      if (thinking) {
        out.thinkingConfig = { includeThoughts: true, ...(effort === 'low' ? { thinkingBudget: 2048 } : effort === 'high' ? { thinkingBudget: 16384 } : {}) };
      }
      return out;
    }
    const tokenField = usesMaxCompletionTokens(config.endpoint, config.model, resolved) ? 'max_completion_tokens' : 'max_tokens';
    const out = { [tokenField]: max };
    if (mode === 'deepseek' || mode === 'doubao') {
      out.thinking = { type: thinking ? 'enabled' : 'disabled' };
    } else if (mode === 'zhipu') {
      if (thinking) out.thinking = { type: 'enabled' };
    } else if (mode === 'qwen') {
      out.enable_thinking = thinking;
      if (thinking && effort === 'low') out.thinking_budget = 2048;
      else if (thinking && effort === 'high') out.thinking_budget = 16384;
    } else if (mode === 'openai-reasoning' || mode === 'gemini-reasoning' || mode === 'kimi-reasoning') {
      if (thinking) out.reasoning_effort = effort;
    } else if (mode === 'anthropic') {
      if (thinking) {
        if (max <= 1024) throw Object.assign(new Error('Anthropic 开启思考时，输出上限须大于 1024。'), { code: 'THINKING_BUDGET' });
        const ratio = effort === 'low' ? 0.25 : effort === 'high' ? 0.75 : 0.5;
        const cap = effort === 'low' ? 4096 : effort === 'high' ? 24576 : 16384;
        const budget = Math.max(1024, Math.min(Math.floor(max * ratio), cap, max - 1));
        out.thinking = { type: 'enabled', budget_tokens: budget };
      }
    }
    return out;
  }
  function isThinkingEnabled(options) {
    return Boolean(
      options?.thinking?.type === 'enabled' ||
      options?.enable_thinking === true ||
      (typeof options?.reasoning_effort === 'string' && options.reasoning_effort !== 'none') ||
      (typeof options?.reasoning?.effort === 'string' && options.reasoning.effort !== 'none') ||
      options?.thinkingConfig?.includeThoughts === true
    );
  }
  const BALANCE_PROVIDERS = {
    'api.deepseek.com': u => ({ provider: 'deepseek', label: 'DeepSeek', url: `${u.origin}/user/balance` }),
    'api.moonshot.cn': u => ({ provider: 'moonshot', label: 'Kimi (Moonshot)', url: `${u.origin}/v1/users/me/balance` }),
    'api.moonshot.ai': u => ({ provider: 'moonshot', label: 'Kimi (Moonshot)', url: `${u.origin}/v1/users/me/balance` }),
    'api.siliconflow.cn': u => ({ provider: 'siliconflow', label: '硅基流动', url: `${u.origin}/v1/user/info` }),
    'api.siliconflow.com': u => ({ provider: 'siliconflow', label: '硅基流动', url: `${u.origin}/v1/user/info` }),
    'openrouter.ai': u => ({ provider: 'openrouter', label: 'OpenRouter', url: `${u.origin}/api/v1/key` }),
  };
  function balanceSpec(configOrAddress) {
    const raw = typeof configOrAddress === 'string' ? configOrAddress : configOrAddress?.endpoint;
    if (!raw || typeof raw !== 'string') return null;
    let u;
    try { u = parseBaseUrl(raw.trim()); } catch (_) { return null; }
    const builder = BALANCE_PROVIDERS[u.hostname.toLowerCase()];
    return builder ? builder(u) : null;
  }
  function parseNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const n = Number(value.trim());
      if (Number.isFinite(n)) return n;
    }
    return null;
  }
  function parseBalanceResponse(provider, payload) {
    if (!payload || typeof payload !== 'object') throw new Error('余额接口返回格式无效。');
    if (provider === 'deepseek') {
      const list = Array.isArray(payload.balance_infos) ? payload.balance_infos : [];
      const balances = list
        .map(item => ({
          currency: typeof item?.currency === 'string' && item.currency.trim() ? item.currency.trim().toUpperCase() : 'CNY',
          totalBalance: parseNumber(item?.total_balance),
          grantedBalance: parseNumber(item?.granted_balance),
          toppedUpBalance: parseNumber(item?.topped_up_balance),
        }))
        .filter(item => item.totalBalance !== null);
      if (!balances.length && typeof payload.is_available !== 'boolean') {
        throw new Error('DeepSeek 余额响应缺少 balance_infos 字段。');
      }
      const primary = balances.find(b => b.currency === 'CNY')
        || balances.find(b => b.totalBalance > 0)
        || balances[0]
        || { currency: 'CNY', totalBalance: 0, grantedBalance: null, toppedUpBalance: null };
      return {
        provider: 'deepseek',
        label: 'DeepSeek',
        available: typeof payload.is_available === 'boolean' ? payload.is_available : primary.totalBalance > 0,
        currency: primary.currency,
        totalBalance: primary.totalBalance,
        grantedBalance: primary.grantedBalance,
        toppedUpBalance: primary.toppedUpBalance,
        limit: null,
        used: null,
        balances,
      };
    }
    if (provider === 'moonshot') {
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const totalBalance = parseNumber(data.available_balance);
      if (totalBalance === null) throw new Error('Kimi 余额响应缺少 available_balance 字段。');
      const toppedUpBalance = parseNumber(data.cash_balance);
      const grantedBalance = parseNumber(data.voucher_balance);
      return {
        provider: 'moonshot',
        label: 'Kimi (Moonshot)',
        available: totalBalance > 0,
        currency: 'CNY',
        totalBalance,
        grantedBalance,
        toppedUpBalance,
        limit: null,
        used: null,
        balances: [{ currency: 'CNY', totalBalance, grantedBalance, toppedUpBalance }],
      };
    }
    if (provider === 'siliconflow') {
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const totalBalance = parseNumber(data.totalBalance ?? data.balance);
      if (totalBalance === null) throw new Error('硅基流动余额响应缺少 totalBalance 字段。');
      const grantedBalance = parseNumber(data.balance);
      const toppedUpBalance = parseNumber(data.chargeBalance);
      return {
        provider: 'siliconflow',
        label: '硅基流动',
        available: typeof data.status === 'string' ? data.status.toLowerCase() === 'normal' : totalBalance > 0,
        currency: 'CNY',
        totalBalance,
        grantedBalance,
        toppedUpBalance,
        limit: null,
        used: null,
        balances: [{ currency: 'CNY', totalBalance, grantedBalance, toppedUpBalance }],
      };
    }
    if (provider === 'openrouter') {
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const limit = parseNumber(data.limit);
      const limitRemaining = parseNumber(data.limit_remaining);
      const used = parseNumber(data.usage);
      if (limit === null && limitRemaining === null && used === null) {
        throw new Error('OpenRouter 响应缺少额度字段。');
      }
      const computedRemaining = limitRemaining !== null ? limitRemaining : (limit !== null && used !== null ? Math.max(0, limit - used) : null);
      return {
        provider: 'openrouter',
        label: 'OpenRouter',
        available: computedRemaining === null ? true : computedRemaining > 0,
        currency: 'USD',
        totalBalance: computedRemaining,
        grantedBalance: null,
        toppedUpBalance: null,
        limit,
        used,
        usageDaily: parseNumber(data.usage_daily),
        usageMonthly: parseNumber(data.usage_monthly),
        balances: computedRemaining !== null ? [{ currency: 'USD', totalBalance: computedRemaining, grantedBalance: null, toppedUpBalance: null }] : [],
      };
    }
    throw new Error('不支持的余额查询供应商。');
  }
  const MODEL_REFERENCE_PRICING = {
    'deepseek-flash': { currency: 'CNY', input: 2, output: 3, cacheRead: 0.2, cacheWrite: null },
    'deepseek-chat': { currency: 'CNY', input: 2, output: 3, cacheRead: 0.2, cacheWrite: null },
    'deepseek-reasoner': { currency: 'CNY', input: 2, output: 3, cacheRead: 0.2, cacheWrite: null },
    'deepseek-v3': { currency: 'CNY', input: 2, output: 8, cacheRead: 0.5, cacheWrite: null },
    'deepseek-v4-pro': { currency: 'CNY', input: 4, output: 12, cacheRead: 0.4, cacheWrite: null },
    'qwen-plus': { currency: 'CNY', input: 0.8, output: 2, cacheRead: 0.16, cacheWrite: null },
    'qwen-max': { currency: 'CNY', input: 2.4, output: 9.6, cacheRead: 0.48, cacheWrite: null },
    'qwen3-max': { currency: 'CNY', input: 2.4, output: 9.6, cacheRead: 0.48, cacheWrite: null },
    'qwen-turbo': { currency: 'CNY', input: 0.3, output: 0.6, cacheRead: 0.06, cacheWrite: null },
    'qwen-flash': { currency: 'CNY', input: 0.3, output: 0.6, cacheRead: 0.06, cacheWrite: null },
    'doubao-seed-1.8': { currency: 'CNY', input: 0.8, output: 2, cacheRead: 0.16, cacheWrite: null },
    'doubao-seed-1.6': { currency: 'CNY', input: 0.8, output: 2, cacheRead: 0.16, cacheWrite: null },
    'kimi-k3': { currency: 'CNY', input: 4, output: 16, cacheRead: 0.8, cacheWrite: null },
    'kimi-k2.5': { currency: 'CNY', input: 4, output: 16, cacheRead: 0.8, cacheWrite: null },
    'glm-5.3': { currency: 'CNY', input: 4, output: 16, cacheRead: 0.8, cacheWrite: null },
    'glm-4.7': { currency: 'CNY', input: 4, output: 16, cacheRead: 0.8, cacheWrite: null },
    'glm-5.3-flash': { currency: 'CNY', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    'glm-4.7-flash': { currency: 'CNY', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    'gpt-5.4': { currency: 'USD', input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: null },
    'gpt-5.4-mini': { currency: 'USD', input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: null },
    'gpt-4.1-mini': { currency: 'USD', input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: null },
    'o4-mini': { currency: 'USD', input: 1.1, output: 4.4, cacheRead: 0.275, cacheWrite: null },
    'gemini-2.5-flash': { currency: 'USD', input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: null },
    'gemini-3-flash': { currency: 'USD', input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: null },
    'gemini-2.5-pro': { currency: 'USD', input: 1.25, output: 10, cacheRead: 0.31, cacheWrite: null },
    'claude-sonnet-4-6': { currency: 'USD', input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    'claude-sonnet-4-5': { currency: 'USD', input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    'claude-opus-4-6': { currency: 'USD', input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
    'claude-opus-4-5': { currency: 'USD', input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
    'claude-haiku-4-5': { currency: 'USD', input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 }
  };
  function lookupReferencePricing(modelName, presetId = '', endpointAddress = '') {
    if (presetId === 'ollama' || presetId === 'lmstudio') {
      return { label: '本机模型（免费）', pricing: { currency: 'CNY', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    }
    const raw = String(modelName || '').trim().toLowerCase();
    if (!raw) return null;
    const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
    const candidates = [raw, tail, tail.replace(/\./g, '-')];
    for (const key of candidates) {
      if (Object.hasOwn(MODEL_REFERENCE_PRICING, key)) return { label: key, pricing: { ...MODEL_REFERENCE_PRICING[key] } };
    }
    const keys = Object.keys(MODEL_REFERENCE_PRICING).sort((a, b) => b.length - a.length);
    for (const cand of candidates) {
      const prefix = keys.find(k => cand.startsWith(k));
      if (prefix) return { label: prefix, pricing: { ...MODEL_REFERENCE_PRICING[prefix] } };
    }
    if (endpointAddress) {
      try {
        const host = new URL(String(endpointAddress).trim()).hostname.toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1') {
          return { label: '本机模型（免费）', pricing: { currency: 'CNY', input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
        }
      } catch (_) {}
    }
    return null;
  }
  const api = { apiProtocol, resolveConfig, endpoint, requestUrl, modelsUrl, permissionOrigin, headers, supportsThinking, thinkingModeFor, usesMaxCompletionTokens, defaultMaxTokens, normalizeThinkingEffort, outputOptions, isThinkingEnabled, balanceSpec, parseBalanceResponse, MODEL_REFERENCE_PRICING, lookupReferencePricing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MJModelEndpoint = api;
})(globalThis);
