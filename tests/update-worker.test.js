'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const UpdateWorker = require('../extension/update-worker.js');

function createStubChecker(overrides = {}) {
  function parseSemver(v) {
    const clean = String(v || '').trim().replace(/^v/i, '').split('-')[0];
    const parts = clean.split('.').map(n => Number.parseInt(n, 10) || 0);
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  }
  function compareVersions(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    for (let i = 0; i < 3; i++) {
      if (pa[i] > pb[i]) return 1;
      if (pa[i] < pb[i]) return -1;
    }
    return 0;
  }
  return {
    LATEST_API_URL: 'https://api.github.com/repos/example/majsoul-agent/releases/latest',
    RELEASES_PAGE_URL: 'https://github.com/example/majsoul-agent/releases',
    API_PERMISSION_ORIGIN: 'https://api.github.com/*',
    AUTO_CHECK_INTERVAL_MS: 86400000,
    MANUAL_COOLDOWN_MS: 60000,
    RATE_LIMIT_FALLBACK_MS: 900000,
    REQUEST_TIMEOUT_MS: 10000,
    MAX_RESPONSE_BYTES: 262144,
    STORAGE_KEY: 'updateCheckStateV1',
    compareVersions,
    parseGithubRelease(payload, { currentVersion, profile, target }) {
      if (!payload || typeof payload !== 'object' || typeof payload.tag_name !== 'string') {
        throw new Error('invalid release payload');
      }
      const latestVersion = payload.tag_name.replace(/^v/i, '');
      return {
        hasUpdate: compareVersions(latestVersion, currentVersion) > 0,
        currentVersion,
        latestVersion,
        tagName: payload.tag_name,
        title: payload.name || payload.tag_name,
        publishedAt: payload.published_at || null,
        releaseUrl: payload.html_url || 'https://github.com/example/majsoul-agent/releases',
        notes: payload.body || '',
        asset: { name: `${profile}-${target}-${latestVersion}.zip`, url: `https://github.com/example/majsoul-agent/releases/download/${payload.tag_name}/${profile}-${target}.zip` },
        checksumAsset: null,
        runtimeAsset: null,
      };
    },
    ...overrides,
  };
}

function createMemoryStorage(initial = {}) {
  const store = structuredClone(initial);
  return {
    store,
    async get(key) {
      const keys = Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) {
        if (Object.hasOwn(store, k)) out[k] = structuredClone(store[k]);
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store[k] = structuredClone(v);
      }
    },
  };
}

