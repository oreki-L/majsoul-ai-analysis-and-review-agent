'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const extDir = path.join(__dirname, '../extension');
const readExt = file => fs.readFileSync(path.join(extDir, file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function releasePayload({ version = '0.17.0', body = '## 变更\n- 支持扩展内更新检查\n<script>alert(1)</script>' } = {}) {
  const tag = 'v' + version;
  const base = `https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/${tag}/`;
  return {
    tag_name: tag,
    name: `Release ${tag}`,
    draft: false,
    prerelease: false,
    published_at: '2026-11-28T12:00:00Z',
    html_url: `https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/${tag}`,
    body,
    assets: [
      { name: `majsoul-ai-analysis-and-review-agent-${version}.zip`, browser_download_url: `${base}majsoul-ai-analysis-and-review-agent-${version}.zip`, size: 123456 },
      { name: `majsoul-ai-analysis-and-review-agent-firefox-${version}.zip`, browser_download_url: `${base}majsoul-ai-analysis-and-review-agent-firefox-${version}.zip`, size: 124000 },
      { name: `majsoul-agent-chat-${version}.zip`, browser_download_url: `${base}majsoul-agent-chat-${version}.zip`, size: 130000 },
      { name: `majsoul-agent-chat-firefox-${version}.zip`, browser_download_url: `${base}majsoul-agent-chat-firefox-${version}.zip`, size: 131000 },
      { name: `SHA256SUMS-${version}.txt`, browser_download_url: `${base}SHA256SUMS-${version}.txt`, size: 512 },
      { name: `majsoul-model-manager-windows-x64-${version}.zip`, browser_download_url: `${base}majsoul-model-manager-windows-x64-${version}.zip`, size: 9876543 }
    ]
  };
}

function createWorkerVm({ target = 'chromium', profile = 'agent', version = '0.16.18', permission = true, fetchImpl, initialStorage = {}, scripts = null } = {}) {
  const listeners = [];
  const storage = structuredClone(initialStorage);
  const requests = [];
  const isFirefox = target === 'firefox';
  const extId = isFirefox
    ? (profile === 'chat' ? 'majsoul-agent-chat@oreki-l.github.io' : 'majsoul-agent@oreki-l.github.io')
    : 'chromium-update-test-id';
  const origin = isFirefox
    ? 'moz-extension://12345678-1234-4123-8123-123456789abc'
    : `chrome-extension://${extId}`;
  const manifest = isFirefox
    ? {
        manifest_version: 3,
        version,
        background: { scripts: scripts || ['background.js'] },
        browser_specific_settings: { gecko: { id: extId, strict_min_version: '128.0' } }
      }
    : {
        manifest_version: 3,
        version,
        background: { service_worker: profile === 'chat' ? 'background-chat.js' : 'background.js' }
      };

  const localStorage = {
    get: async keys => {
      if (keys == null) return structuredClone(storage);
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter(k => k in storage).map(k => [k, structuredClone(storage[k])]));
    },
    set: async values => { Object.assign(storage, structuredClone(values)); },
    remove: async keys => { for (const k of Array.isArray(keys) ? keys : [keys]) delete storage[k]; }
  };
  if (!isFirefox) localStorage.setAccessLevel = () => {};

  const api = {
    storage: { local: localStorage, onChanged: { addListener() {} } },
    permissions: {
      contains: async () => (typeof permission === 'function' ? permission() : permission),
      onRemoved: { addListener() {} }
    },
    tabs: { query: async () => [], sendMessage: async () => {} },
    runtime: {
      id: extId,
      getManifest: () => structuredClone(manifest),
      getURL: file => `${origin}/${file}`,
      openOptionsPage() {},
      onMessage: { addListener: fn => listeners.push(fn) }
    }
  };

  const sandboxGlobals = {
    URL, TextEncoder, TextDecoder, Uint8Array, AbortController, DOMException, Response, Headers,
    structuredClone, setTimeout, clearTimeout, performance,
    fetch: async (url, options) => {
      requests.push({ url, options: { ...options, headers: { ...(options?.headers || {}) } } });
      if (fetchImpl) return fetchImpl(url, options, requests.length);
      throw new Error('unexpected fetch');
    }
  };
  if (isFirefox) sandboxGlobals.browser = api;
  else sandboxGlobals.chrome = api;

  const context = vm.createContext(sandboxGlobals);
  if (isFirefox) {
    assert.equal(typeof context.importScripts, 'undefined');
    for (const file of scripts) {
      vm.runInContext(readExt(file), context, { filename: file });
    }
  } else {
    context.importScripts = (...files) => files.forEach(file => vm.runInContext(readExt(file), context, { filename: file }));
    vm.runInContext(readExt('background.js'), context, { filename: 'background.js' });
  }

  const optionsSender = { id: extId, url: `${origin}/options.html`, origin, frameId: 0 };
  const gameSender = { id: extId, tab: { id: 5 }, frameId: 0, url: 'https://game.maj-soul.com/1/', origin: 'https://game.maj-soul.com' };
  const call = (message, sender = optionsSender) => new Promise(resolve => {
    let answered = false;
    const reply = value => { answered = true; resolve(structuredClone(value)); };
    const async = listeners.some(fn => fn(message, sender, reply) === true);
    if (!async && !answered) resolve(undefined);
  });

  return { call, optionsSender, gameSender, storage, requests, origin, extId };
}

test('Chromium background worker restricts update:* to optionsPage and handles 200 -> 304 ETag and 403 rate limit', async () => {
  let mode = '200';
  const w = createWorkerVm({
    target: 'chromium',
    profile: 'agent',
    version: '0.16.18',
    fetchImpl: async () => {
      if (mode === '200') {
        return new Response(JSON.stringify(releasePayload({ version: '0.17.0' })), {
          status: 200,
          headers: { etag: '"etag-v0170"', 'content-type': 'application/json' }
        });
      }
      if (mode === '304') {
        return new Response(null, { status: 304, headers: { etag: '"etag-v0170"' } });
      }
      if (mode === '403') {
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) }
        });
      }
      throw new Error('unexpected mode');
    }
  });

  // Game page and forged senders are strictly rejected for all update:* messages.
  const badSenders = [
    w.gameSender,
    { id: 'foreign-ext', url: w.optionsSender.url, origin: w.origin, frameId: 0 },
    { id: w.extId, url: `${w.origin}/options.html?query=1`, origin: w.origin, frameId: 0 },
    { id: w.extId, url: `${w.origin}/options.html`, origin: w.origin, frameId: 1 },
    { id: w.extId, url: `${w.origin}/options.html`, origin: 'null', frameId: 0 }
  ];
  for (const sender of badSenders) {
    for (const msg of [{ type: 'update:status' }, { type: 'update:configure', autoCheck: true }, { type: 'update:check', manual: true }]) {
      assert.equal(await w.call(msg, sender), undefined);
    }
  }
  assert.equal(w.requests.length, 0);

  // Initial status: default autoCheck is false, no network calls fired on startup.
  const initial = await w.call({ type: 'update:status' });
  assert.equal(initial.ok, true);
  assert.equal(initial.currentVersion, '0.16.18');
  assert.equal(initial.profile, 'agent');
  assert.equal(initial.target, 'chromium');
  assert.equal(initial.autoCheck, false);
  assert.equal(initial.latest, null);
  assert.equal(w.requests.length, 0);

  // Configure autoCheck works from optionsPage.
  const configured = await w.call({ type: 'update:configure', autoCheck: true });
  assert.equal(configured.ok, true);
  assert.equal(configured.autoCheck, true);

  // Manual check: 200 with ETag.
  const first = await w.call({ type: 'update:check', manual: true });
  assert.equal(first.ok, true);
  assert.equal(first.latest.hasUpdate, true);
  assert.equal(first.latest.tagName, 'v0.17.0');
  assert.equal(first.latest.asset.name, 'majsoul-ai-analysis-and-review-agent-0.17.0.zip');
  assert.equal(first.latest.checksumAsset.name, 'SHA256SUMS-0.17.0.txt');
  assert.equal(first.latest.runtimeAsset.name, 'majsoul-model-manager-windows-x64-0.17.0.zip');
  assert.equal(w.requests.length, 1);

  // Forced recheck sends If-None-Match and handles 304 Not Modified cleanly.
  mode = '304';
  const notMod = await w.call({ type: 'update:check', manual: true, force: true });
  assert.equal(notMod.ok, true);
  assert.equal(notMod.notModified, true);
  assert.equal(notMod.latest.tagName, 'v0.17.0');
  assert.equal(w.requests.length, 2);
  assert.equal(w.requests[1].options.headers['If-None-Match'], '"etag-v0170"');

  // 403 rate limit returns graceful fallback error with releasesPageUrl and preserves cached latest.
  mode = '403';
  const limited = await w.call({ type: 'update:check', manual: true, force: true });
  assert.equal(limited.ok, false);
  assert.equal(limited.code, 'rate_limited');
  assert.match(limited.error, /Releases/);
  assert.equal(limited.releasesPageUrl, 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases');
  assert.equal(limited.latest.tagName, 'v0.17.0');
  assert.ok(limited.rateLimitedUntil > Date.now());
});

