'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MJBrowserApi = require('../extension/browser-api.js');
const extPath = file => path.join(__dirname, '../extension', file);
const readExt = file => fs.readFileSync(extPath(file), 'utf8');

test('MJBrowserApi.get prefers browser when browser.runtime exists, otherwise falls back to chrome', () => {
  const chromeMock = { runtime: { id: 'chrome-id' }, storage: { local: {} } };
  const browserMock = { runtime: { id: 'firefox-id' }, storage: { local: {} } };

  assert.equal(MJBrowserApi.get({ browser: browserMock, chrome: chromeMock }), browserMock);
  assert.equal(MJBrowserApi.get({ browser: {}, chrome: chromeMock }), chromeMock);
  assert.equal(MJBrowserApi.get({ chrome: chromeMock }), chromeMock);
  assert.equal(MJBrowserApi.get({}), null);
  assert.equal(MJBrowserApi.get(null), null);

  assert.equal(MJBrowserApi.available({ browser: browserMock }), true);
  assert.equal(MJBrowserApi.available({ chrome: { runtime: {} } }), false);
  assert.equal(MJBrowserApi.available({}), false);

  // Dynamic resolution: replacing host.browser after initial read reflects the new namespace.
  const host = { chrome: chromeMock };
  assert.equal(MJBrowserApi.get(host), chromeMock);
  host.browser = browserMock;
  assert.equal(MJBrowserApi.get(host), browserMock);
  assert.equal(MJBrowserApi.runtime(host), browserMock.runtime);
  assert.equal(MJBrowserApi.storage(host), browserMock.storage);
  assert.equal(MJBrowserApi.permissions(host), null);
  assert.equal(MJBrowserApi.tabs(host), null);
  assert.equal(MJBrowserApi.alarms(host), null);
});

test('MJBrowserApi.lockTrustedStorage enforces TRUSTED_CONTEXTS when supported and degrades safely on Firefox', async () => {
  const calls = [];
  const chromiumArea = {
    async setAccessLevel(options) {
      calls.push(options);
    },
  };
  assert.equal(await MJBrowserApi.lockTrustedStorage(chromiumArea), true);
  assert.deepEqual(calls, [{ accessLevel: 'TRUSTED_CONTEXTS' }]);

  const syncArea = {
    setAccessLevel(options) {
      calls.push(options);
    },
  };
  assert.equal(await MJBrowserApi.lockTrustedStorage(syncArea), true);
  assert.equal(calls.length, 2);

  // Firefox storage.local does not implement setAccessLevel.
  assert.equal(await MJBrowserApi.lockTrustedStorage({ get: async () => ({}), set: async () => {} }), false);
  assert.equal(await MJBrowserApi.lockTrustedStorage(null), false);
  assert.equal(await MJBrowserApi.lockTrustedStorage(undefined), false);

  // Rejected or synchronously throwing implementations resolve to false without throwing.
  assert.equal(await MJBrowserApi.lockTrustedStorage({ setAccessLevel: () => Promise.reject(new Error('unsupported')) }), false);
  assert.equal(await MJBrowserApi.lockTrustedStorage({ setAccessLevel: () => { throw new Error('boom'); } }), false);
});

