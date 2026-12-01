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
  const api = { apiProtocol, resolveConfig, endpoint, requestUrl, modelsUrl, permissionOrigin, headers, supportsThinking, thinkingModeFor, usesMaxCompletionTokens, defaultMaxTokens, normalizeThinkingEffort, outputOptions, isThinkingEnabled };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MJModelEndpoint = api;
})(globalThis);