test('Firefox Event Page boots from generated background.scripts without importScripts/setAccessLevel and serves update:*', async () => {
  const { checkProfiles } = await import('../scripts/build-extensions.mjs');
  const firefoxProfiles = checkProfiles(extDir, { target: 'firefox' });
  const agentProfile = firefoxProfiles.find(p => p.name === 'agent');
  const scripts = agentProfile.manifest.background.scripts;
  assert.ok(scripts.indexOf('browser-api.js') < scripts.indexOf('update-checker.js'));
  assert.ok(scripts.indexOf('update-checker.js') < scripts.indexOf('update-worker.js'));
  assert.ok(scripts.indexOf('update-worker.js') < scripts.indexOf('background.js'));

  const w = createWorkerVm({
    target: 'firefox',
    profile: 'agent',
    version: '0.16.18',
    scripts,
    fetchImpl: async () => new Response(JSON.stringify(releasePayload({ version: '0.18.0' })), {
      status: 200,
      headers: { etag: '"ff-v0180"' }
    })
  });

  // Game page rejected on Firefox too.
  assert.equal(await w.call({ type: 'update:status' }, w.gameSender), undefined);
  assert.equal(await w.call({ type: 'update:check', manual: true }, w.gameSender), undefined);

  // moz-extension://<uuid>/options.html succeeds and selects Firefox zip asset.
  const status = await w.call({ type: 'update:status' });
  assert.equal(status.ok, true);
  assert.equal(status.target, 'firefox');
  assert.equal(status.profile, 'agent');

  const checked = await w.call({ type: 'update:check', manual: true });
  assert.equal(checked.ok, true);
  assert.equal(checked.latest.hasUpdate, true);
  assert.equal(checked.latest.asset.name, 'majsoul-ai-analysis-and-review-agent-firefox-0.18.0.zip');
  assert.equal(checked.latest.checksumAsset.name, 'SHA256SUMS-0.18.0.txt');
});