test('MJBrowserApi.isOptionsSender validates Chromium and Firefox options pages and rejects forged senders', () => {
  const chromiumHost = {
    chrome: {
      runtime: {
        id: 'abcdefghijklmnopabcdefghijklmnop',
        getURL: p => 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/' + p,
      },
    },
  };
  const chromeOrigin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const chromeOptionsUrl = chromeOrigin + '/options.html';

  assert.equal(MJBrowserApi.extensionOrigin(chromiumHost), chromeOrigin);
  assert.equal(MJBrowserApi.isOptionsSender({ id: 'abcdefghijklmnopabcdefghijklmnop', url: chromeOptionsUrl, origin: chromeOrigin, frameId: 0 }, chromiumHost), true);
  assert.equal(MJBrowserApi.isOptionsSender({ id: 'abcdefghijklmnopabcdefghijklmnop', url: chromeOptionsUrl }, chromiumHost), true);

  // Firefox uses a random per-install UUID in moz-extension:// URLs while runtime.id is the gecko add-on ID.
  const geckoId = 'majsoul-agent@oreki-l.github.io';
  const mozUuid = 'a1b2c3d4-e5f6-4789-9abc-def012345678';
  const mozOrigin = `moz-extension://${mozUuid}`;
  const mozOptionsUrl = `${mozOrigin}/options.html`;
  const firefoxHost = {
    browser: {
      runtime: {
        id: geckoId,
        getURL: p => `${mozOrigin}/${p}`,
      },
    },
  };

  assert.equal(MJBrowserApi.extensionOrigin(firefoxHost), mozOrigin);
  assert.equal(MJBrowserApi.isOptionsSender({ id: geckoId, url: mozOptionsUrl, origin: mozOrigin, frameId: 0 }, firefoxHost), true);
  assert.equal(MJBrowserApi.isOptionsSender({ id: geckoId, url: mozOptionsUrl, origin: mozOrigin }, firefoxHost), true);

  // Reject wrong frameId, wrong origin, wrong extension id, query suffixes, or game page senders.
  for (const bad of [
    { id: geckoId, url: mozOptionsUrl, origin: mozOrigin, frameId: 1 },
    { id: geckoId, url: mozOptionsUrl, origin: 'null', frameId: 0 },
    { id: geckoId, url: mozOptionsUrl, origin: 'moz-extension://other-uuid', frameId: 0 },
    { id: geckoId, url: mozOptionsUrl, origin: 'https://game.maj-soul.com', frameId: 0 },
    { id: 'other-extension@example.com', url: mozOptionsUrl, origin: mozOrigin, frameId: 0 },
    { id: mozUuid, url: mozOptionsUrl, origin: mozOrigin, frameId: 0 },
    { id: geckoId, url: mozOptionsUrl + '?tampered=1', origin: mozOrigin, frameId: 0 },
    { id: geckoId, url: 'https://game.maj-soul.com/1/', origin: 'https://game.maj-soul.com', frameId: 0, tab: { id: 1 } },
    null,
  ]) {
    assert.equal(MJBrowserApi.isOptionsSender(bad, firefoxHost), false, `expected rejection for ${JSON.stringify(bad)}`);
  }
});

test('MJBrowserApi.targetBrowser distinguishes firefox from chromium', () => {
  assert.equal(MJBrowserApi.targetBrowser({
    browser: { runtime: { id: 'majsoul-agent@oreki-l.github.io', getURL: p => 'moz-extension://1234-5678/' + p } },
  }), 'firefox');

  assert.equal(MJBrowserApi.targetBrowser({
    browser: { runtime: { id: 'majsoul-agent@oreki-l.github.io', getManifest: () => ({ browser_specific_settings: { gecko: { id: 'majsoul-agent@oreki-l.github.io' } } }) } },
  }), 'firefox');

  assert.equal(MJBrowserApi.targetBrowser({
    chrome: { runtime: { id: 'abcdef', getURL: p => 'chrome-extension://abcdef/' + p, getManifest: () => ({ manifest_version: 3 }) } },
  }), 'chromium');

  assert.equal(MJBrowserApi.targetBrowser({}), 'chromium');
});

test('Firefox Event Page VM boots collector-background without importScripts or setAccessLevel and handles history messages', async () => {
  const listeners = [];
  const stored = {};
  const geckoId = 'majsoul-collector@oreki-l.github.io';
  const mozOrigin = 'moz-extension://99999999-8888-4777-8666-555555555555';

  const context = vm.createContext({
    URL,
    Promise,
    structuredClone,
    browser: {
      runtime: {
        id: geckoId,
        getURL: p => `${mozOrigin}/${p}`,
        onMessage: { addListener: fn => listeners.push(fn) },
      },
      storage: {
        local: {
          // Deliberately no setAccessLevel (Firefox behavior).
          get: async key => ({ [key]: structuredClone(stored[key]) }),
          set: async values => { Object.assign(stored, structuredClone(values)); },
        },
      },
    },
  });

  // Load sequentially as Firefox background.scripts would (no importScripts defined).
  assert.equal(typeof context.importScripts, 'undefined');
  for (const file of ['browser-api.js', 'history.js', 'history-storage.js', 'collector-background.js']) {
    vm.runInContext(readExt(file), context, { filename: file });
  }

  assert.equal(listeners.length, 1);
  assert.equal(context.MJBrowserApi.targetBrowser(), 'firefox');

  const send = (message, sender) => new Promise(resolve => {
    const keep = listeners.some(fn => fn(message, sender, value => resolve(structuredClone(value))) === true);
    if (!keep) resolve(undefined);
  });

  const gameSender = { id: geckoId, tab: { id: 1 }, frameId: 0, url: 'https://game.maj-soul.com/1/', origin: 'https://game.maj-soul.com' };
  const loaded = await send({ type: 'history:load' }, gameSender);
  assert.deepEqual(loaded, { ok: true, matches: [] });

  const evilSender = { ...gameSender, url: 'https://evil.example/', origin: 'https://evil.example' };
  assert.equal(await send({ type: 'history:load' }, evilSender), undefined);
});

