(function (root) {
  'use strict';

  function get(host = root) {
    if (!host) return null;
    if (host.browser && host.browser.runtime) return host.browser;
    return host.chrome || null;
  }

  function available(host = root) {
    return !!get(host)?.runtime?.id;
  }

  function extensionOrigin(host = root) {
    const url = get(host)?.runtime?.getURL?.('');
    if (!url) return '';
    try {
      const parsed = new URL(url);
      if (parsed.origin && parsed.origin !== 'null') return parsed.origin;
      if (parsed.protocol && parsed.host) return `${parsed.protocol}//${parsed.host}`;
      return '';
    } catch (_) {
      return '';
    }
  }

  function isOptionsSender(sender, host = root) {
    const ext = get(host);
    if (!ext?.runtime?.id || sender?.id !== ext.runtime.id) return false;
    const optionsUrl = ext.runtime.getURL?.('options.html');
    if (!optionsUrl || sender.url !== optionsUrl) return false;
    if (sender.frameId !== 0 && sender.frameId !== undefined) return false;
    const origin = extensionOrigin(host);
    if (sender.origin && (sender.origin === 'null' || (origin && sender.origin !== origin))) return false;
    return true;
  }

  function lockTrustedStorage(storageArea) {
    if (typeof storageArea?.setAccessLevel !== 'function') return Promise.resolve(false);
    try {
      return Promise.resolve(storageArea.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })).then(() => true, () => false);
    } catch (_) {
      return Promise.resolve(false);
    }
  }

  function targetBrowser(host = root) {
    if (extensionOrigin(host).startsWith('moz-extension:')) return 'firefox';
    try {
      if (get(host)?.runtime?.getManifest?.()?.browser_specific_settings?.gecko) return 'firefox';
    } catch (_) {}
    return 'chromium';
  }

  const runtime = (host = root) => get(host)?.runtime || null;
  const storage = (host = root) => get(host)?.storage || null;
  const permissions = (host = root) => get(host)?.permissions || null;
  const tabs = (host = root) => get(host)?.tabs || null;
  const alarms = (host = root) => get(host)?.alarms || null;

  const api = Object.freeze({
    get,
    available,
    extensionOrigin,
    isOptionsSender,
    lockTrustedStorage,
    targetBrowser,
    runtime,
    storage,
    permissions,
    tabs,
    alarms,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MJBrowserApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