test('options.html preserves chat build slots, loads browser-api.js first, and excludes update worker scripts', () => {
  const html = readExt('options.html');
  for (const closingTag of ['</head>', '</nav>', '</main>', '</body>']) {
    assert.equal(html.split(closingTag).length, 2, `expected exactly one ${closingTag}`);
  }
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => m[1]);
  assert.equal(scripts[0], 'browser-api.js');
  assert.equal(scripts.includes('update-checker.js'), false);
  assert.equal(scripts.includes('update-worker.js'), false);

  for (const id of ['updateSettings', 'updateSection', 'updateMeta', 'autoCheckUpdate', 'checkUpdate', 'updateReleasePage', 'updateStatus', 'updateResult', 'updateHeadline', 'updateDownload', 'reloadExtension', 'updateNotes']) {
    assert.ok(html.includes(`id="${id}"`), `missing element #${id}`);
  }
  assert.equal(html.includes('id="navUpdate"'), false, 'update tab entry should be merged into headerCheckUpdate in sidebar');
  const sidebarHtml = html.slice(html.indexOf('<aside class="sidebar"'), html.indexOf('</aside>') + '</aside>'.length);
  const modelMainHtml = html.slice(html.indexOf('<main id="modelSettings">'), html.indexOf('</main>') + '</main>'.length);
  assert.ok(sidebarHtml.includes('id="headerCheckUpdate"'), 'headerCheckUpdate should live in sidebar');
  assert.equal(modelMainHtml.includes('id="headerCheckUpdate"'), false, 'headerCheckUpdate must not live inside modelSettings');
  assert.equal(modelMainHtml.includes('id="updateSection"'), false, 'updateSection must not live inside modelSettings');
  assert.equal(html.includes('id="updateChecksum"'), false);
  assert.match(html, /update\.cmd/);
  assert.match(html, /update\.sh/);
  assert.match(html, /覆盖原来的扩展文件夹/);
  assert.match(html, /浏览器扩展管理页/);
  assert.match(html, /请勿先删除旧扩展/);

  const optionsSource = readExt('options.js');
  assert.doesNotMatch(optionsSource, /\binnerHTML\b/);
});

