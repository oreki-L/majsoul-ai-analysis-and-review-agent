(function (root) {
  'use strict';

  const ERROR_PERMISSION_REQUIRED = '尚未授予 GitHub 更新检查权限。';
  const ERROR_RATE_LIMITED = 'GitHub API 访问受限，请稍后再试或直接打开 Releases 页面查看。';
  const ERROR_TIMEOUT = '检查更新超时，请稍后再试或直接打开 Releases 页面查看。';
  const ERROR_RESPONSE_TOO_LARGE = '更新检查响应体积超出限制，请直接打开 Releases 页面查看。';
  const ERROR_INVALID_RESPONSE = '更新检查返回数据无效，请稍后再试或直接打开 Releases 页面查看。';
  const ERROR_FETCH_FAILED = '检查更新失败，请检查网络连接或直接打开 Releases 页面查看。';

  const DEFAULT_STATE = Object.freeze({
    autoCheck: false,
    lastCheckedAt: null,
    lastManualAt: null,
    etag: null,
    etagScope: null,
    latest: null,
    lastError: null,
    rateLimitedUntil: null,
  });

  function validTimestamp(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATE };
    return {
      autoCheck: raw.autoCheck === true,
      lastCheckedAt: validTimestamp(raw.lastCheckedAt),
      lastManualAt: validTimestamp(raw.lastManualAt),
      etag: typeof raw.etag === 'string' && raw.etag.trim() ? raw.etag.trim() : null,
      etagScope: typeof raw.etagScope === 'string' && raw.etagScope ? raw.etagScope : null,
      latest: raw.latest && typeof raw.latest === 'object' ? raw.latest : null,
      lastError: typeof raw.lastError === 'string' && raw.lastError ? raw.lastError : null,
      rateLimitedUntil: validTimestamp(raw.rateLimitedUntil),
    };
  }

  function readHeader(response, name) {
    const hdrs = response?.headers;
    if (!hdrs) return null;
    if (typeof hdrs.get === 'function') {
      const value = hdrs.get(name);
      return value == null ? null : String(value);
    }
    const targetName = name.toLowerCase();
    for (const key of Object.keys(hdrs)) {
      if (key.toLowerCase() === targetName) {
        const value = hdrs[key];
        return value == null ? null : String(value);
      }
    }
    return null;
  }

  function createTimeoutError() {
    const err = new Error('timeout');
    err.code = 'timeout';
    return err;
  }

  function create({
    storage,
    permissions,
    fetchRequest,
    currentVersion,
    profile = 'agent',
    target = 'chromium',
    clock = Date.now,
    checker = root.MJUpdateChecker,
  } = {}) {
    if (!checker || typeof checker.parseGithubRelease !== 'function' || typeof checker.compareVersions !== 'function') {
      throw new Error('MJUpdateChecker is required');
    }

    const version = String(currentVersion || '0.0.0');
    const normalizedProfile = String(profile || 'agent');
    const normalizedTarget = String(target || 'chromium');
    const scope = `${normalizedProfile}:${normalizedTarget}`;
    const storageKey = checker.STORAGE_KEY || 'updateCheckStateV1';
    const permissionOrigin = checker.API_PERMISSION_ORIGIN || 'https://api.github.com/*';
    const webPermissionOrigin = typeof checker.WEB_PERMISSION_ORIGIN === 'string' && checker.WEB_PERMISSION_ORIGIN
      ? checker.WEB_PERMISSION_ORIGIN
      : null;
    const canWebFallback = Boolean(
      webPermissionOrigin &&
      typeof checker.LATEST_WEB_URL === 'string' &&
      checker.LATEST_WEB_URL &&
      typeof checker.parseLatestRedirectUrl === 'function'
    );
    const permissionOrigins = canWebFallback
      ? [permissionOrigin, webPermissionOrigin]
      : [permissionOrigin];
    const autoIntervalMs = Number.isFinite(checker.AUTO_CHECK_INTERVAL_MS) ? checker.AUTO_CHECK_INTERVAL_MS : 86400000;
    const manualCooldownMs = Number.isFinite(checker.MANUAL_COOLDOWN_MS) ? checker.MANUAL_COOLDOWN_MS : 60000;
    const rateLimitFallbackMs = Number.isFinite(checker.RATE_LIMIT_FALLBACK_MS) ? checker.RATE_LIMIT_FALLBACK_MS : 900000;
    const requestTimeoutMs = Number.isFinite(checker.REQUEST_TIMEOUT_MS) && checker.REQUEST_TIMEOUT_MS > 0
      ? checker.REQUEST_TIMEOUT_MS
      : 10000;
    const maxResponseBytes = Number.isFinite(checker.MAX_RESPONSE_BYTES) && checker.MAX_RESPONSE_BYTES > 0
      ? checker.MAX_RESPONSE_BYTES
      : 262144;
    const encoder = new TextEncoder();

    let stateQueue = Promise.resolve();
    let inFlight = null;

    function nowMs() {
      const value = Number(clock());
      return Number.isFinite(value) ? value : Date.now();
    }

    function runSerialized(work) {
      const pending = stateQueue.then(work);
      stateQueue = pending.catch(() => {});
      return pending;
    }

    async function readStateRaw() {
      if (typeof storage?.get !== 'function') return { ...DEFAULT_STATE };
      const stored = await storage.get(storageKey);
      return normalizeState(stored?.[storageKey]);
    }

    async function writeStateRaw(state) {
      if (typeof storage?.set !== 'function') return;
      await storage.set({ [storageKey]: state });
    }

    function readState() {
      return runSerialized(() => readStateRaw());
    }

    function mutateState(updater) {
      return runSerialized(async () => {
        const prev = await readStateRaw();
        const next = normalizeState(await updater(prev));
        await writeStateRaw(next);
        return next;
      });
    }

    async function hasOriginPermission(origin) {
      if (!origin || typeof permissions?.contains !== 'function') return false;
      try {
        return (await permissions.contains({ origins: [origin] })) === true;
      } catch (_) {
        return false;
      }
    }

    async function hasApiPermission() {
      return hasOriginPermission(permissionOrigin);
    }

    async function hasWebPermission() {
      return canWebFallback ? hasOriginPermission(webPermissionOrigin) : false;
    }

    async function hasAnyPermission() {
      if (await hasApiPermission()) return true;
      return hasWebPermission();
    }

    function resolveLatest(state) {
      if (!state.latest || state.etagScope !== scope) return null;
      let hasUpdate = false;
      if (typeof state.latest.latestVersion === 'string' && state.latest.latestVersion) {
        try {
          hasUpdate = checker.compareVersions(state.latest.latestVersion, version) > 0;
        } catch (_) {
          hasUpdate = false;
        }
      }
      return {
        ...state.latest,
        currentVersion: version,
        hasUpdate,
      };
    }

    function buildStatus(state, hasPermission) {
      return {
        ok: true,
        currentVersion: version,
        profile: normalizedProfile,
        target: normalizedTarget,
        autoCheck: state.autoCheck === true,
        hasPermission: hasPermission === true,
        lastCheckedAt: state.lastCheckedAt,
        latest: resolveLatest(state),
        lastError: state.lastError,
        rateLimitedUntil: state.rateLimitedUntil,
        releasesPageUrl: checker.RELEASES_PAGE_URL,
        permissionOrigin,
        ...(canWebFallback ? { permissionOrigins } : {}),
      };
    }

    async function status() {
      const state = await readState();
      const hasPermission = await hasAnyPermission();
      return buildStatus(state, hasPermission);
    }

    async function configure({ autoCheck } = {}) {
      const nextAutoCheck = autoCheck === true;
      const state = await mutateState(prev => ({
        ...prev,
        autoCheck: nextAutoCheck,
      }));
      const hasPermission = await hasAnyPermission();
      return buildStatus(state, hasPermission);
    }

    function parseRateLimitUntil(response, now) {
      const raw = readHeader(response, 'x-ratelimit-reset');
      if (raw !== null && /^\s*\d+(?:\.\d+)?\s*$/.test(raw)) {
        const seconds = Number(raw.trim());
        if (Number.isFinite(seconds) && seconds > 0) {
          const untilMs = Math.floor(seconds * 1000);
          if (untilMs > now) return untilMs;
        }
      }
      return now + rateLimitFallbackMs;
    }

    async function recordFailure(code, error, extra = null) {
      const nextState = await mutateState(prev => ({
        ...prev,
        ...(extra || {}),
        lastError: error,
      }));
      const hasPermission = await hasAnyPermission();
      return {
        ...buildStatus(nextState, hasPermission),
        ok: false,
        code,
        error,
      };
    }

    async function executeRequest(headers) {
      if (typeof fetchRequest !== 'function') {
        throw new Error('fetch_unavailable');
      }
      const controller = new AbortController();
      let timer = null;
      let timedOut = false;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(createTimeoutError());
        }, requestTimeoutMs);
      });
      timeoutPromise.catch(() => {});

      try {
        const reqPromise = Promise.resolve().then(() => fetchRequest(checker.LATEST_API_URL, {
          method: 'GET',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          headers,
          signal: controller.signal,
        }));
        reqPromise.catch(() => {});

        const response = await Promise.race([reqPromise, timeoutPromise]);
        if (!response || typeof response.status !== 'number') {
          return { kind: 'invalid', error: ERROR_INVALID_RESPONSE };
        }

        if (response.status !== 200) {
          return { kind: 'response', response, text: null };
        }

        const contentLengthRaw = readHeader(response, 'content-length');
        if (contentLengthRaw !== null) {
          const declaredBytes = Number(contentLengthRaw.trim());
          if (Number.isFinite(declaredBytes) && declaredBytes > maxResponseBytes) {
            if (typeof response.body?.cancel === 'function') {
              Promise.resolve(response.body.cancel()).catch(() => {});
            }
            return { kind: 'invalid', error: ERROR_RESPONSE_TOO_LARGE };
          }
        }

        if (typeof response.text !== 'function') {
          return { kind: 'invalid', error: ERROR_INVALID_RESPONSE };
        }

        const textPromise = Promise.resolve().then(() => response.text());
        textPromise.catch(() => {});
        const text = await Promise.race([textPromise, timeoutPromise]);
        if (typeof text !== 'string') {
          return { kind: 'invalid', error: ERROR_INVALID_RESPONSE };
        }
        if (encoder.encode(text).byteLength > maxResponseBytes) {
          return { kind: 'invalid', error: ERROR_RESPONSE_TOO_LARGE };
        }
        return { kind: 'response', response, text };
      } catch (err) {
        if (timedOut || err?.code === 'timeout' || err?.name === 'AbortError' || controller.signal.aborted) {
          return { kind: 'timeout' };
        }
        return { kind: 'failed' };
      } finally {
        clearTimeout(timer);
      }
    }

    async function executeWebFallback() {
      if (!canWebFallback || typeof fetchRequest !== 'function') return null;
      if (!(await hasWebPermission())) return null;
      const controller = new AbortController();
      let timer = null;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(createTimeoutError());
        }, requestTimeoutMs);
      });
      timeoutPromise.catch(() => {});

      try {
        const reqPromise = Promise.resolve().then(() => fetchRequest(checker.LATEST_WEB_URL, {
          method: 'HEAD',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'follow',
          signal: controller.signal,
        }));
        reqPromise.catch(() => {});

        const response = await Promise.race([reqPromise, timeoutPromise]);
        if (!response || response.status !== 200 || typeof response.url !== 'string' || !response.url) {
          return null;
        }
        return checker.parseLatestRedirectUrl(response.url, {
          currentVersion: version,
          profile: normalizedProfile,
          target: normalizedTarget,
        });
      } catch (_) {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }

    async function saveWebFallback(parsed, { manual, rateLimitedUntil = undefined }) {
      const now = nowMs();
      const nextState = await mutateState(prev => {
        const keepPrevDetails = Boolean(
          prev.latest &&
          prev.etagScope === scope &&
          prev.latest.latestVersion === parsed.latestVersion
        );
        const merged = keepPrevDetails
          ? {
              ...prev.latest,
              ...parsed,
              title: prev.latest.title || parsed.title,
              publishedAt: prev.latest.publishedAt || parsed.publishedAt,
              notes: prev.latest.notes || parsed.notes,
              asset: prev.latest.asset || parsed.asset,
              checksumAsset: prev.latest.checksumAsset || parsed.checksumAsset,
              runtimeAsset: prev.latest.runtimeAsset || parsed.runtimeAsset,
            }
          : parsed;
        return {
          ...prev,
          etagScope: scope,
          latest: merged,
          lastCheckedAt: now,
          lastManualAt: manual ? now : prev.lastManualAt,
          lastError: null,
          ...(rateLimitedUntil !== undefined ? { rateLimitedUntil } : {}),
        };
      });
      const hasPermission = await hasAnyPermission();
      return {
        ...buildStatus(nextState, hasPermission),
        ok: true,
        fallback: 'web',
      };
    }

    async function performRequest(initialState, { manual, preferWeb = false }) {
      if (preferWeb) {
        const parsedWeb = await executeWebFallback();
        if (parsedWeb) {
          return saveWebFallback(parsedWeb, { manual });
        }
        if (!(await hasApiPermission())) {
          return recordFailure('fetch_failed', ERROR_FETCH_FAILED);
        }
        if (initialState.rateLimitedUntil !== null && initialState.rateLimitedUntil > nowMs()) {
          return recordFailure('rate_limited', ERROR_RATE_LIMITED);
        }
      }
      const attempt = async (useEtag, canRetryOn304) => {
        const headers = {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        };
        if (useEtag && initialState.etag && initialState.etagScope === scope && initialState.latest) {
          headers['If-None-Match'] = initialState.etag;
        }

        const outcome = await executeRequest(headers);
        if (outcome.kind === 'timeout') {
          return recordFailure('timeout', ERROR_TIMEOUT);
        }
        if (outcome.kind === 'invalid') {
          return recordFailure('invalid_response', outcome.error || ERROR_INVALID_RESPONSE);
        }
        if (outcome.kind === 'failed') {
          return recordFailure('fetch_failed', ERROR_FETCH_FAILED);
        }

        const { response, text } = outcome;
        const now = nowMs();

        if (response.status === 304) {
          const freshState = await readState();
          if (freshState.latest && freshState.etagScope === scope) {
            const responseEtag = readHeader(response, 'etag');
            const nextState = await mutateState(prev => ({
              ...prev,
              etag: responseEtag && responseEtag.trim() ? responseEtag.trim() : prev.etag,
              lastCheckedAt: now,
              lastManualAt: manual ? now : prev.lastManualAt,
              lastError: null,
              rateLimitedUntil: null,
            }));
            const hasPermission = await hasAnyPermission();
            return {
              ...buildStatus(nextState, hasPermission),
              ok: true,
              notModified: true,
            };
          }
          if (canRetryOn304) {
            return attempt(false, false);
          }
          return recordFailure('invalid_response', ERROR_INVALID_RESPONSE);
        }

        const remaining = readHeader(response, 'x-ratelimit-remaining');
        if (response.status === 429 || (response.status === 403 && remaining !== null && remaining.trim() === '0')) {
          const rateLimitedUntil = parseRateLimitUntil(response, now);
          const parsedWeb = await executeWebFallback();
          if (parsedWeb) {
            return saveWebFallback(parsedWeb, { manual, rateLimitedUntil });
          }
          return recordFailure('rate_limited', ERROR_RATE_LIMITED, { rateLimitedUntil });
        }

        if (response.status !== 200) {
          return recordFailure('fetch_failed', ERROR_FETCH_FAILED);
        }

        let payload;
        try {
          payload = JSON.parse(text);
        } catch (_) {
          return recordFailure('invalid_response', ERROR_INVALID_RESPONSE);
        }

        let parsed;
        try {
          parsed = checker.parseGithubRelease(payload, {
            currentVersion: version,
            profile: normalizedProfile,
            target: normalizedTarget,
          });
        } catch (_) {
          return recordFailure('invalid_response', ERROR_INVALID_RESPONSE);
        }

        if (!parsed || typeof parsed !== 'object') {
          return recordFailure('invalid_response', ERROR_INVALID_RESPONSE);
        }

        const responseEtag = readHeader(response, 'etag');
        const nextState = await mutateState(prev => ({
          ...prev,
          etag: responseEtag && responseEtag.trim() ? responseEtag.trim() : null,
          etagScope: scope,
          latest: parsed,
          lastCheckedAt: now,
          lastManualAt: manual ? now : prev.lastManualAt,
          lastError: null,
          rateLimitedUntil: null,
        }));
        const hasPermission = await hasAnyPermission();
        return {
          ...buildStatus(nextState, hasPermission),
          ok: true,
        };
      };

      return attempt(true, true);
    }

    function startRequest(state, { manual, preferWeb = false }) {
      if (inFlight) return inFlight;
      const promise = performRequest(state, { manual, preferWeb }).finally(() => {
        if (inFlight === promise) inFlight = null;
      });
      inFlight = promise;
      return promise;
    }

    async function check({ manual = false, force = false } = {}) {
      const state = await readState();
      const now = nowMs();
      const apiAllowed = await hasApiPermission();
      const webAllowed = await hasWebPermission();
      const hasPermission = apiAllowed || webAllowed;
      const apiRateLimited = state.rateLimitedUntil !== null && state.rateLimitedUntil > now;

      if (!manual) {
        if (state.autoCheck !== true) {
          return { ...buildStatus(state, hasPermission), ok: true, skipped: 'disabled' };
        }
        if (state.lastCheckedAt !== null && (now - state.lastCheckedAt) < autoIntervalMs) {
          return { ...buildStatus(state, hasPermission), ok: true, skipped: 'fresh' };
        }
        if (apiRateLimited && !webAllowed) {
          return { ...buildStatus(state, hasPermission), ok: true, skipped: 'rate_limited' };
        }
      } else {
        const hasValidLatest = Boolean(state.latest && state.etagScope === scope);
        if (!force && state.lastManualAt !== null && (now - state.lastManualAt) < manualCooldownMs && hasValidLatest && !state.lastError) {
          return { ...buildStatus(state, hasPermission), ok: true, cached: true };
        }
        if (!force && apiRateLimited && !webAllowed) {
          return {
            ...buildStatus(state, hasPermission),
            ok: false,
            code: 'rate_limited',
            error: ERROR_RATE_LIMITED,
          };
        }
      }

      if (!hasPermission) {
        return {
          ...buildStatus(state, false),
          ok: false,
          code: 'permission_required',
          error: ERROR_PERMISSION_REQUIRED,
        };
      }

      return startRequest(state, { manual, preferWeb: !apiAllowed || (apiRateLimited && !force) });
    }

    function maybeAutoCheck() {
      return Promise.resolve()
        .then(() => check({ manual: false }))
        .catch(() => ({
          ok: false,
          code: 'fetch_failed',
          error: ERROR_FETCH_FAILED,
          currentVersion: version,
          profile: normalizedProfile,
          target: normalizedTarget,
          autoCheck: false,
          hasPermission: false,
          lastCheckedAt: null,
          latest: null,
          lastError: ERROR_FETCH_FAILED,
          rateLimitedUntil: null,
          releasesPageUrl: checker.RELEASES_PAGE_URL,
          permissionOrigin,
        }));
    }

    return Object.freeze({
      status,
      configure,
      check,
      maybeAutoCheck,
    });
  }

  const api = Object.freeze({ create });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MJUpdateWorker = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