test('boundary scripts (browser-adapter, chat/panel, options-memory, naga-panel) operate cleanly with browser-only Firefox API', async () => {
  const sent = [];
  const geckoId = 'majsoul-agent@oreki-l.github.io';
  const mozOrigin = 'moz-extension://aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const browser = {
    runtime: {
      id: geckoId,
      getURL: p => `${mozOrigin}/${p}`,
      sendMessage: async msg => {
        sent.push(structuredClone(msg));
        if (msg.type === 'history:load') return { ok: true, matches: [{ id: 'm1' }] };
        if (msg.type === 'memory:status') return { ok: true, enabled: true, version: 1, entries: [], jobs: [] };
        return { ok: true };
      },
    },
  };

  // collector/browser-adapter + chat/panel under browser-only VM
  const win = {
    location: { origin: 'https://game.maj-soul.com', href: 'https://game.maj-soul.com/' },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {},
  };
  const contentCtx = vm.createContext({ URL, browser, window: win });
  vm.runInContext(readExt('browser-api.js'), contentCtx, { filename: 'browser-api.js' });
  vm.runInContext(readExt('collector/browser-adapter.js'), contentCtx, { filename: 'collector/browser-adapter.js' });
  vm.runInContext(readExt('chat/panel.js'), contentCtx, { filename: 'chat/panel.js' });

  const ports = contentCtx.MJCollectorBrowser.create({ window: win });
  assert.equal(ports.tileBase, `${mozOrigin}/tiles/`);
  assert.deepEqual(structuredClone(await ports.storage.load()), [{ id: 'm1' }]);

  const buttons = [];
  const anchor = { ownerDocument: { createElement: () => ({ isConnected: true }) }, after: b => buttons.push(b) };
  contentCtx.majsoulAddon.settingsActions(anchor, assert.fail);
  await buttons[0].onclick({ isTrusted: true });
  assert.ok(sent.some(m => m.type === 'chat:offer-match-source'));

  // options-memory under browser-only VM
  const nodes = new Map(['memoryEnabled', 'memoryEntries', 'memoryJobs', 'memoryRawJobs', 'memoryStatus', 'memoryPreference', 'memorySave', 'memoryClear', 'memoryRefresh'].map(id => [id, {
    dataset: {}, value: '', textContent: '', checked: false, replaceChildren() {}, append() {},
  }]));
  const memCtx = vm.createContext({
    URL,
    browser,
    document: { getElementById: id => nodes.get(id), createElement: () => ({ textContent: '', append() {} }) },
  });
  vm.runInContext(readExt('browser-api.js'), memCtx, { filename: 'browser-api.js' });
  vm.runInContext(readExt('options-memory.js'), memCtx, { filename: 'options-memory.js' });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(sent.some(m => m.type === 'memory:status'));
  assert.equal(nodes.get('memoryEnabled').checked, true);

  // chat/options under browser-only VM
  const optionsHtml = readExt('options.html')
    .replace('</nav>', '<button type="button" id="navChannels">聊天分享</button></nav>')
    .replace('</main>', '</main>' + readExt('chat/options-fragment.html'));
  class StubElement {
    constructor() {
      this.children = []; this.dataset = {}; this.listeners = {}; this.value = ''; this.textContent = '';
    }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    get firstChild() { return this.children[0]; }
    focus() {}
    addEventListener(type, fn) { this.listeners[type] = fn; }
    setAttribute() {}
    removeAttribute() {}
  }
  const chatEls = new Map(Array.from(optionsHtml.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g), ([tag, id]) => {
    const el = new StubElement();
    el.hidden = /\bhidden\b/.test(tag);
    return [id, el];
  }));
  const chatMessages = [];
  const chatBrowser = {
    runtime: {
      id: geckoId,
      sendMessage: async m => {
        chatMessages.push(structuredClone(m));
        return { ok: true, enabled: true, share: null, destinations: [], deliveries: [] };
      },
    },
    permissions: { request: async () => true },
  };
  const chatCtx = vm.createContext({
    URL,
    browser: chatBrowser,
    document: { getElementById: id => chatEls.get(id), createElement: () => new StubElement() },
    window: { addEventListener() {}, confirm: () => true },
  });
  vm.runInContext(readExt('browser-api.js'), chatCtx, { filename: 'browser-api.js' });
  vm.runInContext(readExt('chat/options.js'), chatCtx, { filename: 'chat/options.js' });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(chatMessages.some(m => m.type === 'chat:status'));
});