function makeMockNode(tagName, extra = {}) {
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    open: false,
    href: '',
    target: '',
    rel: '',
    _text: '',
    dataset: {},
    children: [],
    attributes: {},
    get textContent() {
      if (this.children.length) return this.children.map(c => c.textContent).join('');
      return this._text;
    },
    set textContent(val) {
      this.children = [];
      this._text = String(val ?? '');
    },
    replaceChildren(...items) {
      this._text = '';
      this.children = items;
    },
    appendChild(item) {
      this.children.push(item);
      return item;
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; if (name === 'href') this.href = ''; },
    click() {},
    remove() {},
    ...extra
  };
  return node;
}

function createOptionsFixture({ useBrowser = false, permission = true, handlers = {}, initialStorage = {}, onReload = null, html = readExt('options.html') } = {}) {
  const elements = new Map();
  for (const match of html.matchAll(/<([a-z0-9-]+)[^>]*\bid="([^"]+)"[^>]*>/gi)) {
    const [full, tagName, id] = match;
    elements.set(id, makeMockNode(tagName, {
      id,
      hidden: /\bhidden\b/.test(full),
      open: /\bopen\b/.test(full)
    }));
  }

  const calls = [];
  const data = structuredClone(initialStorage);
  const api = {
    storage: {
      local: {
        get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => k in data).map(k => [k, structuredClone(data[k])])),
        set: async values => { Object.assign(data, structuredClone(values)); },
        remove: async keys => { for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k]; }
      }
    },
    permissions: {
      request: async value => {
        calls.push(['permission', structuredClone(value)]);
        return typeof permission === 'function' ? permission(value) : permission;
      }
    },
    runtime: {
      id: useBrowser ? 'majsoul-agent@oreki-l.github.io' : 'chromium-opt-test',
      getURL: file => (useBrowser ? 'moz-extension://opt-uuid/' : 'chrome-extension://chromium-opt-test/') + file,
      sendMessage: async message => {
        calls.push(['message', structuredClone(message)]);
        if (handlers[message.type]) return handlers[message.type](message);
        return { ok: true };
      },
      ...(typeof onReload === 'function' ? { reload: () => { calls.push(['reload']); onReload(); } } : {})
    }
  };

  const copied = [];
  const globals = {
    URL,
    AbortController,
    Blob,
    setTimeout,
    structuredClone,
    navigator: { clipboard: { writeText: async value => { copied.push(value); } } },
    document: {
      getElementById: id => elements.get(id),
      body: { dataset: { modelManagerRelease: html.match(/data-model-manager-release="([^"]*)"/)?.[1] }, appendChild() {} },
      createElement: tag => makeMockNode(tag),
      createTextNode: text => ({ nodeType: 3, textContent: String(text ?? '') })
    },
    MJModelEndpoint: require('../extension/adapters/model-endpoint.js'),
    MJEngineEndpoint: require('../extension/adapters/engine-endpoint.js'),
    MJModelProfiles: require('../extension/model-profiles.js'),
    MJModelConfigStore: require('../extension/model-config-store.js'),
    MJLocalRuntimePairing: require('../extension/local-runtime-pairing.js')
  };
  if (useBrowser) globals.browser = api;
  else globals.chrome = api;

  const context = vm.createContext(globals);
  vm.runInContext(readExt('browser-api.js'), context, { filename: 'browser-api.js' });
  vm.runInContext(readExt('options.js'), context, { filename: 'options.js' });
  return { el: id => elements.get(id), calls, copied, context };
}

