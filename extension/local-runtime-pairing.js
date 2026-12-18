(function (root) {
  'use strict';
  const base = 'http://127.0.0.1:17343';
  const ports = { 'mortal-s42-onnx': 17346, 'mortal-s42': 17342, 'yuchen-582500': 17344, 'akagi-v3-native': 17345, 'akagi-v3-native-3p': 17347, 'hakugin-v8-3p-replay': 17348 };
  function apply(state, result, profile) {
    if (result?.format !== 'local-analysis-pair-v1' || result.profile !== profile || !ports[profile] || result.endpoint !== `http://127.0.0.1:${ports[profile]}/analyze` || typeof result.apiKey !== 'string' || result.apiKey.length < 16 || result.apiKey.length > 4096 || /[\r\n]/.test(result.apiKey)) throw new Error('运行包返回的模型或凭据不匹配。');
    const chosen = state.engineProfiles.profiles.find(p => p.id === profile);
    if (!chosen) throw new Error('请选择运行包支持的模型。');
    const config = { ...chosen.config, provider: 'mjai', model: 'mjai', engineProfile: profile, endpoint: result.endpoint, apiKey: result.apiKey, enabled: false };
    return { ...state, engineProfiles: { ...state.engineProfiles, activeId: profile, profiles: state.engineProfiles.profiles.map(p => p.id === profile ? { ...p, config } : p) }, drafts: { ...state.drafts, mjai: config } };
  }
  function randomHex(crypto) {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
  }
  function isTransientNetworkError(error) {
    return Boolean(error && error.name !== 'AbortError' && !error.status && (error.message === 'Failed to fetch' || error.name === 'TypeError'));
  }
  function waitAbortable(ms, signal, wait) {
    if (!signal) return wait(ms);
    if (signal.aborted) return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      signal.addEventListener?.('abort', onAbort, { once: true });
      Promise.resolve(wait(ms)).then(value => {
        signal.removeEventListener?.('abort', onAbort);
        resolve(value);
      }, err => {
        signal.removeEventListener?.('abort', onAbort);
        reject(err);
      });
    });
  }
  async function connect(profile, { signal, fetcher = root.fetch.bind(root), crypto = root.crypto, wait = ms => new Promise(r => setTimeout(r, ms)), notify = () => {}, onWaiting = () => {}, connectRetries = 10, connectRetryMs = 700 } = {}) {
    if (!ports[profile]) throw new Error('请先选择运行包支持的模型；自备服务请使用手动配置。');
    const nonce = randomHex(crypto);
    async function post(path, body) {
      const response = await fetcher(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Pair': '1' }, body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
      if (!response.ok) throw new Error('连接已过期或被拒绝，请重新连接。');
      return response.json();
    }
    let request;
    for (let attempt = 0; ; attempt++) {
      try {
        request = await post('/pair/request', { nonce, profile });
        break;
      } catch (error) {
        if (signal?.aborted || !isTransientNetworkError(error) || attempt >= connectRetries) throw error;
        if (attempt === 0) onWaiting({ attempt: 1, maxRetries: connectRetries });
        await waitAbortable(connectRetryMs, signal, wait);
        if (signal?.aborted) throw new Error('连接已取消。');
      }
    }
    if (!/^[a-f0-9]{64}$/.test(request.id || '')) throw new Error('运行包协议不匹配。');
    notify({ preparing: false, stage: null });
    let idleWaits = 0, prepareWaits = 0, networkErrors = 0;
    while (idleWaits < 120 && prepareWaits < 1800) {
      if (signal?.aborted) throw new Error('连接已取消。');
      let result;
      try {
        result = await post('/pair/claim', { id: request.id, nonce });
        networkErrors = 0;
      } catch (error) {
        if (signal?.aborted || !isTransientNetworkError(error) || ++networkErrors > 5) throw error;
        await waitAbortable(1000, signal, wait);
        continue;
      }
      if (result.pending !== true) return result;
      if (result.preparing === true) {
        prepareWaits++;
        notify({ preparing: true, stage: typeof result.stage === 'string' ? result.stage : null });
      } else {
        idleWaits++;
      }
      await waitAbortable(1000, signal, wait);
    }
    throw new Error('连接已过期，请重新连接。');
  }
  async function requestManage({ signal, fetcher = root.fetch.bind(root), crypto = root.crypto, wait = ms => new Promise(r => setTimeout(r, ms)), notify = () => {}, onWaiting = () => {}, connectRetries = 10, connectRetryMs = 700 } = {}) {
    const nonce = randomHex(crypto);
    async function post(path, body) {
      const response = await fetcher(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Pair': '1' }, body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
      let data = null; try { data = await response.json(); } catch (_) {}
      if (response.status === 404) throw Object.assign(new Error('当前本机运行包版本较旧，暂不支持在设置页内接管管理；请更新运行包，或点击「打开独立管理页」使用。'), { code: 'MANAGE_UNSUPPORTED', status: 404 });
      if (!response.ok) throw Object.assign(new Error('管理授权已过期或被拒绝，请重试。'), { code: data?.error || ('HTTP_' + response.status), status: response.status });
      return data;
    }
    let request;
    for (let attempt = 0; ; attempt++) {
      try {
        request = await post('/pair/manage/request', { nonce });
        break;
      } catch (error) {
        if (signal?.aborted || !isTransientNetworkError(error) || attempt >= connectRetries) throw error;
        if (attempt === 0) onWaiting({ attempt: 1, maxRetries: connectRetries });
        await waitAbortable(connectRetryMs, signal, wait);
        if (signal?.aborted) throw new Error('授权已取消。');
      }
    }
    if (!/^[a-f0-9]{64}$/.test(request?.id || '')) throw new Error('运行包协议不匹配。');
    notify({ pending: true, id: request.id });
    let networkErrors = 0;
    for (let waits = 0; waits < 120; waits++) {
      if (signal?.aborted) throw new Error('授权已取消。');
      let result;
      try {
        result = await post('/pair/manage/claim', { id: request.id, nonce });
        networkErrors = 0;
      } catch (error) {
        if (signal?.aborted || !isTransientNetworkError(error) || ++networkErrors > 5) throw error;
        await waitAbortable(1000, signal, wait);
        continue;
      }
      if (result?.pending !== true) {
        if (result?.format !== 'local-manager-session-v1' || !/^[a-f0-9]{64}$/.test(result.token || '')) throw new Error('运行包返回的管理会话无效。');
        return result;
      }
      await waitAbortable(1000, signal, wait);
    }
    throw new Error('管理授权超时，请重新发起。');
  }
  async function exchangeManageToken(managementToken, { signal, fetcher = root.fetch.bind(root) } = {}) {
    const token = typeof managementToken === 'string' ? managementToken.trim() : '';
    if (!token || token.length < 16 || token.length > 4096 || /[\r\n]/.test(token)) {
      throw Object.assign(new Error('请粘贴 start.cmd 终端显示的完整管理 Token。'), { code: 'INVALID_MANAGEMENT_TOKEN', status: 400 });
    }
    const timeout = AbortSignal.timeout(8000);
    const response = await fetcher(base + '/pair/manage/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Local-Pair': '1' },
      body: JSON.stringify({ token }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    let data = null; try { data = await response.json(); } catch (_) {}
    if (response.status === 404) {
      throw Object.assign(new Error('当前本机运行包版本较旧，暂不支持页内粘贴管理 Token；请点「连接并管理模型」前往本机确认页授权，或更新运行包。'), { code: 'MANAGE_EXCHANGE_UNSUPPORTED', status: 404 });
    }
    if (response.status === 401 || data?.error === 'INVALID_MANAGEMENT_TOKEN') {
      throw Object.assign(new Error('管理 Token 无效或运行包已重启，请复制当前 start.cmd 终端显示的最新管理 Token。'), { code: 'INVALID_MANAGEMENT_TOKEN', status: 401 });
    }
    if (!response.ok) {
      throw Object.assign(new Error('本机管理授权失败：' + (data?.error || 'HTTP ' + response.status)), { code: data?.error || ('HTTP_' + response.status), status: response.status });
    }
    if (data?.format !== 'local-manager-session-v1' || !/^[a-f0-9]{64}$/.test(data.token || '')) {
      throw new Error('运行包返回的管理会话无效。');
    }
    return data;
  }
  async function managerRequest(token, path, { method = 'GET', body, signal, fetcher = root.fetch.bind(root) } = {}) {
    if (typeof token !== 'string' || !token) throw Object.assign(new Error('尚未接管本机管理。'), { code: 'UNAUTHORIZED', status: 401 });
    const timeout = AbortSignal.timeout(8000);
    const response = await fetcher(base + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'X-Manager-Request': '1', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    let data = null; try { data = await response.json(); } catch (_) {}
    if (!response.ok) throw Object.assign(new Error('操作未完成：' + (data?.error || 'HTTP ' + response.status)), { code: data?.error || ('HTTP_' + response.status), status: response.status });
    if (path === '/api/ext/disconnect') {
      if (data?.ok !== true) throw new Error('本机管理授权撤销未得到确认。');
      return data;
    }
    if (data?.format !== 'local-model-manager-v1' || !Array.isArray(data.models)) throw new Error('管理服务协议不匹配，请核对运行包版本。');
    return data;
  }
  async function disconnectManage(token, options = {}) {
    return managerRequest(token, '/api/ext/disconnect', { ...options, method: 'POST', body: {} });
  }
  function createManagerSession() {
    let refresh = null;
    let failures = 0;
    let state = 'checking';
    function cancel() {
      const pending = refresh;
      refresh = null;
      pending?.abort();
    }
    return {
      get state() { return state; },
      get refreshing() { return refresh !== null; },
      begin() {
        if (refresh) return null;
        refresh = new AbortController();
        return refresh.signal;
      },
      owns(signal) { return refresh?.signal === signal; },
      finish(signal) { if (refresh?.signal === signal) refresh = null; },
      cancel,
      reset() { cancel(); failures = 0; state = 'checking'; },
      connected() { failures = 0; state = 'connected'; },
      unavailable() { failures = Math.min(failures + 1, 5); state = 'reconnecting'; },
      retryDelay() { return failures ? Math.min(30000, 2500 * 2 ** (failures - 1)) : 0; }
    };
  }
  const api = { connect, apply, requestManage, exchangeManageToken, managerRequest, disconnectManage, createManagerSession, supports: profile => Object.hasOwn(ports, profile) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MJLocalRuntimePairing = api;
})(globalThis);
