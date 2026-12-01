/* Generic movable UI surface. It knows nothing about collection or analysis. */
(function (root) {
  'use strict';
  function create(options) {
    let host, shadow, body, position = null, drag = null, collapsed = false, wide = false, ready = false;
    const pages = Array.isArray(options.pages) && options.pages.length ? options.pages : null;
    let activePage = pages ? pages[0].id : null;
    const cleanup = [];
    const widthKey = (options.positionKey || 'mj-panel') + '-wide';
    function save() {
      try { localStorage.setItem(options.positionKey, JSON.stringify(position)); } catch (_) {}
    }
    function applyPage(nextPage) {
      if (!pages || !host || !body) return;
      if (!pages.some(p => p.id === nextPage)) return;
      activePage = nextPage;
      host.dataset.page = activePage;
      body.dataset.page = activePage;
      const buttons = shadow?.querySelectorAll?.('[data-page-tab]') || [];
      for (const btn of buttons) {
        const current = btn.dataset.pageTab === activePage;
        btn.setAttribute('aria-selected', String(current));
        btn.setAttribute('aria-pressed', String(current));
      }
      body.scrollTop = 0;
    }
    function applyWidth() {
      if (!host) return;
      if (collapsed) {
        host.dataset.collapsed = 'true';
        host.style.width = 'auto';
      } else {
        delete host.dataset.collapsed;
        host.style.width = wide ? 'min(440px, calc(100vw - 16px))' : 'min(352px, calc(100vw - 16px))';
      }
    }
    function place(value = position) {
      if (!host || !ready) return;
      const rect = host.getBoundingClientRect();
      value ||= { left: innerWidth - rect.width - 18, top: 18 };
      position = {
        left: Math.max(8, Math.min(value.left, innerWidth - rect.width - 8)),
        top: Math.max(8, Math.min(value.top, innerHeight - rect.height - 8))
      };
      Object.assign(host.style, { left: position.left + 'px', top: position.top + 'px', right: 'auto' });
    }
    function finish(event) {
      if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.id)) return;
      const id = drag.id; drag = null; delete host.dataset.dragging;
      if (host.hasPointerCapture(id)) host.releasePointerCapture(id);
      save();
    }
    function render() {
      if (!body) return;
      const scroll = body.scrollTop;
      options.onRender(body, render);
      body.scrollTop = scroll;
      place();
    }
    function mount(container = document.documentElement) {
      if (host || document.getElementById(options.id)) return;
      host = document.createElement('div'); host.id = options.id;
      const theme = root.MJPanelTheme.attach(host);
      cleanup.push(() => theme.destroy());
      try { wide = localStorage.getItem(widthKey) === '1'; } catch (_) { wide = false; }
      Object.assign(host.style, { position: 'fixed', inset: 'auto', right: '18px', top: '18px', width: wide ? 'min(440px, calc(100vw - 16px))' : 'min(352px, calc(100vw - 16px))', zIndex: '2147483646', margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'visible', visibility: 'hidden' });
      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>
        :host{all:initial;font:13px/1.55 system-ui,-apple-system,"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;color:var(--mj-text, #ecf2f3)}:host::backdrop{background:transparent;pointer-events:none}
        *{box-sizing:border-box}.card{display:flex;flex-direction:column;max-height:calc(100dvh - 16px);background:var(--mj-bg, #151d21);border:1px solid var(--mj-border, #314149);border-radius:10px;box-shadow:var(--mj-shadow, 0 12px 32px rgba(0,0,0,.45));overflow:hidden}
        .card>header{display:flex;flex:none;gap:8px;align-items:center;padding:9px 12px;background:var(--mj-surface, #1d272d);cursor:grab;touch-action:none;user-select:none;border-bottom:1px solid var(--mj-border, #314149)}
        :host([data-collapsed]) .card{border-radius:999px}:host([data-collapsed]) .card>header{border-bottom:0;padding:7px 10px 7px 12px;gap:6px}
        :host([data-dragging]) .card>header{cursor:grabbing}
        .grip-icon{display:inline-flex;align-items:center;color:var(--mj-muted, #9eb6c2);opacity:.7;flex:none}
        .card>header strong{flex:1;min-width:0;font:650 13.5px/1.4 system-ui,-apple-system,"Microsoft YaHei UI",sans-serif;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .card>header button{font:500 12px/1.3 system-ui,"Microsoft YaHei UI",sans-serif;color:var(--mj-muted, #9eb6c2);background:var(--mj-surface-soft, #233037);border:1px solid var(--mj-border, #314149);border-radius:6px;padding:4px 8px;min-height:28px;cursor:pointer;transition:background-color .14s ease,color .14s ease,border-color .14s ease}
        .card>header button:hover{color:var(--mj-text, #ecf2f3);background:var(--mj-hover, #2c3b43);border-color:var(--mj-accent, #5fc2be)}
        .card>header button[data-width-toggle]{padding:0 7px;font-size:11px}:host([data-collapsed]) .card>header button[data-width-toggle]{display:none}
        .card>header button[data-update-check]{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0}:host([data-collapsed]) .card>header button[data-update-check]{display:none}
        .card>header button[data-update-check] svg{display:block;pointer-events:none}
        .page-tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:0;padding:0 12px;background:var(--mj-surface, #1d272d);border-bottom:1px solid var(--mj-border, #314149);flex:none}
        .page-tabs[hidden],:host([data-collapsed]) .page-tabs{display:none}
        .page-tabs button{font:600 12.5px/1.3 system-ui,"Microsoft YaHei UI",sans-serif;color:var(--mj-muted, #9eb6c2);background:transparent;border:0;border-bottom:2px solid transparent;border-radius:0;padding:8px 8px 7px;margin-bottom:-1px;cursor:pointer;transition:color .14s ease,border-color .14s ease,background-color .14s ease}
        .page-tabs button:hover{color:var(--mj-text, #ecf2f3)}
        .page-tabs button[aria-selected="true"]{color:var(--mj-accent, #5fc2be);border-bottom-color:var(--mj-accent, #5fc2be)}
        :host([data-page="analysis"]) .body>[data-naga-slot]{display:none}
        :host([data-page="tools"]) .body>[data-naga-slot]{display:block;padding:0 12px 12px}
        button:focus-visible{outline:2px solid var(--mj-accent, #5fc2be);outline-offset:2px}
        .body{min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--mj-border, #314149) transparent}.body[hidden]{display:none}
        ${root.MJPanelTheme.css}
      </style><section class="card"><header title="拖动标题栏移动，双击重置位置"><span class="grip-icon" aria-hidden="true"><svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.2"/><circle cx="7.5" cy="2.5" r="1.2"/><circle cx="2.5" cy="7" r="1.2"/><circle cx="7.5" cy="7" r="1.2"/><circle cx="2.5" cy="11.5" r="1.2"/><circle cx="7.5" cy="11.5" r="1.2"/></svg></span><strong></strong>${typeof options.onCheckUpdate === 'function' ? '<button type="button" data-update-check title="检查更新" aria-label="检查更新"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="m15.5 11.5-3.5-3.5-3.5 3.5"/><path d="M12 16V8"/></svg></button>' : ''}<button type="button" data-width-toggle title="切换窄版/宽版面板" aria-pressed="false"></button><button type="button" data-theme-toggle></button><button type="button" aria-expanded="true">收起</button></header>${pages ? `<nav class="page-tabs" role="tablist" aria-label="面板页面">${pages.map(p => `<button type="button" role="tab" data-page-tab="${p.id}" aria-selected="${p.id === activePage}">${p.label}</button>`).join('')}</nav>` : ''}<div class="body"></div></section>`;
      shadow.querySelector('strong').textContent = options.title;
      shadow.querySelector('section').setAttribute('aria-label', options.title);
      body = shadow.querySelector('.body');
      theme.bind(shadow.querySelector('[data-theme-toggle]'));
      const grip = shadow.querySelector('header'), toggle = shadow.querySelector('[aria-expanded]'), widthToggle = shadow.querySelector('[data-width-toggle]'), updateCheck = shadow.querySelector('[data-update-check]');
      if (updateCheck && typeof options.onCheckUpdate === 'function') {
        updateCheck.onclick = event => {
          if (event?.isTrusted === false) return;
          updateCheck.blur?.();
          options.onCheckUpdate();
        };
      }
      if (pages) {
        applyPage(activePage);
        const tabButtons = shadow.querySelectorAll?.('[data-page-tab]') || [];
        for (const btn of tabButtons) btn.onclick = () => { applyPage(btn.dataset.pageTab); place(); };
        body.addEventListener?.('mj-panel-page', event => {
          if (typeof event?.detail === 'string') { applyPage(event.detail); place(); }
        });
      }
      const syncWidthButton = () => {
        if (!widthToggle) return;
        widthToggle.textContent = wide ? '窄' : '宽';
        widthToggle.setAttribute('aria-pressed', String(wide));
        widthToggle.title = wide ? '切换为标准宽度' : '切换为宽版面板';
      };
      syncWidthButton();
      if (widthToggle) {
        widthToggle.onclick = () => {
          wide = !wide;
          try { localStorage.setItem(widthKey, wide ? '1' : '0'); } catch (_) {}
          applyWidth(); syncWidthButton(); place();
        };
      }
      toggle.onclick = () => {
        collapsed = !collapsed; body.hidden = collapsed;
        toggle.textContent = collapsed ? '展开' : '收起'; toggle.setAttribute('aria-expanded', String(!collapsed));
        applyWidth();
        render();
      };
      container.appendChild(host);
      try {
        const saved = JSON.parse(localStorage.getItem(options.positionKey));
        if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) position = saved;
      } catch (_) {}
      grip.addEventListener('dblclick', event => {
        if (event.target?.closest?.('button') || !ready) return;
        const rect = host.getBoundingClientRect();
        place({ left: innerWidth - rect.width - 18, top: 18 });
        save();
      });
      grip.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary || event.target.closest('button')) return;
        const rect = host.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
        host.setPointerCapture(event.pointerId); host.dataset.dragging = 'true'; event.preventDefault();
      });
      host.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        place({ left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y }); event.preventDefault();
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) host.addEventListener(type, finish);
      const resize = () => { place(); if (position) save(); };
      // Reopen in the top layer so even a fullscreen Canvas cannot cover the card.
      const fullscreen = () => {
        if (typeof host.showPopover !== 'function') return;
        if (document.fullscreenElement) {
          host.setAttribute('popover', 'manual');
          if (!host.matches(':popover-open')) host.showPopover();
        } else if (host.hasAttribute('popover')) {
          host.hidePopover(); host.removeAttribute('popover');
        }
        place();
      };
      const blur = () => finish();
      window.addEventListener('resize', resize); window.addEventListener('blur', blur);
      document.addEventListener('fullscreenchange', fullscreen);
      cleanup.push(() => window.removeEventListener('resize', resize), () => window.removeEventListener('blur', blur), () => document.removeEventListener('fullscreenchange', fullscreen));
      const observer = new ResizeObserver(() => { if (!drag) place(); });
      observer.observe(host); cleanup.push(() => observer.disconnect());
      render(); fullscreen();
      // Styles stay mounted across renders. Do not measure or reveal the initial
      // unstyled content: its temporary height can also corrupt the saved position.
      const mountedHost = host;
      const pendingStyles = new Set([...shadow.querySelectorAll('link[rel="stylesheet"]')].filter(link => !link.sheet));
      const reveal = () => {
        if (host !== mountedHost || pendingStyles.size) return;
        ready = true; place(); host.style.visibility = 'visible';
      };
      for (const link of pendingStyles) {
        const settled = () => { pendingStyles.delete(link); reveal(); };
        link.addEventListener('load', settled, { once: true });
        link.addEventListener('error', settled, { once: true });
        cleanup.push(() => { link.removeEventListener('load', settled); link.removeEventListener('error', settled); });
      }
      reveal(); return host;
    }
    return { mount, render, destroy() { cleanup.splice(0).forEach(fn => fn()); host?.remove(); host = null; shadow = null; body = null; ready = false; } };
  }
  root.MJFloatingPanel = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