test('options UI requests github api permission before manual check and renders safe plain-text update details', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  const latest = {
    hasUpdate: true,
    currentVersion: '0.16.18',
    latestVersion: '0.17.0',
    tagName: 'v0.17.0',
    title: 'v0.17.0 正式版',
    publishedAt: '2026-11-28T12:00:00Z',
    releaseUrl: `${releasesPageUrl}/tag/v0.17.0`,
    notes: '## v0.17.0 更新日志\n\n### 主要更新\n\n- **新增功能** `code` [说明](https://example.com/docs)\n  - 子条目 [恶意](javascript:alert(1))\n\n<img src=x onerror=alert(1)>',
    asset: {
      name: 'majsoul-ai-analysis-and-review-agent-firefox-0.17.0.zip',
      url: `${releasesPageUrl}/download/v0.17.0/majsoul-ai-analysis-and-review-agent-firefox-0.17.0.zip`,
      size: 124000
    },
    checksumAsset: {
      name: 'SHA256SUMS-0.17.0.txt',
      url: `${releasesPageUrl}/download/v0.17.0/SHA256SUMS-0.17.0.txt`
    },
    runtimeAsset: {
      name: 'majsoul-model-manager-windows-x64-0.17.0.zip',
      version: '0.17.0',
      url: `${releasesPageUrl}/download/v0.17.0/majsoul-model-manager-windows-x64-0.17.0.zip`,
      size: 9876543
    }
  };

  const page = createOptionsFixture({
    useBrowser: true,
    permission: true,
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'firefox',
        autoCheck: false,
        hasPermission: false,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      }),
      'update:check': () => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'firefox',
        autoCheck: false,
        hasPermission: true,
        lastCheckedAt: 1795867200000,
        latest,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();

  assert.match(page.el('updateMeta').textContent, /v0\.16\.18.*Firefox/);
  assert.equal(page.el('updateResult').hidden, true);
  assert.equal(page.el('updateReleasePage').href, releasesPageUrl);
  assert.equal(page.el('runtimeDownload').href, releasesPageUrl);
  assert.equal(page.el('guideRuntimeDownload').href, releasesPageUrl);
  assert.match(page.el('runtimeDownload').textContent, /发布页/);

  const beforeCount = page.calls.length;
  await page.el('checkUpdate').onclick();

  // Permission request happens strictly before update:check message.
  const checkCalls = page.calls.slice(beforeCount);
  assert.deepEqual(checkCalls[0], ['permission', { origins: ['https://api.github.com/*'] }]);
  assert.deepEqual(checkCalls[1], ['message', { type: 'update:check', manual: true }]);

  assert.equal(page.el('updateStateBadge').hidden, false);
  assert.equal(page.el('updateStateBadge').textContent, '有新版本 v0.17.0');
  assert.equal(page.el('updateResult').hidden, false);
  assert.match(page.el('updateHeadline').textContent, /发现新版本 v0\.17\.0/);
  assert.equal(page.el('updateDownload').hidden, false);
  assert.equal(page.el('updateDownload').href, latest.asset.url);
  assert.equal(page.el('updateNotesWrap').hidden, false);
  assert.equal(page.el('updateNotesWrap').dataset.expanded, 'false');
  assert.equal(page.el('updateNotes').hidden, false);
  const notesEl = page.el('updateNotes');
  assert.equal(notesEl.children[0].tagName, 'H4');
  assert.equal(notesEl.children[0].textContent, 'v0.17.0 更新日志');
  assert.equal(notesEl.children[1].tagName, 'H5');
  assert.equal(notesEl.children[1].textContent, '主要更新');
  assert.equal(notesEl.children[2].tagName, 'UL');
  const firstLi = notesEl.children[2].children[0];
  assert.equal(firstLi.tagName, 'LI');
  assert.equal(firstLi.children.some(c => c.tagName === 'STRONG' && c.textContent === '新增功能'), true);
  assert.equal(firstLi.children.some(c => c.tagName === 'CODE' && c.textContent === 'code'), true);
  const safeLink = firstLi.children.find(c => c.tagName === 'A');
  assert.equal(safeLink.href, 'https://example.com/docs');
  assert.equal(safeLink.target, '_blank');
  assert.equal(safeLink.rel, 'noopener noreferrer');
  const nestedUl = firstLi.children.find(c => c.tagName === 'UL');
  assert.ok(nestedUl);
  assert.equal(nestedUl.children[0].children.some(c => c.tagName === 'A'), false);
  assert.match(nestedUl.children[0].textContent, /子条目 \[恶意\]\(javascript:alert\(1\)\)/);
  assert.equal(notesEl.children[3].tagName, 'P');
  assert.equal(notesEl.children[3].children.some(c => c.tagName === 'IMG'), false);
  assert.equal(notesEl.children[3].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(page.el('runtimeDownload').href, latest.runtimeAsset.url);
  assert.equal(page.el('guideRuntimeDownload').href, latest.runtimeAsset.url);
  assert.equal(page.el('runtimeDownload').textContent, '下载 Windows 运行包');
  assert.equal(page.el('updateStatus').textContent, '');
  assert.equal(page.el('checkUpdate').disabled, false);
});