function createResponse({ status = 200, headers = {}, body = '' } = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    status,
    headers: {
      get(name) {
        const key = String(name).toLowerCase();
        return headerMap.has(key) ? headerMap.get(key) : null;
      },
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function createHarness(options = {}) {
  let now = options.now ?? 1_700_000_000_000;
  let granted = options.granted ?? true;
  const requests = [];
  const storage = options.storage || createMemoryStorage(options.initialStorage);
  const checker = options.checker || createStubChecker(options.checkerOverrides);
  const permissions = options.permissions || {
    async contains(query) {
      return granted && Array.isArray(query?.origins) && query.origins.includes(checker.API_PERMISSION_ORIGIN);
    },
  };
  const fetchRequest = options.fetchRequest || (async (url, init) => {
    requests.push({ url, init });
    return createResponse({
      status: 200,
      headers: { etag: '"etag-v0170"' },
      body: {
        tag_name: 'v0.17.0',
        name: 'Release 0.17.0',
        published_at: '2026-11-28T00:00:00Z',
        html_url: 'https://github.com/example/majsoul-agent/releases/tag/v0.17.0',
        body: 'Bug fixes',
      },
    });
  });

  const worker = UpdateWorker.create({
    storage,
    permissions,
    fetchRequest,
    currentVersion: options.currentVersion ?? '0.16.18',
    profile: options.profile ?? 'agent',
    target: options.target ?? 'chromium',
    clock: () => now,
    checker,
  });

  return {
    worker,
    storage,
    checker,
    requests,
    setNow(next) { now = next; },
    advance(ms) { now += ms; },
    setGranted(next) { granted = next; },
  };
}

test('default autoCheck is false and maybeAutoCheck sends no requests', async () => {
  const { worker, requests } = createHarness();
  const initial = await worker.status();
  assert.equal(initial.ok, true);
  assert.equal(initial.autoCheck, false);
  assert.equal(initial.hasPermission, true);
  assert.equal(initial.latest, null);

  const result = await worker.maybeAutoCheck();
  assert.equal(result.ok, true);
  assert.equal(result.skipped, 'disabled');
  assert.equal(requests.length, 0);
});

test('denies requests and returns permission_required without writing lastError when permission is not granted', async () => {
  const { worker, storage, requests } = createHarness({ granted: false });

  const manualRes = await worker.check({ manual: true });
  assert.equal(manualRes.ok, false);
  assert.equal(manualRes.code, 'permission_required');
  assert.equal(manualRes.hasPermission, false);
  assert.equal(manualRes.lastError, null);
  assert.equal(requests.length, 0);

  await worker.configure({ autoCheck: true });
  const autoRes = await worker.check({ manual: false });
  assert.equal(autoRes.ok, false);
  assert.equal(autoRes.code, 'permission_required');
  assert.equal(autoRes.lastError, null);
  assert.equal(storage.store.updateCheckStateV1.lastError, null);
  assert.equal(requests.length, 0);
});

test('caches etag and latest on 200, then sends If-None-Match and reuses cache on 304', async () => {
  const calls = [];
  const { worker, advance } = createHarness({
    fetchRequest: async (url, init) => {
      calls.push({ url, init });
      if (calls.length === 1) {
        return createResponse({
          status: 200,
          headers: { etag: 'W/"rel-0170"' },
          body: {
            tag_name: 'v0.17.0',
            name: 'Release 0.17.0',
            published_at: '2026-11-28T00:00:00Z',
            html_url: 'https://github.com/example/majsoul-agent/releases/tag/v0.17.0',
            body: 'Notes',
          },
        });
      }
      return createResponse({ status: 304 });
    },
  });

  const first = await worker.check({ manual: true });
  assert.equal(first.ok, true);
  assert.equal(first.latest.latestVersion, '0.17.0');
  assert.equal(first.latest.hasUpdate, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
  assert.equal(calls[0].init.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(calls[0].init.headers['If-None-Match'], undefined);

  // Within manual cooldown returns cached without calling fetchRequest
  advance(30_000);
  const cached = await worker.check({ manual: true });
  assert.equal(cached.ok, true);
  assert.equal(cached.cached, true);
  assert.equal(calls.length, 1);

  // After manual cooldown sends If-None-Match and handles 304
  advance(35_000);
  const second = await worker.check({ manual: true });
  assert.equal(second.ok, true);
  assert.equal(second.notModified, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers['If-None-Match'], 'W/"rel-0170"');
  assert.equal(second.latest.latestVersion, '0.17.0');
  assert.equal(second.latest.hasUpdate, true);
  assert.ok(second.lastCheckedAt > first.lastCheckedAt);
});

test('recomputes hasUpdate to false after currentVersion is upgraded and isolates etagScope', async () => {
  const storage = createMemoryStorage();
  const checker = createStubChecker();
  const firstHarness = createHarness({ storage, checker, currentVersion: '0.16.18', profile: 'agent', target: 'chromium' });
  const checked = await firstHarness.worker.check({ manual: true });
  assert.equal(checked.latest.hasUpdate, true);

  // Same scope, upgraded version
  const upgraded = createHarness({ storage, checker, currentVersion: '0.17.0', profile: 'agent', target: 'chromium' });
  const st = await upgraded.worker.status();
  assert.equal(st.latest.latestVersion, '0.17.0');
  assert.equal(st.latest.currentVersion, '0.17.0');
  assert.equal(st.latest.hasUpdate, false);

  // Different profile/target scope does not reuse old latest or etag
  const diffScopeCalls = [];
  const diffScope = createHarness({
    storage,
    checker,
    currentVersion: '0.16.18',
    profile: 'collector',
    target: 'firefox',
    fetchRequest: async (url, init) => {
      diffScopeCalls.push({ url, init });
      return createResponse({ status: 200, headers: { etag: '"collector-etag"' }, body: { tag_name: 'v0.17.0' } });
    },
  });
  assert.equal((await diffScope.worker.status()).latest, null);
  await diffScope.worker.check({ manual: true });
  assert.equal(diffScopeCalls.length, 1);
  assert.equal(diffScopeCalls[0].init.headers['If-None-Match'], undefined);
});

test('handles 403 x-ratelimit-remaining: 0 and 429 rate limits and respects cooldown', async () => {
  const baseNow = 1_700_000_000_000;
  const resetSeconds = Math.floor((baseNow + 120_000) / 1000);
  let callCount = 0;

  const h403 = createHarness({
    now: baseNow,
    fetchRequest: async () => {
      callCount++;
      return createResponse({
        status: 403,
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(resetSeconds),
        },
        body: 'API rate limit exceeded secret-stack',
      });
    },
  });

  const res403 = await h403.worker.check({ manual: true });
  assert.equal(res403.ok, false);
  assert.equal(res403.code, 'rate_limited');
  assert.equal(res403.rateLimitedUntil, resetSeconds * 1000);
  assert.ok(!res403.error.includes('secret-stack'));
  assert.equal(callCount, 1);

  // During rate limit window, manual check does not hit network
  h403.advance(60_000);
  const blockedManual = await h403.worker.check({ manual: true });
  assert.equal(blockedManual.ok, false);
  assert.equal(blockedManual.code, 'rate_limited');
  assert.equal(callCount, 1);

  // Auto check during rate limit skips cleanly
  await h403.worker.configure({ autoCheck: true });
  const skippedAuto = await h403.worker.check({ manual: false });
  assert.equal(skippedAuto.ok, true);
  assert.equal(skippedAuto.skipped, 'rate_limited');
  assert.equal(callCount, 1);

  // 429 without reset header uses RATE_LIMIT_FALLBACK_MS
  let count429 = 0;
  const h429 = createHarness({
    now: baseNow,
    fetchRequest: async () => {
      count429++;
      return createResponse({ status: 429, body: 'too many requests' });
    },
  });
  const res429 = await h429.worker.check({ manual: true });
  assert.equal(res429.ok, false);
  assert.equal(res429.code, 'rate_limited');
  assert.equal(res429.rateLimitedUntil, baseNow + h429.checker.RATE_LIMIT_FALLBACK_MS);
  assert.equal(count429, 1);

  // After fallback cooldown expires, request is allowed again
  h429.advance(h429.checker.RATE_LIMIT_FALLBACK_MS + 1);
  await h429.worker.check({ manual: true });
  assert.equal(count429, 2);
});

test('blocks responses larger than 256 KiB (by Content-Length and actual byte length)', async () => {
  const oversizeContentLength = createHarness({
    fetchRequest: async () => createResponse({
      status: 200,
      headers: { 'content-length': String(262145) },
      body: JSON.stringify({ tag_name: 'v0.17.0' }),
    }),
  });
  const r1 = await oversizeContentLength.worker.check({ manual: true });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'invalid_response');
  assert.equal(r1.latest, null);

  // Actual UTF-8 byte length > 256 KiB even when char length is smaller (3-byte Chinese chars)
  const bigBody = JSON.stringify({ tag_name: 'v0.17.0', body: '中'.repeat(90000) });
  assert.ok(new TextEncoder().encode(bigBody).byteLength > 262144);
  const oversizeBody = createHarness({
    fetchRequest: async () => createResponse({
      status: 200,
      body: bigBody,
    }),
  });
  const r2 = await oversizeBody.worker.check({ manual: true });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'invalid_response');
  assert.equal(r2.latest, null);
});

test('aborts timed out requests and returns sanitized timeout error', async () => {
  let aborted = false;
  const { worker } = createHarness({
    checkerOverrides: { REQUEST_TIMEOUT_MS: 40 },
    fetchRequest: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        aborted = true;
        const err = new Error('raw internal abort detail');
        err.name = 'AbortError';
        reject(err);
      });
    }),
  });

  const res = await worker.check({ manual: true });
  assert.equal(aborted, true);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'timeout');
  assert.ok(!res.error.includes('raw internal abort detail'));
  assert.equal(res.lastError, res.error);
});

