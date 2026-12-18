/* Generic movable UI surface. It knows nothing about collection or analysis. */
(function (root) {
  'use strict';
  function create(options) {
    let host, shadow, body, position = null, drag = null, resizing = null, collapsed = false, ready = false;
    let size = { width: null, height: null }, autoScale = false, ratios = null;
    const MIN_WIDTH = 280, MIN_HEIGHT = 200, MARGIN = 8;
    const pages = Array.isArray(options.pages) && options.pages.length ? options.pages : null;
    let activePage = pages ? pages[0].id : null;
    const cleanup = [];
    const baseKey = options.positionKey || 'mj-panel';
    const widthKey = baseKey + '-wide';
    const sizeKey = baseKey + '-size-v2';
    const autoScaleKey = baseKey + '-autoscale';
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const maxBounds = () => ({
      maxW: Math.max(160, innerWidth - MARGIN * 2),
      maxH: Math.max(120, innerHeight - MARGIN * 2),
      minW: Math.min(MIN_WIDTH, Math.max(160, innerWidth - MARGIN * 2)),
      minH: Math.min(MIN_HEIGHT, Math.max(120, innerHeight - MARGIN * 2))
    });
    function defaultWidth() {
      let legacyWide = false;
      try { legacyWide = localStorage.getItem(widthKey) === '1'; } catch (_) {}
      return legacyWide ? 440 : 352;
    }
    function save() {
      try { localStorage.setItem(options.positionKey, JSON.stringify(position)); } catch (_) {}
    }
    function saveSize() {
      try {
        localStorage.setItem(sizeKey, JSON.stringify({
          width: Number.isFinite(size.width) ? Math.round(size.width) : null,
          height: Number.isFinite(size.height) ? Math.round(size.height) : null,
          ratios: ratios ? { ...ratios } : null
        }));
      } catch (_) {}
    }
    function saveAutoScale() {
      try { localStorage.setItem(autoScaleKey, autoScale ? '1' : '0'); } catch (_) {}
    }
    function captureRatios(rect) {
      if (!rect || innerWidth <= 0 || innerHeight <= 0) return;
      const availX = Math.max(0, innerWidth - rect.width - MARGIN * 2);
      const availY = Math.max(0, innerHeight - rect.height - MARGIN * 2);
      ratios = {
        w: clamp(rect.width / innerWidth, 0.1, 1),
        h: Number.isFinite(size.height) ? clamp(rect.height / innerHeight, 0.1, 1) : null,
        x: availX > 0 ? clamp((rect.left - MARGIN) / availX, 0, 1) : 1,
        y: availY > 0 ? clamp((rect.top - MARGIN) / availY, 0, 1) : 0
      };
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
    function applySize({ fromWindowResize = false } = {}) {
      if (!host) return;
      if (collapsed) {
        host.dataset.collapsed = 'true';
        delete host.dataset.customHeight;
        host.style.width = 'auto';
        host.style.height = 'auto';
        host.style.maxHeight = 'none';
        return;
      }
      delete host.dataset.collapsed;
      const { minW, minH, maxW, maxH } = maxBounds();
      if (autoScale && ratios && Number.isFinite(ratios.w)) {
        const nextW = clamp(Math.round(ratios.w * innerWidth), minW, maxW);
        host.style.width = nextW + 'px';
        size.width = nextW;
        if (Number.isFinite(ratios.h)) {
          const nextH = clamp(Math.round(ratios.h * innerHeight), minH, maxH);
          host.dataset.customHeight = 'true';
          host.style.maxHeight = `calc(100dvh - ${MARGIN * 2}px)`;
          host.style.height = nextH + 'px';
          size.height = nextH;
        } else {
          delete host.dataset.customHeight;
          host.style.height = 'auto';
          host.style.maxHeight = `min(68dvh, calc(100dvh - ${MARGIN * 2}px))`;
        }
        if (fromWindowResize && ready) {
          const rect = host.getBoundingClientRect();
          const effW = nextW;
          const effH = Number.isFinite(ratios.h) ? size.height : rect.height;
          const availX = Math.max(0, innerWidth - effW - MARGIN * 2);
          const availY = Math.max(0, innerHeight - effH - MARGIN * 2);
          place({
            left: Math.round(MARGIN + (Number.isFinite(ratios.x) ? ratios.x : 1) * availX),
            top: Math.round(MARGIN + (Number.isFinite(ratios.y) ? ratios.y : 0) * availY)
          });
        }
        return;
      }
      const w = Number.isFinite(size.width) ? clamp(Math.round(size.width), minW, maxW) : defaultWidth();
      host.style.width = `min(${w}px, calc(100vw - ${MARGIN * 2}px))`;
      if (Number.isFinite(size.height)) {
        const h = clamp(Math.round(size.height), minH, maxH);
        host.dataset.customHeight = 'true';
        host.style.maxHeight = `calc(100dvh - ${MARGIN * 2}px)`;
        host.style.height = `min(${h}px, calc(100dvh - ${MARGIN * 2}px))`;
      } else {
        delete host.dataset.customHeight;
        host.style.height = 'auto';
        host.style.maxHeight = `min(68dvh, calc(100dvh - ${MARGIN * 2}px))`;
      }
    }
    function place(value = position) {
      if (!host || !ready) return;
      const rect = host.getBoundingClientRect();
      value ||= { left: innerWidth - rect.width - 18, top: 18 };
      position = {
        left: Math.max(MARGIN, Math.min(value.left, innerWidth - rect.width - MARGIN)),
        top: Math.max(MARGIN, Math.min(value.top, innerHeight - rect.height - MARGIN))
      };
      Object.assign(host.style, { left: position.left + 'px', top: position.top + 'px', right: 'auto' });
    }
    function finish(event) {
      if (drag && (event?.pointerId === undefined || event.pointerId === drag.id)) {
        const id = drag.id; drag = null; delete host.dataset.dragging;
        if (host.hasPointerCapture?.(id)) host.releasePointerCapture?.(id);
        if (ready && !collapsed) { captureRatios(host.getBoundingClientRect()); saveSize(); }
        save();
      }
      if (resizing && (event?.pointerId === undefined || event.pointerId === resizing.id)) {
        const id = resizing.id; resizing = null; delete host.dataset.resizing;
        if (host.hasPointerCapture?.(id)) host.releasePointerCapture?.(id);
        if (ready && !collapsed) { captureRatios(host.getBoundingClientRect()); }
        saveSize();
        save();
      }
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
      size = { width: null, height: null };
      ratios = null;
      autoScale = false;
      try { autoScale = localStorage.getItem(autoScaleKey) === '1'; } catch (_) { autoScale = false; }
      try {
        const savedSize = JSON.parse(localStorage.getItem(sizeKey));
        if (savedSize && typeof savedSize === 'object') {
          if (Number.isFinite(savedSize.width) && savedSize.width >= 160) size.width = savedSize.width;
          if (Number.isFinite(savedSize.height) && savedSize.height >= 120) size.height = savedSize.height;
          if (savedSize.ratios && Number.isFinite(savedSize.ratios.w)) {
            ratios = {
              w: savedSize.ratios.w,
              h: Number.isFinite(savedSize.ratios.h) ? savedSize.ratios.h : null,
              x: Number.isFinite(savedSize.ratios.x) ? savedSize.ratios.x : null,
              y: Number.isFinite(savedSize.ratios.y) ? savedSize.ratios.y : null
            };
          }
        }
      } catch (_) {}
      Object.assign(host.style, { position: 'fixed', inset: 'auto', right: '18px', top: '18px', bottom: 'auto', height: 'auto', minHeight: '0', maxHeight: `min(68dvh, calc(100dvh - ${MARGIN * 2}px))`, zIndex: '2147483646', margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'visible', visibility: 'hidden' });
      applySize();
      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>
        :host{all:initial;font:13px/1.55 system-ui,-apple-system,"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;color:var(--mj-text, #ecf2f3)}:host::backdrop{background:transparent;pointer-events:none}
        *{box-sizing:border-box}.card{display:flex;flex-direction:column;height:auto;max-height:min(68dvh, calc(100dvh - 16px));background:var(--mj-bg, #151d21);border:1px solid var(--mj-border, #314149);border-radius:10px;box-shadow:var(--mj-shadow, 0 12px 32px rgba(0,0,0,.45));overflow:hidden}
        :host([data-custom-height]) .card{height:100%;max-height:calc(100dvh - 16px)}
        .card>header{display:flex;flex:none;gap:6px;align-items:center;padding:9px 12px;background:var(--mj-surface, #1d272d);cursor:grab;touch-action:none;user-select:none;border-bottom:1px solid var(--mj-border, #314149)}
        :host([data-collapsed]) .card{height:auto;border-radius:999px}:host([data-collapsed]) .card>header{border-bottom:0;padding:7px 10px 7px 12px;gap:6px}
        :host([data-dragging]) .card>header{cursor:grabbing}
        :host([data-resizing]) .card{user-select:none}
        .grip-icon{display:inline-flex;align-items:center;color:var(--mj-muted, #9eb6c2);opacity:.7;flex:none}
        .card>header strong{flex:1;min-width:0;font:650 13.5px/1.4 system-ui,-apple-system,"Microsoft YaHei UI",sans-serif;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .card>header button{font:500 12px/1.3 system-ui,"Microsoft YaHei UI",sans-serif;color:var(--mj-muted, #9eb6c2);background:var(--mj-surface-soft, #233037);border:1px solid var(--mj-border, #314149);border-radius:6px;padding:4px 8px;min-height:28px;cursor:pointer;transition:background-color .14s ease,color .14s ease,border-color .14s ease}
        .card>header button:hover{color:var(--mj-text, #ecf2f3);background:var(--mj-hover, #2c3b43);border-color:var(--mj-accent, #5fc2be)}
        .card>header button[data-autoscale-toggle]{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0}
        .card>header button[data-autoscale-toggle] svg{display:block;pointer-events:none}
        .card>header button[data-autoscale-toggle][aria-pressed="true"]{border-color:var(--mj-accent, #5fc2be);color:var(--mj-accent, #5fc2be);background:var(--mj-accent-soft, rgba(95,194,190,.15))}
        :host([data-collapsed]) .card>header button[data-autoscale-toggle]{display:none}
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
        .body{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--mj-border, #314149) transparent}.body[hidden]{display:none}
        .resize-handle{position:absolute;z-index:4;touch-action:none;user-select:none}
        .resize-handle[data-resize="n"]{top:-3px;left:10px;right:10px;height:7px;cursor:ns-resize}
        .resize-handle[data-resize="s"]{bottom:-3px;left:10px;right:10px;height:7px;cursor:ns-resize}
        .resize-handle[data-resize="w"]{left:-3px;top:10px;bottom:10px;width:7px;cursor:ew-resize}
        .resize-handle[data-resize="e"]{right:-3px;top:10px;bottom:10px;width:7px;cursor:ew-resize}
        .resize-handle[data-resize="nw"]{top:-4px;left:-4px;width:14px;height:14px;cursor:nwse-resize}
        .resize-handle[data-resize="ne"]{top:-4px;right:-4px;width:14px;height:14px;cursor:nesw-resize}
        .resize-handle[data-resize="sw"]{bottom:-4px;left:-4px;width:14px;height:14px;cursor:nesw-resize}
        .resize-handle[data-resize="se"]{bottom:-4px;right:-4px;width:14px;height:14px;cursor:nwse-resize}
        .resize-handle[data-resize="e"]::after,.resize-handle[data-resize="w"]::after{content:"";position:absolute;top:12px;bottom:12px;left:50%;width:2px;transform:translateX(-50%);border-radius:2px;background:var(--mj-accent, #5fc2be);opacity:0;transition:opacity .14s ease}
        .resize-handle[data-resize="n"]::after,.resize-handle[data-resize="s"]::after{content:"";position:absolute;left:12px;right:12px;top:50%;height:2px;transform:translateY(-50%);border-radius:2px;background:var(--mj-accent, #5fc2be);opacity:0;transition:opacity .14s ease}
        .resize-handle:hover::after{opacity:.75}
        .resize-handle[data-resize="se"]::after{content:"";position:absolute;right:5px;bottom:5px;width:8px;height:8px;border-right:2px solid var(--mj-muted, #9eb6c2);border-bottom:2px solid var(--mj-muted, #9eb6c2);border-bottom-right-radius:2px;opacity:.55;transition:opacity .14s ease,border-color .14s ease}
        .resize-handle[data-resize="se"]:hover::after,:host([data-resizing="se"]) .resize-handle[data-resize="se"]::after{opacity:1;border-color:var(--mj-accent, #5fc2be)}
        :host([data-collapsed]) .resize-handle{display:none}
        ${root.MJPanelTheme.css}
        :host([data-collapsed]) .card>header button[data-theme-toggle]{display:none}
      </style><section class="card"><header title="拖动标题栏移动，双击重置位置；拖边框可调大小"><span class="grip-icon" aria-hidden="true"><svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.2"/><circle cx="7.5" cy="2.5" r="1.2"/><circle cx="2.5" cy="7" r="1.2"/><circle cx="7.5" cy="7" r="1.2"/><circle cx="2.5" cy="11.5" r="1.2"/><circle cx="7.5" cy="11.5" r="1.2"/></svg></span><strong></strong>${typeof options.onCheckUpdate === 'function' ? '<button type="button" data-update-check title="检查更新" aria-label="检查更新"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="m15.5 11.5-3.5-3.5-3.5 3.5"/><path d="M12 16V8"/></svg></button>' : ''}<button type="button" data-autoscale-toggle aria-pressed="false" aria-label="跟随浏览器窗口自动伸缩"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 4h5v5M20 4l-6 6M9 20H4v-5M4 20l6-6"/></svg></button><button type="button" data-theme-toggle></button><button type="button" aria-expanded="true">收起</button></header>${pages ? `<nav class="page-tabs" role="tablist" aria-label="面板页面">${pages.map(p => `<button type="button" role="tab" data-page-tab="${p.id}" aria-selected="${p.id === activePage}">${p.label}</button>`).join('')}</nav>` : ''}<div class="body"></div></section>${['n','s','e','w','nw','ne','sw','se'].map(dir => `<div class="resize-handle" data-resize="${dir}" aria-hidden="true" title="拖动调整大小，双击恢复默认尺寸"></div>`).join('')}`;
      shadow.querySelector('strong').textContent = options.title;
      shadow.querySelector('section').setAttribute('aria-label', options.title);
      body = shadow.querySelector('.body');
      theme.bind(shadow.querySelector('[data-theme-toggle]'));
      const grip = shadow.querySelector('header'), toggle = shadow.querySelector('[aria-expanded]'), autoScaleToggle = shadow.querySelector('[data-autoscale-toggle]'), updateCheck = shadow.querySelector('[data-update-check]');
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
      const syncAutoScaleButton = () => {
        if (!autoScaleToggle) return;
        const label = autoScale ? '跟随浏览器窗口自动伸缩：已开启（点击关闭）' : '跟随浏览器窗口自动伸缩：已关闭（点击开启）';
        autoScaleToggle.setAttribute('aria-pressed', String(autoScale));
        autoScaleToggle.setAttribute('aria-label', label);
        autoScaleToggle.title = label;
      };
      syncAutoScaleButton();
      if (autoScaleToggle) {
        autoScaleToggle.onclick = () => {
          autoScale = !autoScale;
          if (autoScale && ready && !collapsed) {
            captureRatios(host.getBoundingClientRect());
            saveSize();
          }
          saveAutoScale();
          syncAutoScaleButton();
          applySize();
          place();
        };
      }
      toggle.onclick = () => {
        collapsed = !collapsed; body.hidden = collapsed;
        toggle.textContent = collapsed ? '展开' : '收起'; toggle.setAttribute('aria-expanded', String(!collapsed));
        applySize();
        render();
      };
      for (const handle of shadow.querySelectorAll?.('[data-resize]') || []) {
        const dir = handle?.dataset?.resize;
        if (!dir) continue;
        handle.addEventListener('pointerdown', event => {
          if (event.button !== 0 || !event.isPrimary || collapsed || !ready) return;
          const rect = host.getBoundingClientRect();
          resizing = {
            id: event.pointerId, dir, x: event.clientX, y: event.clientY,
            left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height,
            width: rect.width, height: rect.height
          };
          host.setPointerCapture?.(event.pointerId);
          host.dataset.resizing = dir;
          event.preventDefault();
        });
        handle.addEventListener('dblclick', event => {
          if (collapsed || !ready) return;
          event.preventDefault();
          size = { width: null, height: null };
          ratios = null;
          applySize();
          place();
          if (autoScale) captureRatios(host.getBoundingClientRect());
          saveSize();
          save();
        });
      }
      container.appendChild(host);
      try {
        const saved = JSON.parse(localStorage.getItem(options.positionKey));
        if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) position = saved;
      } catch (_) {}
      grip.addEventListener('dblclick', event => {
        if (event.target?.closest?.('button') || !ready) return;
        const rect = host.getBoundingClientRect();
        place({ left: innerWidth - rect.width - 18, top: 18 });
        if (!collapsed) { captureRatios(host.getBoundingClientRect()); saveSize(); }
        save();
      });
      grip.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary || event.target.closest?.('button')) return;
        const rect = host.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
        host.setPointerCapture?.(event.pointerId); host.dataset.dragging = 'true'; event.preventDefault();
      });
      host.addEventListener('pointermove', event => {
        if (drag && drag.id === event.pointerId) {
          place({ left: drag.left + event.clientX - drag.x, top: drag.top + event.clientY - drag.y });
          event.preventDefault();
          return;
        }
        if (resizing && resizing.id === event.pointerId) {
          const dx = event.clientX - resizing.x, dy = event.clientY - resizing.y;
          const { minW, minH } = maxBounds();
          let nextLeft = resizing.left, nextTop = resizing.top;
          let nextW = resizing.width, nextH = resizing.height;
          const hasH = resizing.dir.includes('e') || resizing.dir.includes('w');
          const hasV = resizing.dir.includes('n') || resizing.dir.includes('s');
          if (resizing.dir.includes('e')) {
            const maxW = Math.max(minW, innerWidth - MARGIN - nextLeft);
            nextW = clamp(Math.round(resizing.width + dx), minW, maxW);
          } else if (resizing.dir.includes('w')) {
            const maxW = Math.max(minW, resizing.right - MARGIN);
            nextW = clamp(Math.round(resizing.width - dx), minW, maxW);
            nextLeft = resizing.right - nextW;
          }
          if (resizing.dir.includes('s')) {
            const maxH = Math.max(minH, innerHeight - MARGIN - nextTop);
            nextH = clamp(Math.round(resizing.height + dy), minH, maxH);
          } else if (resizing.dir.includes('n')) {
            const maxH = Math.max(minH, resizing.bottom - MARGIN);
            nextH = clamp(Math.round(resizing.height - dy), minH, maxH);
            nextTop = resizing.bottom - nextH;
          }
          if (hasH) { size.width = nextW; host.style.width = nextW + 'px'; }
          if (hasV) { size.height = nextH; host.dataset.customHeight = 'true'; host.style.maxHeight = `calc(100dvh - ${MARGIN * 2}px)`; host.style.height = nextH + 'px'; }
          position = {
            left: Math.max(MARGIN, Math.min(nextLeft, innerWidth - (hasH ? nextW : resizing.width) - MARGIN)),
            top: Math.max(MARGIN, Math.min(nextTop, innerHeight - (hasV ? nextH : resizing.height) - MARGIN))
          };
          Object.assign(host.style, { left: position.left + 'px', top: position.top + 'px', right: 'auto' });
          event.preventDefault();
        }
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) host.addEventListener(type, finish);
      const resize = () => {
        if (autoScale && !collapsed) {
          if (!ratios && ready) captureRatios(host.getBoundingClientRect());
          applySize({ fromWindowResize: true });
        } else {
          applySize();
          place();
        }
        if (position) save();
      };
      // Reopen in the top layer so even a fullscreen Canvas cannot cover the card.
      const fullscreen = () => {
        if (typeof host.showPopover !== 'function') return;
        if (document.fullscreenElement) {
          host.setAttribute('popover', 'manual');
          if (!host.matches(':popover-open')) host.showPopover();
        } else if (host.hasAttribute('popover')) {
          host.hidePopover(); host.removeAttribute('popover');
        }
        resize();
      };
      const blur = () => finish();
      window.addEventListener('resize', resize); window.addEventListener('blur', blur);
      document.addEventListener('fullscreenchange', fullscreen);
      cleanup.push(() => window.removeEventListener('resize', resize), () => window.removeEventListener('blur', blur), () => document.removeEventListener('fullscreenchange', fullscreen));
      const observer = new ResizeObserver(() => { if (!drag && !resizing) place(); });
      observer.observe(host); cleanup.push(() => observer.disconnect());
      render(); fullscreen();
      // Styles stay mounted across renders. Do not measure or reveal the initial
      // unstyled content: its temporary height can also corrupt the saved position.
      const mountedHost = host;
      const pendingStyles = new Set([...shadow.querySelectorAll('link[rel="stylesheet"]')].filter(link => !link.sheet));
      const reveal = () => {
        if (host !== mountedHost || pendingStyles.size) return;
        ready = true;
        if (autoScale && ratios && !collapsed) {
          applySize({ fromWindowResize: true });
        } else {
          place();
          if (autoScale && !ratios && !collapsed) captureRatios(host.getBoundingClientRect());
        }
        host.style.visibility = 'visible';
      };
      for (const link of pendingStyles) {
        const settled = () => { pendingStyles.delete(link); reveal(); };
        link.addEventListener('load', settled, { once: true });
        link.addEventListener('error', settled, { once: true });
        cleanup.push(() => { link.removeEventListener('load', settled); link.removeEventListener('error', settled); });
      }
      reveal(); return host;
    }
    return { mount, render, destroy() { cleanup.splice(0).forEach(fn => fn()); drag = null; resizing = null; host?.remove(); host = null; shadow = null; body = null; ready = false; } };
  }
  root.MJFloatingPanel = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