test('runtime links use bundled release metadata before update checks, prefer newer valid assets, and fall back safely', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  const version = require('../package.json').version;
  const degraded = { ok: true, latest: { tagName: 'v1.0.0', runtimeAsset: null } };
  const unsafe = { ok: true, latest: { tagName: 'v1.0.0', runtimeAsset: { version: '1.0.0', url: 'https://example.com/runtime.zip' } } };
  const older = { ok: true, latest: { tagName: 'v0.16.10', runtimeAsset: { version: '0.16.10', url: `${releasesPageUrl}/download/v0.16.10/majsoul-model-manager-windows-x64-0.16.10.zip` } } };
  const valid = { ok: true, latest: { tagName: 'v1.0.0', runtimeAsset: { version: '1.0.0', url: `${releasesPageUrl}/download/v1.0.0/majsoul-model-manager-windows-x64-1.0.0.zip` } } };
  let response = valid;
  const handlers = { 'update:status': () => response, 'update:check': () => response };
  const bundled = createOptionsFixture({ handlers, html: readExt('options.html').replace('data-model-manager-release=""', `data-model-manager-release="${version}"`) });
  const bundledUrl = `${releasesPageUrl}/download/v${version}/majsoul-model-manager-windows-x64-${version}.zip`;
  assert.equal(bundled.el('runtimeDownload').href, bundledUrl);
  assert.equal(bundled.el('runtimeFindGuide').hidden, true);
  assert.equal(bundled.el('guideRuntimeFindGuide').hidden, true);
  const source = createOptionsFixture({ handlers });
  assert.equal(source.el('runtimeFindGuide').hidden, false);
  assert.equal(source.el('guideRuntimeFindGuide').hidden, false);
  assert.equal(source.el('runtimeSearchLink').href, `${releasesPageUrl}?q=majsoul-model-manager`);
  assert.equal(source.el('guideRuntimeSearchLink').href, `${releasesPageUrl}?q=majsoul-model-manager`);
  await source.el('copyRuntimePrefix').onclick();
  await source.el('copyGuideRuntimePrefix').onclick();
  assert.deepEqual(source.copied, ['majsoul-model-manager-windows-x64-', 'majsoul-model-manager-windows-x64-']);
  assert.equal(source.el('copyRuntimePrefix').textContent, '已复制');
  assert.equal(source.el('copyGuideRuntimePrefix').textContent, '已复制');
  await flush();
  assert.equal(bundled.el('guideRuntimeDownload').href, valid.latest.runtimeAsset.url);
  assert.equal(source.el('runtimeDownload').href, valid.latest.runtimeAsset.url);
  assert.equal(source.el('runtimeFindGuide').hidden, true);
  assert.equal(source.el('guideRuntimeFindGuide').hidden, true);
  response = older;
  await bundled.el('checkUpdate').onclick();
  assert.equal(bundled.el('guideRuntimeDownload').href, bundledUrl);
  for (const update of [unsafe, degraded]) {
    response = update;
    await source.el('checkUpdate').onclick();
    await bundled.el('checkUpdate').onclick();
    assert.equal(bundled.el('guideRuntimeDownload').href, bundledUrl);
    assert.equal(bundled.el('runtimeFindGuide').hidden, true);
    assert.equal(source.el('runtimeDownload').href, releasesPageUrl);
    assert.equal(source.el('runtimeFindGuide').hidden, false);
    assert.equal(source.el('guideRuntimeFindGuide').hidden, false);
    assert.match(source.el('guideRuntimeDownload').textContent, /发布页/);
  }
});