test('Firefox Event Page VM boots background + background-chat without importScripts and enforces moz-extension options sender validation', async () => {
  const listeners = [];
  const storageData = {};
  const geckoId = 'majsoul-agent@oreki-l.github.io';
  const mozOrigin = 'moz-extension://11111111-2222-4333-8444-555555555555';
  const mozOptionsUrl = `${mozOrigin}/options.html`;

  const context = vm.createContext({
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    AbortController,
    structuredClone,
    setTimeout,
    clearTimeout,
    performance,
    fetch: async () => { throw new Error('unexpected network call'); },
    browser: {
      storage: {
        local: {
          // Deliberately no setAccessLevel (Firefox behavior).
          get: async keys => {
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.filter(key => key in storageData).map(key => [key, structuredClone(storageData[key])]));
          },
          set: async values => { Object.assign(storageData, structuredClone(values)); },
        },
        onChanged: { addListener() {} },
      },
      alarms: { onAlarm: { addListener() {} }, clear: async () => {}, create: async () => {}, get: async () => null },
      permissions: { contains: async () => false, onRemoved: { addListener() {} } },
      tabs: { query: async () => [], sendMessage: async () => {} },
      runtime: {
        id: geckoId,
        getURL: file => `${mozOrigin}/${file}`,
        onMessage: { addListener: fn => listeners.push(fn) },
      },
    },
  });

  // Sequentially execute the exact dependency closure without importScripts (simulating Firefox Event Page).
  assert.equal(typeof context.importScripts, 'undefined');
  const orderedScripts = [
    'browser-api.js',
    'contracts/snapshot.js', 'adapters/model-endpoint.js', 'adapters/engine-endpoint.js', 'adapters/mjai.js', 'mahjong-analysis.js', 'analysis.js',
    'harness.js', 'contracts/engine-explanation.js', 'xf-context.js', 'engine-facts.js', 'agent.js',
    'pi-runtime.js', 'round-context.js', 'model-usage.js', 'model-session-transport.js', 'agent-run-store.js',
    'model-diagnostics.js',
    'contracts/engine-result.js', 'engine-agent.js',
    'history.js', 'history-storage.js', 'decision-discussions.js',
    'user-memory.js', 'user-memory-agent.js', 'user-memory-worker.js',
    'model-analysis-worker.js',
    'background.js',
    'match-completion-inbox.js', 'postgame-review.js', 'review-summary.js', 'chat/delivery.js', 'chat/integrations.js',
  ];
  for (const file of orderedScripts) {
    vm.runInContext(readExt(file), context, { filename: file });
    if (file === 'chat/delivery.js') context.MJChatDelivery = { create: () => ({ list: async () => [] }) };
  }
  vm.runInContext(readExt('background-chat.js'), context, { filename: 'background-chat.js' });

  const dispatch = (message, sender) => new Promise(resolve => {
    let answered = false;
    const reply = value => { answered = true; resolve(structuredClone(value)); };
    const keep = listeners.some(fn => fn(message, sender, reply) === true);
    if (!keep && !answered) resolve(undefined);
  });

  const mozOptionsSender = { id: geckoId, origin: mozOrigin, tab: { id: 9 }, url: mozOptionsUrl, frameId: 0 };
  assert.equal((await dispatch({ type: 'chat:status' }, mozOptionsSender)).ok, true);
  assert.equal((await dispatch({ type: 'chat:status' }, { id: geckoId, origin: mozOrigin, tab: { id: 9 }, url: mozOptionsUrl })).ok, true);
  assert.deepEqual(await dispatch({ type: 'model:cancel', requestId: 'req-1' }, mozOptionsSender), { ok: true, cancelled: false });

  // Spoofed origins/frames/URLs/IDs are rejected on both chat and background routes.
  assert.equal((await dispatch({ type: 'chat:status' }, { ...mozOptionsSender, frameId: 1 })).code, 'forbidden');
  assert.equal((await dispatch({ type: 'chat:status' }, { ...mozOptionsSender, origin: 'null' })).code, 'forbidden');
  assert.equal((await dispatch({ type: 'chat:status' }, { ...mozOptionsSender, origin: 'moz-extension://wrong-uuid' })).code, 'forbidden');
  assert.equal((await dispatch({ type: 'chat:status' }, { ...mozOptionsSender, url: `${mozOrigin}/other.html` })).code, 'forbidden');
  assert.equal(await dispatch({ type: 'chat:status' }, { ...mozOptionsSender, id: 'wrong@example.com' }), undefined);
  assert.equal(await dispatch({ type: 'model:cancel', requestId: 'req-1' }, { ...mozOptionsSender, frameId: 2 }), undefined);
});