test('deduplicates concurrent in-flight check requests into a single fetchRequest call', async () => {
  let fetchCount = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });

  const { worker } = createHarness({
    fetchRequest: async () => {
      fetchCount++;
      await gate;
      return createResponse({
        status: 200,
        headers: { etag: '"concurrent-etag"' },
        body: { tag_name: 'v0.18.0', name: 'Release 0.18.0' },
      });
    },
  });

  const p1 = worker.check({ manual: true });
  const p2 = worker.check({ manual: true });
  const p3 = worker.check({ manual: true });

  release();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(fetchCount, 1);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(r1.latest.latestVersion, '0.18.0');
  assert.equal(r2.latest.latestVersion, '0.18.0');
  assert.equal(r3.latest.latestVersion, '0.18.0');
});

test('autoCheck skips within 24h and triggers again after 24h', async () => {
  let calls = 0;
  const { worker, advance, checker } = createHarness({
    fetchRequest: async () => {
      calls++;
      return createResponse({
        status: 200,
        headers: { etag: `"etag-${calls}"` },
        body: { tag_name: 'v0.17.0' },
      });
    },
  });

  const configured = await worker.configure({ autoCheck: true });
  assert.equal(configured.autoCheck, true);

  const first = await worker.maybeAutoCheck();
  assert.equal(first.ok, true);
  assert.equal(first.skipped, undefined);
  assert.equal(calls, 1);

  advance(checker.AUTO_CHECK_INTERVAL_MS - 1);
  const fresh = await worker.maybeAutoCheck();
  assert.equal(fresh.ok, true);
  assert.equal(fresh.skipped, 'fresh');
  assert.equal(calls, 1);

  advance(1);
  const due = await worker.maybeAutoCheck();
  assert.equal(due.ok, true);
  assert.equal(due.skipped, undefined);
  assert.equal(calls, 2);
});