test('options UI handles permission denial on manual check and reverts autoCheckUpdate when denied', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  let allow = false;
  const page = createOptionsFixture({
    permission: () => allow,
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: false,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      }),
      'update:configure': msg => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'chromium',
        autoCheck: msg.autoCheck === true,
        hasPermission: allow,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();

  // Manual check permission denied -> message shown, Releases link intact, no update:check sent.
  await page.el('checkUpdate').onclick();
  assert.equal(page.calls.some(c => c[0] === 'message' && c[1].type === 'update:check'), false);
  assert.match(page.el('updateStatus').textContent, /未授予 GitHub 更新检查权限/);
  assert.equal(page.el('updateReleasePage').href, releasesPageUrl);

  // Toggling autoCheckUpdate on with denied permission -> reverts checkbox to unchecked and sends no update:configure.
  page.el('autoCheckUpdate').checked = true;
  await page.el('autoCheckUpdate').onchange();
  assert.equal(page.el('autoCheckUpdate').checked, false);
  assert.equal(page.calls.some(c => c[0] === 'message' && c[1].type === 'update:configure'), false);
  assert.match(page.el('updateStatus').textContent, /未授予 GitHub 更新检查权限/);

  // Granting permission enables autoCheckUpdate and disabling it needs no permission prompt.
  allow = true;
  page.el('autoCheckUpdate').checked = true;
  await page.el('autoCheckUpdate').onchange();
  assert.equal(page.el('autoCheckUpdate').checked, true);
  assert.deepEqual(page.calls.at(-1), ['message', { type: 'update:configure', autoCheck: true }]);
  assert.match(page.el('updateStatus').textContent, /已开启每日自动检查/);

  const permsBeforeDisable = page.calls.filter(c => c[0] === 'permission').length;
  page.el('autoCheckUpdate').checked = false;
  await page.el('autoCheckUpdate').onchange();
  assert.equal(page.calls.filter(c => c[0] === 'permission').length, permsBeforeDisable);
  assert.equal(page.el('autoCheckUpdate').checked, false);
  assert.deepEqual(page.calls.at(-1), ['message', { type: 'update:configure', autoCheck: false }]);
});

test('options UI triggers silent auto check on load only when autoCheck and permission are both true', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  const page = createOptionsFixture({
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'chromium',
        autoCheck: true,
        hasPermission: true,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      }),
      'update:check': msg => ({
        ok: true,
        currentVersion: '0.16.18',
        profile: 'agent',
        target: 'chromium',
        autoCheck: true,
        hasPermission: true,
        lastCheckedAt: 1795867200000,
        latest: {
          hasUpdate: false,
          currentVersion: '0.16.18',
          latestVersion: '0.16.18',
          tagName: 'v0.16.18',
          title: 'v0.16.18',
          publishedAt: '2026-11-28T10:00:00Z',
          releaseUrl: `${releasesPageUrl}/tag/v0.16.18`,
          notes: '',
          asset: { name: 'majsoul-ai-analysis-and-review-agent-0.16.18.zip', url: `${releasesPageUrl}/download/v0.16.18/majsoul-ai-analysis-and-review-agent-0.16.18.zip`, size: 100 },
          checksumAsset: null,
          runtimeAsset: null
        },
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*',
        skipped: msg.manual ? undefined : 'fresh'
      })
    }
  });
  await flush();
  await flush();

  assert.deepEqual(page.calls.filter(c => c[0] === 'message' && String(c[1]?.type || '').startsWith('update:')), [
    ['message', { type: 'update:status' }],
    ['message', { type: 'update:check', manual: false }]
  ]);
  assert.equal(page.el('autoCheckUpdate').checked, true);
  assert.equal(page.el('updateStateBadge').hidden, false);
  assert.equal(page.el('updateStateBadge').textContent, '已是最新版本');
  assert.equal(page.el('updateStatus').textContent, '');
  assert.equal(page.el('updateResult').hidden, false);
  assert.match(page.el('updateHeadline').textContent, /v0\.16\.18 更新说明/);
  assert.equal(page.el('updateDownload').hidden, true);
  assert.equal(page.el('updateNotesWrap').hidden, true);
  assert.equal(page.el('updateNotesToggle').hidden, true);
  assert.equal(page.el('updateNotes').hidden, true);
});

