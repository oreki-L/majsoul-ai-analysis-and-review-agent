(function (root) {
  'use strict';
  const states = { 'not-installed': '未安装', installed: '已安装', invalid: '安装校验未通过', installing: '正在安装', removing: '正在删除', starting: '正在启动', running: '运行中', error: '操作失败', stopped: '未运行', stopping: '正在停止' };
  const verificationLabels = { 'verified-experimental': '限定人工局面已验证，实验接入', verified: '已通过目录指定验证', unverified: '待验证，不可运行', pending: '待验证，不可运行' };
  const stageLabels = { install: '正在下载并安装模型与运行环境（首次可能需要几分钟）', 'verify-model': '正在校验模型文件', 'verify-runtime': '正在校验完整运行环境（首次可能较慢）', 'load-model': '正在加载模型', warmup: '正在检查模型推理', listen: '正在开启分析接口' };
  function size(bytes) { return Number.isFinite(bytes) ? (bytes / 1048576).toFixed(1) + ' MiB' : '大小待确认'; }
  function actions(model, snapshot, sending = false) {
    const busy = sending || snapshot.operation?.state === 'running' || ['starting', 'stopping'].includes(snapshot.bridge?.state);
    const running = snapshot.bridge?.state === 'running' && snapshot.bridge.profile === model.id;
    return { install: !busy && model.installable === true && !model.installed, remove: !busy && model.installed === true && !running,
      start: !busy && model.installed === true && model.installable === true && !running && model.state !== 'invalid', running };
  }
  function safeLink(value) { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch (_) { return null; } }
  const api = { actions, size, safeLink };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  const $ = id => document.getElementById(id);
  let sessionConnected = false, reusedLaunch = false;
  let managementToken = '', snapshot = null, timer = null, sending = false, generation = 0, modelView = null, holdMessageUntil = 0;
  function message(value, error = false, { holdMs = 0 } = {}) {
    $('message').textContent = value || '';
    $('message').classList.toggle('error', Boolean(error && value));
    holdMessageUntil = holdMs > 0 && value ? Date.now() + holdMs : 0;
  }
  function el(tag, value, className) { const node = document.createElement(tag); if (value != null) node.textContent = value; if (className) node.className = className; return node; }
  function detail(list, key, value) { list.append(el('dt', key), el('dd', value || '未提供')); }
  const themeKey = 'mj-model-manager-theme-v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function buildThemeIcon(dark) {
    if (typeof document.createElementNS !== 'function') return null;
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.7'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false']]) {
      svg.setAttribute(k, v);
    }
    if (dark) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z');
      svg.appendChild(path);
    } else {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', '12');
      circle.setAttribute('cy', '12');
      circle.setAttribute('r', '4');
      const rays = document.createElementNS(SVG_NS, 'path');
      rays.setAttribute('d', 'M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42');
      svg.appendChild(circle);
      svg.appendChild(rays);
    }
    return svg;
  }
  function applyTheme(next) {
    const mode = next === 'dark' ? 'dark' : 'light';
    try { if (document.documentElement?.dataset) document.documentElement.dataset.theme = mode; } catch (_) {}
    const btn = $('themeToggle');
    if (btn) {
      const icon = buildThemeIcon(mode === 'dark');
      if (icon && typeof btn.replaceChildren === 'function') btn.replaceChildren(icon);
      else btn.textContent = mode === 'dark' ? '浅色' : '深色';
      const label = mode === 'dark' ? '切换到白天模式' : '切换到黑夜模式';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
  }
  try {
    const saved = root.localStorage?.getItem(themeKey);
    const prefersDark = root.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'));
  } catch (_) {}
  if ($('themeToggle')) {
    $('themeToggle').onclick = () => {
      const current = document.documentElement?.dataset?.theme === 'dark' ? 'dark' : 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { root.localStorage?.setItem(themeKey, next); } catch (_) {}
    };
  }
  for (const [toggleId, inputId, fieldLabel] of [['toggleManagementToken', 'managementToken', '管理 Token'], ['toggleAnalysisToken', 'analysisToken', '分析 Token']]) {
    const toggleBtn = $(toggleId), input = $(inputId);
    if (toggleBtn && input) {
      toggleBtn.onclick = () => {
        const revealed = input.type === 'text';
        input.type = revealed ? 'password' : 'text';
        toggleBtn.setAttribute('aria-pressed', String(!revealed));
        toggleBtn.setAttribute('aria-label', (revealed ? '显示' : '隐藏') + fieldLabel);
        toggleBtn.title = revealed ? '显示' : '隐藏';
      };
    }
  }
  async function request(path, method = 'GET', body = {}) {
    const response = await fetch(path, { method, headers: { ...(managementToken ? { Authorization: 'Bearer ' + managementToken } : {}), 'X-Manager-Request': '1', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}), cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
    let data; try { data = await response.json(); } catch (_) { throw new Error('管理服务返回了无法识别的响应。'); }
    if (!response.ok) throw Object.assign(new Error('操作未完成：' + (data.error || 'HTTP ' + response.status)), { status: response.status, code: data.error });
    if (data.format !== 'local-model-manager-v1' || !Array.isArray(data.models)) throw new Error('管理服务协议不匹配，请核对项目版本。');
    return data;
  }
  function render() {
    if (!snapshot) return;
    $('access').hidden = true;
    $('workspace').hidden = false; $('connection').textContent = '已连接'; $('connection').classList?.toggle?.('connected', true); if ($('connection').dataset) $('connection').dataset.active = 'true'; $('disconnect').hidden = false; if ($('assetsSection')) $('assetsSection').hidden = false;
    const pairing = $('pairing'); pairing.replaceChildren();
    const busy = sending || snapshot.operation?.state === 'running' || ['starting', 'stopping'].includes(snapshot.bridge?.state);
    for (const req of snapshot.managePairing || []) {
      const card = el('div', null, 'pairing-card');
      const copy = el('div', null, 'pairing-copy');
      copy.append(el('strong', '扩展请求接管本机模型管理'));
      const desc = el('p', '授权后可在扩展设置页直接管理本地模型（关闭 start.cmd 失效）。', 'hint');
      desc.title = '来源：' + req.origin;
      copy.append(desc);
      const approve = el('button', '允许扩展接管管理'); approve.type = 'button';
      approve.disabled = sending;
      approve.onclick = () => mutate('/api/pair/manage/approve', { id: req.id }, '已授权扩展接管本机管理，可返回扩展设置页。');
      card.append(copy, approve);
      pairing.append(card);
    }
    for (const pair of snapshot.pairing || []) {
      const card = el('div', null, 'pairing-card');
      const copy = el('div', null, 'pairing-copy');
      const targetModel = snapshot.models.find(m => m.id === pair.profile);
      copy.append(el('strong', '扩展请求连接'));
      copy.append(el('p', '来源 ' + pair.origin + ' 请求连接：' + (targetModel?.name || pair.profile)));
      const ready = snapshot.bridge?.state === 'running' && snapshot.bridge.profile === pair.profile;
      const canInstall = targetModel?.installable === true && targetModel.state !== 'invalid';
      const canStart = targetModel?.installed === true && targetModel.installable === true && targetModel.state !== 'invalid';
      let buttonText = '允许连接当前模型', endpoint = '/api/pair/approve', disabled = busy;
      if (pair.preparing) {
        copy.append(el('p', stageLabels[snapshot.operation?.stage] || '正在自动准备并启动模型，完成后将自动允许连接…', 'hint'));
        buttonText = '正在准备并连接…';
        disabled = true;
      } else if (ready) {
        copy.append(el('p', '模型已就绪，点击允许后扩展将自动完成连接。', 'hint'));
      } else if (canStart) {
        copy.append(el('p', '模型已安装但未启动，点右侧按钮即可自动启动并允许连接。', 'hint'));
        buttonText = '启动并允许连接';
        endpoint = '/api/pair/prepare';
      } else if (canInstall) {
        copy.append(el('p', '模型尚未安装，点右侧按钮即可自动下载安装、启动并允许连接（首次可能需数分钟）。', 'hint'));
        buttonText = '一键安装、启动并允许连接';
        endpoint = '/api/pair/prepare';
      } else {
        copy.append(el('p', '该模型当前不可自动准备，请先在下方检查安装状态。', 'hint'));
        disabled = true;
      }
      const approve = el('button', buttonText); approve.type = 'button';
      approve.disabled = disabled;
      approve.onclick = () => mutate(endpoint, { id: pair.id });
      card.append(copy, approve);
      pairing.append(card);
    }
    const bridge = snapshot.bridge || { state: 'stopped' }, active = snapshot.models.find(model => model.id === bridge.profile);
    $('runningState').textContent = (states[bridge.state] || bridge.state) + (bridge.profile ? '：' + (active?.name || bridge.profile) : '');
    $('runningState').parentElement?.parentElement?.classList?.toggle?.('is-running', bridge.state === 'running');
    $('stop').disabled = sending || !['running', 'error'].includes(bridge.state) || snapshot.operation?.state === 'running';
    const configVisible = bridge.state === 'running' && typeof bridge.url === 'string' && typeof bridge.token === 'string';
    $('analysisConfig').hidden = !configVisible;
    $('analysisEndpoint').value = configVisible ? bridge.url : ''; $('analysisToken').value = configVisible ? bridge.token : '';
    $('dataDirectory').textContent = snapshot.dataDir || snapshot.root || snapshot.directory || '服务未提供目录';
    $('directorySummary').textContent = '已安装 ' + snapshot.models.filter(model => model.installed).length + ' 个，共 ' + snapshot.models.length + ' 个模型';
    const nextModelView = JSON.stringify([snapshot.models, snapshot.operation, bridge, sending]);
    if (nextModelView !== modelView) {
      modelView = nextModelView;
      const models = $('models'); models.replaceChildren();
      for (const model of snapshot.models) {
        const controls = actions(model, snapshot, sending), card = el('article', null, 'model' + (controls.running ? ' active' : ''));
        const head = el('div', null, 'model-head');
        head.append(el('h3', model.name || model.id));
        head.append(el('span', model.installable === false && !model.installed ? '待验证，不可运行' : states[model.state] || model.state || '状态未知', 'badge' + (controls.running ? ' running' : model.error ? ' error' : '')));
        card.append(head);
        const metaRow = el('p', null, 'model-size');
        if (model.id === 'mortal-s42-onnx') metaRow.append(el('span', '推荐 · 雀魂适配 ONNX', 'meta-chip accent'));
        else if (model.id === 'mortal-s42') metaRow.append(el('span', '雀魂适配 · PyTorch', 'meta-chip'));
        else if (model.replayOnly || model.id === 'hakugin-v8-3p-replay') metaRow.append(el('span', '仅三麻牌谱复盘 · 禁实时', 'meta-chip accent'));
        else if (model.playerCount === 3 || model.id === 'akagi-v3-native-3p') metaRow.append(el('span', '三麻专用', 'meta-chip accent'));
        if (model.paramsSummary) metaRow.append(el('span', model.paramsSummary, 'meta-chip'));
        metaRow.append(el('span', size(model.weightBytes ?? model.bytes ?? model.weight?.bytes), 'meta-chip'));
        if (model.runtimeKind === 'native') metaRow.append(el('span', '免 Python · 原生推理', 'meta-chip accent'));
        else if (model.runtimeKind === 'onnx') metaRow.append(el('span', 'ONNX · 免 PyTorch', 'meta-chip accent'));
        else if (model.runtimeKind === 'python') metaRow.append(el('span', 'Python', 'meta-chip'));
        if (model.scope) metaRow.append(el('span', model.scope, 'meta-chip'));
        card.append(metaRow);
        const details = el('details'), summary = el('summary', '详情与来源'), meta = el('dl'); details.append(summary);
        const url = safeLink(model.sourceUrl || model.source?.url || model.source || model.url);
        meta.append(el('dt', '来源')); const source = el('dd');
        if (url) { const a = el('a', model.sourceName || new URL(url).hostname); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; source.append(a); } else source.textContent = '来源待确认'; meta.append(source);
        detail(meta, '许可', typeof model.license === 'string' ? model.license : model.license?.name);
        detail(meta, '运行环境', (model.runtimeKind === 'native' ? 'Native · ' : model.runtimeKind === 'onnx' ? 'ONNX · ' : model.runtimeKind === 'python' ? 'Python · ' : '') + (model.runtimeFamily || model.runtimeId || '待确认'));
        const weight = model.assets?.find(asset => asset.role === 'weight' || asset.role === 'model');
        if (weight) detail(meta, '权重文件', weight.name || weight.path);
        detail(meta, '环境共享', model.sharedRuntimeVerified ? '已验证共享；删除范围见安装说明' : '独立管理；未确认共享环境');
        detail(meta, '兼容验证', verificationLabels[model.verification || model.status] || model.verification || '待验证，不可运行');
        details.append(meta);
        if (model.reason) details.append(el('p', model.reason, 'hint'));
        card.append(details);
        if (model.error) card.append(el('p', '失败：' + model.error, 'model-error'));
        const operation = snapshot.operation;
        if (operation?.state === 'running' && operation.profile === model.id) {
          const progress = el('progress'); progress.className = 'progress'; progress.max = 100;
          if (Number.isFinite(operation.progress?.percent ?? operation.progress)) progress.value = operation.progress?.percent ?? operation.progress;
          progress.setAttribute('aria-label', '安装或操作进度'); card.append(progress);
          const bytes = operation.progress?.downloadedBytes ?? operation.downloadedBytes, total = operation.progress?.totalBytes ?? operation.totalBytes;
          card.append(el('p', stageLabels[operation.stage] || (bytes != null ? '已下载 ' + size(bytes) + (total ? ' / ' + size(total) : '') : '操作进行中；进度由服务回报。'), 'hint'));
        }
        const buttons = el('div', null, 'actions');
        const installClass = !model.installed && model.installable ? '' : 'secondary';
        const startClass = model.installed && !controls.running ? '' : 'secondary';
        for (const [action, text, enabled, cls] of [
          ['install', '安装', controls.install, installClass],
          ['start', controls.running ? '正在使用' : bridge.state === 'running' ? '切换并启动' : '启动分析', controls.start, startClass],
          ['remove', '删除', controls.remove, 'danger']
        ]) {
          const button = el('button', text, cls); button.type = 'button'; button.disabled = !enabled;
          button.addEventListener('click', () => mutate('/api/models/' + encodeURIComponent(model.id) + '/' + action)); buttons.append(button);
        }
        card.append(buttons); models.append(card);
      }
    }
    const runtimes = $('runtimes'); runtimes.replaceChildren();
    if (Array.isArray(snapshot.runtimes)) for (const runtime of snapshot.runtimes) runtimes.append(el('p', (runtime.name || runtime.id) + '：' + (states[runtime.state] || runtime.state || (runtime.installed ? '已安装' : '未安装')) + (runtime.models ? '；使用模型：' + runtime.models.join('、') : ''), 'runtime'));
    $('refresh').disabled = sending;
  }
  function schedule() { clearTimeout(timer); if (managementToken || sessionConnected) timer = setTimeout(() => refresh(false), 1500); }
  async function refresh(manual = false) {
    const current = generation;
    const usedToken = Boolean(managementToken);
    const wasReused = reusedLaunch;
    try { const next = await request('/api/status'); if (current !== generation) return; reusedLaunch = false; snapshot = next; render();
      if (next.operation?.state === 'failed') message('操作失败：' + (next.operation.error || '请查看管理终端。'), true);
      else if (next.operation?.state === 'running') message(stageLabels[next.operation.stage] || '正在处理操作；等待服务确认完成。');
      else if (next.bridge?.error) message('分析服务失败：' + next.bridge.error, true);
      else if (next.operation?.state === 'succeeded') message('操作已完成，当前状态已更新。', false, { holdMs: 4000 });
      else if (Date.now() >= holdMessageUntil) message('');
      if (manual && $('refresh')) {
        const btn = $('refresh');
        btn.textContent = '已刷新';
        setTimeout(() => { if (btn && btn.textContent === '已刷新') btn.textContent = '刷新状态'; }, 1200);
      }
      schedule();
    } catch (error) {
      if (current !== generation) return;
      disconnect();
      if (error.status === 401 || error.code === 'UNAUTHORIZED') {
        const guidance = usedToken
          ? '管理 Token 无效或服务已重启，请核对当前管理终端中显示的最新 Token 后重新粘贴。'
          : wasReused
            ? '检测到本机已有旧管理服务正在占用当前端口，因此刚启动的 start.cmd 未签发新登录会话。请先关闭原来的管理终端（若已隐藏请在任务管理器结束旧的 node.exe），再重新双击 start.cmd；也可在上方粘贴原终端显示的管理 Token 连接。'
            : '当前浏览器未继承管理会话或会话已过期（跨浏览器、不同配置文件、无痕窗口、重启浏览器或旧终端未关闭均可能触发）。可切回 start.cmd 自动打开的标签页操作，或在上方粘贴终端显示的管理 Token 连接，或先关闭所有管理终端后重新双击 start.cmd。';
        message(error.message + ' ' + guidance, true);
      } else {
        message(error.message + ' 会话过期时，请关闭管理终端并重新双击运行包。', true);
      }
    }
  }
  async function mutate(path, body = {}, successMessage = null) {
    if (sending) return; sending = true; clearTimeout(timer); render(); message('已发送操作，等待服务确认。'); const current = generation;
    try { const next = await request(path, 'POST', body); if (current !== generation) return; snapshot = next; const failed = next.operation?.state === 'failed'; message(failed ? '操作失败：' + next.operation.error : (successMessage || '服务已受理，等待状态更新。'), failed, { holdMs: !failed && successMessage ? 6000 : 0 }); }
    catch (error) { if (current === generation) message(error.message, true); }
    finally { if (current === generation) { sending = false; render(); schedule(); } }
  }
  function disconnect() {
    ++generation; sessionConnected = false; reusedLaunch = false; managementToken = '';
    $('access').hidden = false; snapshot = null; sending = false; modelView = null; clearTimeout(timer);
    $('workspace').hidden = true; $('models').replaceChildren(); $('analysisEndpoint').value = ''; $('analysisToken').value = ''; $('analysisConfig').hidden = true;
    $('managementToken').value = ''; $('disconnect').hidden = true; $('connection').textContent = '未连接'; $('connection').classList?.toggle?.('connected', false); if ($('connection').dataset) $('connection').dataset.active = 'false'; if ($('assetsSection')) $('assetsSection').hidden = true; $('connect').disabled = false;
  }
  // Capture before clearing the input; keep credentials out of URLs and persistent storage.
  $('connectForm').onsubmit = event => { event.preventDefault(); const token = $('managementToken').value.trim(); if (!token) return; disconnect(); managementToken = token; $('connect').disabled = true; message('正在连接本机管理服务。'); refresh(); };
  $('disconnect').onclick = () => { disconnect(); message('已断开管理连接。分析服务的启停以终端状态为准。'); };
  $('refresh').onclick = () => { clearTimeout(timer); refresh(true); };
  $('stop').onclick = () => mutate('/api/stop');
  for (const [buttonId, inputId, defaultLabel] of [['copyEndpoint', 'analysisEndpoint', '复制接口'], ['copyToken', 'analysisToken', '复制分析 Token']]) $(buttonId).onclick = async () => {
    try {
      if (!$('analysisConfig').hidden && $(inputId).value) {
        await navigator.clipboard.writeText($(inputId).value);
        message(buttonId === 'copyToken' ? '已复制分析 Token。' : '已复制分析接口。', false, { holdMs: 2500 });
        const btn = $(buttonId);
        if (btn) {
          btn.textContent = '已复制';
          setTimeout(() => { if (btn) btn.textContent = defaultLabel; }, 1500);
        }
      }
    }
    catch (_) { message('浏览器未允许复制，请选择字段内容后手动复制。', true); }
  };
  async function resume() {
    const hashParams = new URLSearchParams(root.location.hash.slice(1));
    const ticket = hashParams.get('ticket');
    reusedLaunch = hashParams.get('reused') === '1';
    root.history.replaceState(null, '', root.location.pathname);
    try {
      if (ticket) {
        const response = await fetch('/session', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Manager-Request': '1' }, body: JSON.stringify({ ticket }), credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
        if (!response.ok) throw new Error('启动链接已过期或已使用，请重新打开运行包。');
      }
      sessionConnected = true; await refresh();
    } catch (error) { disconnect(); message(error.message, true); }
  }
  if (root.location) resume();
  root.addEventListener('pagehide', disconnect);
})(globalThis);