test('retries once without If-None-Match if 304 arrives with missing cache, and sanitizes unexpected errors', async () => {
  const seenHeaders = [];
  const storage = createMemoryStorage();
  const h = createHarness({
    storage,
    fetchRequest: async (_url, init) => {
      seenHeaders.push({ ...init.headers });
      if (seenHeaders.length === 1) {
        // Simulate cache disappearing while request is in flight
        delete storage.store.updateCheckStateV1.latest;
        return createResponse({ status: 304 });
      }
      return createResponse({ status: 200, headers: { etag: '"fresh-etag"' }, body: { tag_name: 'v0.19.0' } });
    },
  });
  storage.store.updateCheckStateV1 = {
    autoCheck: false,
    lastCheckedAt: 1000,
    lastManualAt: null,
    etag: '"stale-etag"',
    etagScope: 'agent:chromium',
    latest: { latestVersion: '0.17.0', hasUpdate: true },
    lastError: null,
    rateLimitedUntil: null,
  };

  const res = await h.worker.check({ manual: true });
  assert.equal(res.ok, true);
  assert.equal(res.latest.latestVersion, '0.19.0');
  assert.equal(seenHeaders.length, 2);
  assert.equal(seenHeaders[0]['If-None-Match'], '"stale-etag"');
  assert.equal(seenHeaders[1]['If-None-Match'], undefined);

  // maybeAutoCheck swallows unexpected storage exceptions
  const broken = UpdateWorker.create({
    storage: { async get() { throw new Error('boom-secret-trace'); }, async set() {} },
    permissions: { async contains() { return true; } },
    fetchRequest: async () => createResponse(),
    currentVersion: '0.16.18',
    checker: createStubChecker(),
  });
  const safe = await broken.maybeAutoCheck();
  assert.equal(safe.ok, false);
  assert.ok(!safe.error.includes('boom-secret-trace'));
});

