(function (root) {
  'use strict';
  const busy = new Set();
  const actions = new WeakMap();
  const ext = () => root.MJBrowserApi?.get?.(root) || (root.browser?.runtime ? root.browser : root.chrome);
  function createShareIcon(doc) {
    if (typeof doc?.createElementNS !== 'function') return null;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of [
      ['circle', { cx: '12', cy: '3.2', r: '1.8' }],
      ['circle', { cx: '4', cy: '8', r: '1.8' }],
      ['circle', { cx: '12', cy: '12.8', r: '1.8' }],
      ['line', { x1: '5.6', y1: '7.1', x2: '10.4', y2: '4.1' }],
      ['line', { x1: '5.6', y1: '8.9', x2: '10.4', y2: '11.9' }],
    ]) {
      const node = doc.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.appendChild(node);
    }
    return svg;
  }
  function action(anchor, label, message, report, failure, { title = '', shareIcon = false } = {}) {
    if (!anchor) return;
    let button = actions.get(anchor);
    if (!button) {
      button = anchor.ownerDocument.createElement('button');
      button.type = 'button';
      const icon = shareIcon && typeof button.append === 'function' ? createShareIcon(anchor.ownerDocument) : null;
      if (icon) {
        button.className = 'analysis-share-btn';
        const span = anchor.ownerDocument.createElement('span');
        span.textContent = label;
        button.append(icon, span);
      } else {
        button.textContent = label;
      }
      if (title) button.title = title;
      actions.set(anchor, button);
      anchor.after(button);
    }
    button.onclick = async event => {
      if (!event.isTrusted || !button.isConnected || busy.has(message.type)) return;
      busy.add(message.type);
      button.disabled = true;
      try {
        const response = await Promise.resolve(ext()?.runtime?.sendMessage(message)).catch(() => null);
        if (!response?.ok && button.isConnected) report(response?.code === 'disabled'
          ? '请先在扩展设置的“聊天分享”中开启发送。' : failure(response));
      } finally {
        busy.delete(message.type);
        button.disabled = false;
      }
    };
  }
  root.majsoulAddon = Object.freeze({
    reviewActions(anchor, groupKey, report) {
      action(anchor, '分享摘要…', { type: 'chat:prepare-share', groupKey }, report, response => response?.code === 'unavailable'
        ? '没有可核实的赛后摘要。仅支持已结算对局或已导入的离线复盘。' : '无法打开分享预览，请重试。');
    },
    settingsActions(anchor, report) {
      action(anchor, '终局战绩分享', { type: 'chat:offer-match-source' }, report, () => '无法开启当前标签页的终局战绩分享，请重试。', {
        title: '绑定当前雀魂标签页，整场对局结束后自动将战绩摘要分享到已配置的飞书群或 Webhook。',
        shareIcon: true
      });
    },
  });
})(globalThis);
