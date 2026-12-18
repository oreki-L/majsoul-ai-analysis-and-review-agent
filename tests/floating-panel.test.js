const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture({ cached = false } = {}) {
  function element() {
    const events = new Map();
    return { style: {}, dataset: {}, scrollTop: 0,
      addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
      removeEventListener(type, fn) { events.get(type)?.delete(fn); },
      emit(type, event = {}) { for (const fn of [...(events.get(type) || [])]) fn(event); },
      listener(type) { return [...(events.get(type) || [])][0]; },
      setAttribute() {}, remove() { this.removed = true; }, hasPointerCapture() { return false; }
    };
  }
  const links = [element(), element()];
  links.forEach(link => { link.sheet = cached ? {} : null; });
  const nodes = Object.fromEntries(['strong', 'section', '.body', 'header', '[data-theme-toggle]', '[aria-expanded]'].map(key => [key, element()]));
  const shadow = { innerHTML: '', querySelector: key => nodes[key], querySelectorAll: () => links };
  const hosts = [], reveals = [];
  let rectReads = 0, resize;
  const doc = { documentElement: { appendChild(host) { hosts.push(host); reveals.push(host.style.visibility); } },
    getElementById: () => null, addEventListener() {}, removeEventListener() {},
    createElement() {
      return Object.assign(element(), { attachShadow: () => shadow,
        getBoundingClientRect() { rectReads++; return { left: 500, top: 500, width: 200, height: links.every(link => link.sheet) ? 240 : 1400 }; }
      });
    }
  };
  const context = { document: doc, innerWidth: 1000, innerHeight: 800,
    localStorage: { getItem: () => JSON.stringify({ left: 500, top: 500 }), setItem() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    ResizeObserver: class { constructor(fn) { resize = fn; } observe() {} disconnect() {} }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/panel-theme.js'), 'utf8'), context);
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/floating-panel.js'), 'utf8'), context);
  let renders = 0;
  const panel = context.MJFloatingPanel.create({ id: 'test-panel', title: 'Test', positionKey: 'test-position', onRender() { renders++; } });
  const host = panel.mount();
  return { panel, host, links, hosts, reveals, nodes, resize: () => resize(), rectReads: () => rectReads, renders: () => renders,
    load(index) { links[index].sheet = {}; links[index].emit('load'); } };
}

test('first display waits for all styles and preserves saved position despite the temporary unstyled height', () => {
  const p = fixture();
  assert.deepEqual(p.reveals, ['hidden']);
  assert.equal(p.host.style.visibility, 'hidden'); assert.equal(p.rectReads(), 0);
  p.resize(); p.panel.render(); assert.equal(p.rectReads(), 0);
  p.load(0); assert.equal(p.host.style.visibility, 'hidden');
  p.load(1); assert.equal(p.host.style.visibility, 'visible');
  assert.equal(p.host.style.left, '500px'); assert.equal(p.host.style.top, '500px');
  p.nodes['.body'].scrollTop = 90; p.panel.render();
  assert.equal(p.host.style.visibility, 'visible'); assert.equal(p.nodes['.body'].scrollTop, 90);
  p.panel.destroy();
});

test('cached styles display immediately and a failed style never leaves the panel hidden forever', () => {
  const cached = fixture({ cached: true }); assert.equal(cached.host.style.visibility, 'visible'); cached.panel.destroy();
  const failed = fixture(); failed.load(0); failed.links[1].emit('error');
  assert.equal(failed.host.style.visibility, 'visible'); failed.panel.destroy();
});

test('late stylesheet callbacks cannot reveal a destroyed panel or its replacement', () => {
  const p = fixture(), late = p.links[1].listener('load');
  p.panel.destroy(); assert.equal(p.host.removed, true);
  late(); assert.equal(p.host.style.visibility, 'hidden');
  const next = p.panel.mount(); late(); assert.equal(next.style.visibility, 'hidden');
  p.load(0); p.load(1); assert.equal(next.style.visibility, 'visible');
  p.panel.destroy();
});

test('header update button renders only when onCheckUpdate is provided and ignores untrusted clicks', () => {
  function runWith(onCheckUpdate) {
    function element() {
      const events = new Map();
      return { style: {}, dataset: {}, scrollTop: 0,
        addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
        removeEventListener(type, fn) { events.get(type)?.delete(fn); },
        setAttribute() {}, remove() {}, hasPointerCapture() { return false; }, blur() {}
      };
    }
    const nodes = Object.fromEntries(['strong', 'section', '.body', 'header', '[data-theme-toggle]', '[aria-expanded]', '[data-update-check]'].map(k => [k, element()]));
    const shadow = { innerHTML: '', querySelector: k => nodes[k], querySelectorAll: () => [] };
    const doc = { documentElement: { appendChild() {} }, getElementById: () => null, addEventListener() {}, removeEventListener() {},
      createElement: () => Object.assign(element(), { attachShadow: () => shadow, getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 240 }) }) };
    const context = { document: doc, innerWidth: 1000, innerHeight: 800,
      localStorage: { getItem: () => null, setItem() {} },
      window: { addEventListener() {}, removeEventListener() {} },
      ResizeObserver: class { observe() {} disconnect() {} }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../extension/panel-theme.js'), 'utf8'), context);
    vm.runInNewContext(fs.readFileSync(require.resolve('../extension/floating-panel.js'), 'utf8'), context);
    const panel = context.MJFloatingPanel.create({ id: 'u-panel', title: 'Test', positionKey: 'u-pos', onCheckUpdate, onRender() {} });
    panel.mount();
    return { shadow, nodes, panel };
  }
  const without = runWith(undefined);
  assert.doesNotMatch(without.shadow.innerHTML, /<button[^>]+data-update-check/);
  without.panel.destroy();

  let clicks = 0;
  const withBtn = runWith(() => { clicks++; });
  assert.match(withBtn.shadow.innerHTML, /<button[^>]+data-update-check/);
  assert.match(withBtn.shadow.innerHTML, /<button[^>]+data-autoscale-toggle[^>]*><svg[^>]*>/);
  assert.doesNotMatch(withBtn.shadow.innerHTML, /data-autoscale-toggle[^>]*>随窗</);
  assert.match(withBtn.shadow.innerHTML, /:host\(\[data-collapsed\]\) \.card>header button\[data-theme-toggle\]\{display:none\}/);
  assert.match(withBtn.shadow.innerHTML, /\.card\{[^}]*height:auto;max-height:min\(68dvh, calc\(100dvh - 16px\)\)/);
  assert.match(withBtn.shadow.innerHTML, /:host\(\[data-custom-height\]\) \.card\{height:100%;max-height:calc\(100dvh - 16px\)\}/);
  withBtn.nodes['[data-update-check]'].onclick({ isTrusted: false });
  assert.equal(clicks, 0);
  withBtn.nodes['[data-update-check]'].onclick({ isTrusted: true });
  assert.equal(clicks, 1);
  withBtn.panel.destroy();
});

test('border and corner handles freely resize width and height, clamp bounds, persist size, and reset on double-click', () => {
  function interactiveFixture({ innerWidth = 1200, innerHeight = 800, stored = {} } = {}) {
    const store = new Map(Object.entries(stored));
    const winEvents = new Map();
    function element(extra = {}) {
      const events = new Map();
      return {
        style: {}, dataset: {}, scrollTop: 0, attrs: {},
        addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
        removeEventListener(type, fn) { events.get(type)?.delete(fn); },
        emit(type, event = {}) { for (const fn of [...(events.get(type) || [])]) fn(event); },
        setAttribute(k, v) { this.attrs[k] = v; },
        remove() { this.removed = true; },
        setPointerCapture() {}, releasePointerCapture() {}, hasPointerCapture() { return true; },
        ...extra
      };
    }
    const handles = Object.fromEntries(['n','s','e','w','nw','ne','sw','se'].map(dir => [dir, element({ dataset: { resize: dir } })]));
    const nodes = Object.fromEntries(['strong', 'section', '.body', 'header', '[data-theme-toggle]', '[aria-expanded]', '[data-autoscale-toggle]'].map(k => [k, element()]));
    const shadow = {
      innerHTML: '',
      querySelector: k => nodes[k],
      querySelectorAll: sel => sel === '[data-resize]' ? Object.values(handles) : []
    };
    let host;
    const parsePx = (v, fallback) => {
      const m = String(v || '').match(/(\d+(?:\.\d+)?)px/);
      return m ? Number(m[1]) : fallback;
    };
    const doc = {
      documentElement: { appendChild(el) { host = el; } },
      getElementById: () => null, addEventListener() {}, removeEventListener() {},
      createElement: () => Object.assign(element(), {
        attachShadow: () => shadow,
        getBoundingClientRect() {
          const w = parsePx(this.style.width, 352);
          const h = parsePx(this.style.height, 400);
          const l = parsePx(this.style.left, context.innerWidth - w - 18);
          const t = parsePx(this.style.top, 18);
          return { left: l, top: t, width: w, height: h };
        }
      })
    };
    const context = {
      document: doc, innerWidth, innerHeight,
      localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) },
      window: {
        addEventListener(type, fn) { if (!winEvents.has(type)) winEvents.set(type, new Set()); winEvents.get(type).add(fn); },
        removeEventListener(type, fn) { winEvents.get(type)?.delete(fn); }
      },
      ResizeObserver: class { observe() {} disconnect() {} }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../extension/panel-theme.js'), 'utf8'), context);
    vm.runInNewContext(fs.readFileSync(require.resolve('../extension/floating-panel.js'), 'utf8'), context);
    const panel = context.MJFloatingPanel.create({ id: 'r-panel', title: 'Test', positionKey: 'r-pos', onRender() {} });
    panel.mount();
    return {
      panel, host, handles, nodes, store, context,
      emitWindowResize(w, h) {
        context.innerWidth = w;
        context.innerHeight = h;
        for (const fn of [...(winEvents.get('resize') || [])]) fn();
      }
    };
  }

  const f = interactiveFixture();
  // Initial position: right-aligned 352px wide on 1200px viewport -> left=830, top=18, auto height capped at 68dvh.
  assert.equal(f.host.style.left, '830px');
  assert.equal(f.host.style.height, 'auto');
  assert.equal(f.host.dataset.customHeight, undefined);

  // Drag left border ('w') leftward by 100px -> width increases to 452, left shifts to 730, height remains auto.
  f.handles.w.emit('pointerdown', { button: 0, isPrimary: true, pointerId: 1, clientX: 830, clientY: 100, preventDefault() {} });
  f.host.emit('pointermove', { pointerId: 1, clientX: 730, clientY: 140, preventDefault() {} });
  f.host.emit('pointerup', { pointerId: 1 });
  assert.equal(f.host.style.width, '452px');
  assert.equal(f.host.style.left, '730px');
  assert.equal(f.host.style.height, 'auto');
  assert.equal(f.host.dataset.customHeight, undefined);

  // Drag bottom-right corner ('se') to grow width (+48 -> 500) and height (+120 -> 520), then clamp below MIN_WIDTH/MIN_HEIGHT.
  f.handles.se.emit('pointerdown', { button: 0, isPrimary: true, pointerId: 2, clientX: 1182, clientY: 418, preventDefault() {} });
  f.host.emit('pointermove', { pointerId: 2, clientX: 1190, clientY: 538, preventDefault() {} });
  f.host.emit('pointerup', { pointerId: 2 });
  assert.equal(f.host.style.width, '460px');
  assert.equal(f.host.style.height, '520px');
  assert.equal(f.host.dataset.customHeight, 'true');

  // Saved size survives reload.
  const savedSize = JSON.parse(f.store.get('r-pos-size-v2'));
  assert.equal(savedSize.width, 460);
  assert.equal(savedSize.height, 520);

  // Double-clicking a resize handle restores default width and auto height.
  f.handles.se.emit('dblclick', { preventDefault() {} });
  assert.equal(f.host.style.width, 'min(352px, calc(100vw - 16px))');
  assert.equal(f.host.style.height, 'auto');
  assert.equal(f.host.style.maxHeight, 'min(68dvh, calc(100dvh - 16px))');
  assert.equal(f.host.dataset.customHeight, undefined);
  f.panel.destroy();

  // Auto-scale toggle proportionally scales width, height, and edge alignment with viewport resize and restores cleanly.
  const a = interactiveFixture({
    innerWidth: 1600,
    innerHeight: 1000,
    stored: {
      'r-pos': JSON.stringify({ left: 1182, top: 20 }),
      'r-pos-size-v2': JSON.stringify({ width: 400, height: 600, ratios: null })
    }
  });
  // Enable auto-scale (captures w=400/1600=0.25, h=600/1000=0.60, right-pinned).
  a.nodes['[data-autoscale-toggle]'].onclick();
  assert.equal(a.nodes['[data-autoscale-toggle]'].attrs['aria-pressed'], 'true');
  assert.equal(a.store.get('r-pos-autoscale'), '1');

  // Shrink browser window to 1200x700 -> width scales to 300px, height scales to 420px.
  a.emitWindowResize(1200, 700);
  assert.equal(a.host.style.width, '300px');
  assert.equal(a.host.style.height, '420px');

  // Expand browser window back to 1600x1000 -> restores exact 400x600 without drift.
  a.emitWindowResize(1600, 1000);
  assert.equal(a.host.style.width, '400px');
  assert.equal(a.host.style.height, '600px');
  assert.equal(a.host.style.left, '1182px');

  // Turning auto-scale off stops proportional scaling on subsequent window resizes.
  a.nodes['[data-autoscale-toggle]'].onclick();
  assert.equal(a.nodes['[data-autoscale-toggle]'].attrs['aria-pressed'], 'false');
  a.emitWindowResize(1200, 700);
  assert.equal(a.host.style.width, 'min(400px, calc(100vw - 16px))');
  assert.equal(a.host.style.height, 'min(600px, calc(100dvh - 16px))');
  a.panel.destroy();
});