test('defaults checker to globalThis.MJUpdateChecker when not explicitly passed', async () => {
  const prev = globalThis.MJUpdateChecker;
  globalThis.MJUpdateChecker = createStubChecker();
  try {
    const worker = UpdateWorker.create({
      storage: createMemoryStorage(),
      permissions: { async contains() { return true; } },
      fetchRequest: async () => createResponse({ status: 200, body: { tag_name: 'v0.17.1' } }),
      currentVersion: '0.16.18',
    });
    const res = await worker.check({ manual: true });
    assert.equal(res.ok, true);
    assert.equal(res.latest.latestVersion, '0.17.1');
  } finally {
    if (prev === undefined) delete globalThis.MJUpdateChecker;
    else globalThis.MJUpdateChecker = prev;
  }
});

test('falls back to github.com/releases/latest HEAD redirect when api.github.com is rate-limited', async () => {
  const realChecker = require('../extension/update-checker.js');
  const seen = [];
  let now = 1_700_000_000_000;
  const resetSeconds = Math.floor((now + 300_000) / 1000);
  const storage = createMemoryStorage();
  const worker = UpdateWorker.create({
    storage,
    permissions: {
      async contains(query) {
        return Array.isArray(query?.origins) && query.origins.every(o =>
          o === realChecker.API_PERMISSION_ORIGIN || o === realChecker.WEB_PERMISSION_ORIGIN
        );
      }
    },
    fetchRequest: async (url, init) => {
      seen.push({ url, method: init?.method, redirect: init?.redirect });
      if (url === realChecker.LATEST_API_URL) {
        return createResponse({
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSeconds) },
          body: 'API rate limit exceeded'
        });
      }
      if (url === realChecker.LATEST_WEB_URL) {
        return {
          status: 200,
          url: `${realChecker.RELEASES_PAGE_URL}/tag/v0.18.3`,
          headers: { get: () => null }
        };
      }
      throw new Error('unexpected url: ' + url);
    },
    currentVersion: '0.18.2',
    profile: 'agent',
    target: 'chromium',
    clock: () => now,
    checker: realChecker
  });

  const first = await worker.check({ manual: true });
  assert.equal(first.ok, true);
  assert.equal(first.fallback, 'web');
  assert.equal(first.latest.hasUpdate, true);
  assert.equal(first.latest.tagName, 'v0.18.3');
  assert.equal(first.latest.asset.name, 'majsoul-ai-analysis-and-review-agent-0.18.3.zip');
  assert.equal(first.lastError, null);
  assert.deepEqual(seen, [
    { url: realChecker.LATEST_API_URL, method: 'GET', redirect: 'error' },
    { url: realChecker.LATEST_WEB_URL, method: 'HEAD', redirect: 'follow' }
  ]);

  // After manual cooldown while API is still rate-limited, goes straight to web fallback without hitting API again.
  now += 65_000;
  const second = await worker.check({ manual: true });
  assert.equal(second.ok, true);
  assert.equal(second.fallback, 'web');
  assert.equal(seen.length, 3);
  assert.equal(seen[2].url, realChecker.LATEST_WEB_URL);
});
