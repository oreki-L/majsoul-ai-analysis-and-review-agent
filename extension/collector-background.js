'use strict';
if (typeof importScripts === 'function') {
  importScripts('browser-api.js', 'history.js', 'history-storage.js');
}
MJBrowserApi.lockTrustedStorage(MJBrowserApi.get()?.storage?.local);
