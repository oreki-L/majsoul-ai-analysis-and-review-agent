/* Shared presentation preference; independent of game state and analysis. */
(function (root) {
  'use strict';
  const key = 'mj-panel-theme-v1', listeners = new Set();
  const icons = {
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    dark: '<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>'
  };
  const normalize = value => value === 'light' ? 'light' : 'dark';
  function read() { try { return normalize(localStorage.getItem(key)); } catch (_) { return 'dark'; } }
  let theme = read();
  function update(value) { theme = normalize(value); for (const listener of listeners) listener(); }
  function storage(event) { if (event.key === key || event.key === null) update(read()); }
  function toggle() {
    update(theme === 'dark' ? 'light' : 'dark');
    try { localStorage.setItem(key, theme); } catch (_) { /* The current page still supports switching. */ }
  }
  function attach(host) {
    if (!listeners.size) { theme = read(); window.addEventListener('storage', storage); }
    let button;
    const apply = () => {
      host.dataset.theme = theme;
      if (!button) return;
      const next = theme === 'dark' ? '白天' : '黑夜';
      button.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icons[theme]}</svg>`;
      button.setAttribute('aria-label', '切换到' + next + '模式');
      button.title = '切换到' + next + '模式';
    };
    listeners.add(apply); apply();
    return {
      bind(nextButton) { if (button) button.onclick = null; button = nextButton; button.onclick = toggle; apply(); },
      destroy() { if (button) button.onclick = null; listeners.delete(apply); if (!listeners.size) window.removeEventListener('storage', storage); }
    };
  }
  const css = `
    :host{--mj-bg:#151d21;--mj-surface:#1d272d;--mj-surface-soft:#233037;--mj-text:#ecf2f3;--mj-muted:#9eb6c2;--mj-border:#314149;--mj-hover:#2c3b43;--mj-accent:#5fc2be;--mj-accent-fg:#0f2426;--mj-accent-soft:rgba(95,194,190,.15);--mj-warn:#f0897d;--mj-ok:#6fd4b4;--mj-warning-bg:#382a20;--mj-alert-bg:#3c2524;--mj-shadow:0 12px 32px rgba(0,0,0,.45);--mj-scheme:dark;color-scheme:var(--mj-scheme)}
    :host([data-theme="light"]){--mj-bg:#f4f7f8;--mj-surface:#ffffff;--mj-surface-soft:#eaf0f2;--mj-text:#1a2c34;--mj-muted:#546a74;--mj-border:#cfdce1;--mj-hover:#e1ebee;--mj-accent:#146c6e;--mj-accent-fg:#ffffff;--mj-accent-soft:rgba(20,108,110,.1);--mj-warn:#b53d32;--mj-ok:#1b6f59;--mj-warning-bg:#fef3e2;--mj-alert-bg:#fdeceb;--mj-shadow:0 10px 28px rgba(15,35,45,.16);--mj-scheme:light}
    header button[data-theme-toggle]{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;padding:0;border:1px solid var(--mj-border);border-radius:6px;background:var(--mj-surface);color:var(--mj-muted);cursor:pointer;transition:background-color .14s ease,color .14s ease,border-color .14s ease}
    header button[data-theme-toggle]:hover{background:var(--mj-hover);color:var(--mj-text);border-color:var(--mj-accent)}
    header button[data-theme-toggle] svg{display:block;pointer-events:none}
  `;
  root.MJPanelTheme = { attach, css };
})(typeof globalThis !== 'undefined' ? globalThis : this);