test('headerCheckUpdate opens update section, runs manual update check and updates badge; pendingOptionsAction auto-checks when permitted', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  const latestUpdate = {
    hasUpdate: true,
    currentVersion: '0.18.3',
    latestVersion: '0.19.0',
    tagName: 'v0.19.0',
    title: 'v0.19.0',
    publishedAt: '2026-12-01T12:00:00Z',
    releaseUrl: `${releasesPageUrl}/tag/v0.19.0`,
    notes: '测试更新说明',
    asset: { name: 'majsoul-ai-analysis-and-review-agent-0.19.0.zip', url: `${releasesPageUrl}/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip`, size: 12345 },
    checksumAsset: null,
    runtimeAsset: null
  };
  const page = createOptionsFixture({
    permission: true,
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: false,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      }),
      'update:check': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: true,
        lastCheckedAt: 1796100000000,
        latest: latestUpdate,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();
  assert.equal(page.el('updateSettings').hidden, true);
  assert.equal(page.el('modelSettings').hidden, false);
  await page.el('headerCheckUpdate').onclick();
  assert.equal(page.el('updateSettings').hidden, false);
  assert.equal(page.el('modelSettings').hidden, true);
  assert.equal(page.el('headerCheckUpdate').attributes['aria-current'], 'page');
  assert.equal(page.el('navChat').attributes['aria-current'], undefined);
  assert.equal(page.calls.some(c => c[0] === 'permission'), true);
  assert.equal(page.calls.some(c => c[0] === 'message' && c[1].type === 'update:check' && c[1].manual === true), true);
  assert.equal(page.el('headerCheckUpdate').dataset.hasUpdate, 'true');
  assert.equal(page.el('headerCheckUpdateLabel').textContent, '发现新版本 v0.19.0');

  // Switching back to navChat restores modelSettings and aria-current, and clicking headerCheckUpdate returns to updateSettings.
  page.el('navChat').onclick();
  assert.equal(page.el('updateSettings').hidden, true);
  assert.equal(page.el('modelSettings').hidden, false);
  assert.equal(page.el('navChat').attributes['aria-current'], 'page');
  assert.equal(page.el('headerCheckUpdate').attributes['aria-current'], undefined);
  await page.el('headerCheckUpdate').onclick();
  assert.equal(page.el('updateSettings').hidden, false);
  assert.equal(page.el('modelSettings').hidden, true);
  assert.equal(page.el('headerCheckUpdate').attributes['aria-current'], 'page');

  // Opening options via floating panel check-update intent opens updateSettings tab and runs check if already permitted.
  const fromPanel = createOptionsFixture({
    initialStorage: { pendingOptionsAction: { type: 'check-update', at: Date.now() } },
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: true,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      }),
      'update:check': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: true,
        lastCheckedAt: 1796100000000,
        latest: latestUpdate,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();
  await flush();
  assert.equal(fromPanel.el('updateSettings').hidden, false);
  assert.equal(fromPanel.el('modelSettings').hidden, true);
  assert.equal(fromPanel.el('headerCheckUpdate').attributes['aria-current'], 'page');
  assert.equal(fromPanel.calls.some(c => c[0] === 'message' && c[1].type === 'update:check' && c[1].manual === true), true);
  assert.equal(fromPanel.el('headerCheckUpdateLabel').textContent, '发现新版本 v0.19.0');
});

test('reloadExtension stays visible when runtime.reload is supported, blocks reload on unsaved changes, and calls runtime.reload when clean', async () => {
  const releasesPageUrl = 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases';
  const withoutReload = createOptionsFixture();
  await flush();
  assert.equal(withoutReload.el('reloadExtension').hidden, true);

  let reloads = 0;
  const page = createOptionsFixture({
    onReload: () => { reloads++; },
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: true,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();
  assert.equal(page.el('reloadExtension').hidden, false);

  // Mark form dirty via config form edit -> must refuse reload to avoid losing unsaved settings.
  page.el('config').oninput?.();
  page.el('reloadExtension').onclick();
  assert.equal(reloads, 0);
  assert.match(page.el('updateStatus').textContent, /未保存/);

  // Clear dirty state -> reload succeeds.
  page.context.syncHeaderState(false);
  page.el('reloadExtension').onclick();
  assert.equal(reloads, 1);
  assert.equal(page.el('reloadExtension').disabled, true);
});

test('pendingOptionsAction open-provider routes options page directly to local engine or chat tab', async () => {
  const fromPanel = createOptionsFixture({
    initialStorage: { pendingOptionsAction: { type: 'open-provider', provider: 'mjai', at: Date.now() } },
    handlers: {
      'update:status': () => ({
        ok: true,
        currentVersion: '0.18.3',
        profile: 'agent',
        target: 'chromium',
        autoCheck: false,
        hasPermission: false,
        lastCheckedAt: null,
        latest: null,
        lastError: null,
        rateLimitedUntil: null,
        releasesPageUrl,
        permissionOrigin: 'https://api.github.com/*'
      })
    }
  });
  await flush();
  await flush();
  assert.equal(fromPanel.el('provider').value, 'mjai');
  assert.equal(fromPanel.el('navEngine').attributes['aria-current'], 'page');
  assert.equal(fromPanel.el('engineSetup').hidden, false);
});
