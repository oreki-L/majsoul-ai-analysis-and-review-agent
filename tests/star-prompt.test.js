'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const extDir = path.join(__dirname, '../extension');
const readExt = file => fs.readFileSync(path.join(extDir, file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function createOptionsFixture({ initialStorage = {}, initialLocalStorage = {} } = {}) {
  const html = readExt('options.html');
  const elements = new Map();
  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const [tag, id] = match;
    elements.set(id, {
      id,
      value: '',
      checked: false,
      disabled: false,
      hidden: /\bhidden\b/.test(tag),
      href: '',
      textContent: '',
      children: [],
      attributes: {},
      replaceChildren(...children) { this.children = children; },
      appendChild(item) { this.children.push(item); },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; if (name === 'href') this.href = ''; }
    });
  }

  const data = structuredClone(initialStorage);
  const ls = new Map(Object.entries(initialLocalStorage));
  const listeners = new Map();

  const api = {
    storage: {
      local: {
        get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => k in data).map(k => [k, structuredClone(data[k])])),
        set: async values => { Object.assign(data, structuredClone(values)); },
        remove: async keys => { for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k]; }
      }
    },
    permissions: { request: async () => true },
    runtime: {
      id: 'chromium-star-test',
      getURL: file => 'chrome-extension://chromium-star-test/' + file,
      sendMessage: async () => ({ ok: true })
    }
  };

  const globals = {
    URL,
    AbortController,
    Blob,
    setTimeout,
    structuredClone,
    localStorage: {
      getItem: key => (ls.has(key) ? ls.get(key) : null),
      setItem: (key, value) => { ls.set(key, String(value)); }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    document: {
      getElementById: id => elements.get(id),
      body: { appendChild() {} },
      createElement: () => ({ value: '', textContent: '', children: [], appendChild(item) { this.children.push(item); }, click() {}, remove() {} })
    },
    chrome: api,
    MJModelEndpoint: require('../extension/adapters/model-endpoint.js'),
    MJEngineEndpoint: require('../extension/adapters/engine-endpoint.js'),
    MJModelProfiles: require('../extension/model-profiles.js'),
    MJModelConfigStore: require('../extension/model-config-store.js'),
    MJLocalRuntimePairing: require('../extension/local-runtime-pairing.js')
  };

  const context = vm.createContext(globals);
  vm.runInContext(readExt('browser-api.js'), context, { filename: 'browser-api.js' });
  vm.runInContext(readExt('options.js'), context, { filename: 'options.js' });
  return {
    el: id => elements.get(id),
    data,
    ls,
    dispatch(type, event) { for (const fn of listeners.get(type) || []) fn(event); }
  };
}

test('first-run star prompt shows once on initial open, links to repo, and never reappears on subsequent opens', async () => {
  const first = createOptionsFixture();
  await flush();

  assert.equal(first.el('starPrompt').hidden, false);
  assert.equal(first.el('starPromptAction').href, 'https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent');
  assert.equal(first.data.firstRunStarPromptSeenV1, true);
  assert.equal(first.ls.get('mj-star-prompt-seen-v1'), '1');

  // Closing via dismiss hides immediately without touching model settings.
  first.el('starPromptDismiss').onclick();
  assert.equal(first.el('starPrompt').hidden, true);

  // Opening options again with persisted storage never pops it up a second time.
  const second = createOptionsFixture({ initialStorage: first.data });
  await flush();
  assert.equal(second.el('starPrompt').hidden, true);
});

test('first-run star prompt can be dismissed via Escape key or clicking Star CTA and survives config clear', async () => {
  const page = createOptionsFixture();
  await flush();
  assert.equal(page.el('starPrompt').hidden, false);

  page.dispatch('keydown', { key: 'Escape' });
  assert.equal(page.el('starPrompt').hidden, true);

  await page.el('clear').onclick();
  assert.equal(page.data.firstRunStarPromptSeenV1, true);

  const fresh = createOptionsFixture();
  await flush();
  assert.equal(fresh.el('starPrompt').hidden, false);
  fresh.el('starPromptAction').onclick();
  assert.equal(fresh.el('starPrompt').hidden, true);
});
