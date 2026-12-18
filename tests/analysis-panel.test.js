const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const A = require('../extension/analysis.js');
const S = require('../extension/state.js');
const C = require('../extension/collector/snapshot-adapter.js');
const Contract = require('../extension/contracts/snapshot.js');
const Discussions = require('../extension/decision-discussions.js');
const Review = require('../extension/postgame-review.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
function panel(options = {}) {
  const discussionStorage = options.discussionStorage || { value: {}, async get() { return structuredClone(this.value); }, async set(value) { this.value = structuredClone(value); } };
  const discussions = Discussions.create({ storage: discussionStorage });
  let mount, configChanged, resolveAnalysis, timerId = 0; const timers = new Map(); const messages = [], elements = new Map(), hints = [], details = [{ dataset: { section: 'controls' }, open: false }], section = { scrollTop: 0 };
  const position = { mode: 'live' }; let collectorCalls = 0, historyCalls = 0, calibrateCalls = 0, roundStartCalls = 0;
  const content = { innerHTML: '', querySelectorAll() { return details; }, querySelector(id) { if (id === '.analysis') return section; if (!elements.has(id)) elements.set(id, {}); return elements.get(id); } };
  const container = { innerHTML: '', querySelector(id) { return id === '[data-analysis-content]' ? (this.innerHTML.includes('data-analysis-content') ? content : null) : content.querySelector(id); } };
  const state = S.initial('live', 1); Object.assign(state, { complete: true, round: { wind: 0, index: 0 }, scores: [25000,25000,25000,25000], phase: 'playing', selfHand: ['1m','2m','3m','4m','5m','6m','7m','8m','9m','1s','2s','3s','4z','4z'] });
  if (options.turnProgress) state.turnProgress = structuredClone(options.turnProgress);
  const context = { MJAnalysis: A, MJSnapshotContract: Contract, MJPostgameReview: Review, URL, setTimeout: options.manualTimers ? (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; } : setTimeout,
    clearTimeout: options.manualTimers ? id => timers.delete(id) : clearTimeout,
    document: { currentScript: { src: 'https://fixture/extension/analysis-panel.js' } }, location: { href: 'https://fixture/tests/preview.html' }, window: { addEventListener() {}, removeEventListener() {} },
    chrome: { runtime: { id: 'fixture', getURL: p => 'chrome-extension://fixture/' + p, sendMessage: m => {
      if (options.sendMessage) return options.sendMessage(m, messages);
      return (async () => {
      messages.push(m);
      if (options.reviewRecords && m.type === 'discussion:list') return { ok: true, records: structuredClone(options.reviewRecords) };
      if (options.chatReply && m.type === 'chat:prepare-share') return options.chatReply;
      if (options.discussions && m.type === 'discussion:list') return { ok: true, records: await discussions.list() };
      if (options.discussions && m.type === 'discussion:save') return { ok: true, record: await discussions.save(m.record) };
      if (options.discussions && m.type === 'discussion:ask') return { ok: true, record: await discussions.ask(m.id, m.question, m.token) };
      if (options.discussions && m.type === 'discussion:patch') return { ok: true, record: await discussions.patch(m.id, m.patch) };
      if (m.type === 'model:status') return options.status ? options.status() : { enabled: true, provider: options.provider || 'chat', preferences: options.preferences || { useModel: true, consent: true } };
      if (m.type === 'model:switch-mode' && options.switchMode) return options.switchMode(m);
      if (m.type === 'model:switch-model' && options.switchModel) return options.switchModel(m);
      if (m.type === 'model:list-models' && options.listModels) return options.listModels(m);
      if (m.type === 'model:prepare') return { ok: true, data: m.provider === 'mjai' ? m.engineRequest : A.prepare(m.snapshot, m.task).data };
      if (m.type === 'model:analyze') return new Promise(resolve => { resolveAnalysis = async value => { if (options.discussions && m.discussionId) await discussions.answer(m.discussionId, m.discussionToken, value); resolve(value); }; }); return { ok: true };
      })();
    }, onMessage: { addListener: fn => { configChanged = fn; }, removeListener: fn => { if (configChanged === fn) configChanged = null; } } } } };
  if (options.offline) delete context.chrome;
  let shareButton;
  if (options.chatReply) {
    Object.assign(content.querySelector('#review-refresh'), {
      ownerDocument: { createElement: () => ({ isConnected: true }) },
      after(button) { shareButton = button; }
    });
    vm.runInNewContext(fs.readFileSync(require.resolve('../extension/chat/panel.js'), 'utf8'), context);
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/analysis-panel.js'), 'utf8'), context);
  const render = () => context.MJAnalysisPanel.mount(container, { snapshot: selection => C.snapshot(state, selection), analysisContext: options.analysisContext, engineRequest: options.engineRequest, importOfficialReport: options.importOfficialReport, matchHistory: options.matchHistory, seatLabels: state.players.map((_, seat) => S.seatWind(state, seat) + '家 · 座位 ' + seat), phase: state.phase, matchEnded: state.result?.gameEnded === true, round: state.round, honba: state.honba, selfSeat: state.selfSeat, hintsReady: options.hintsReady !== false, hintsCalibrated: !!options.hintsCalibrated, selfHand: state.selfHand, drawnTile: state.drawnTiles[state.selfSeat], riichiLabels: options.riichiLabels || [], recordCount: options.recordCount || 0,
    onMode: mode => { position.mode = mode; position.cursor = mode === 'replay' ? 1 : null; render(); },
    onCursor: cursor => { position.cursor = cursor; render(); }, onSelfSeat: seat => { state.selfSeat = seat; render(); }, onRoundStart: () => roundStartCalls++,
    onCollector: () => collectorCalls++, onHistory: () => historyCalls++, onCalibrateHints: () => calibrateCalls++ }, position, render, { onHints: value => hints.push(value), reviewActions: context.majsoulAddon?.reviewActions, settingsActions: options.settingsActions });
  render();
  return { timers, fireTimer: () => { const [id, timer] = timers.entries().next().value; timers.delete(id); return timer.fn(); }, render, state, messages, hints, position, details, section, chrome: context.chrome, reportConnectionError: msg => context.MJAnalysisPanel.reportConnectionError(msg), shareButton: () => shareButton, calls: () => [collectorCalls, historyCalls, calibrateCalls], roundStartCalls: () => roundStartCalls, destroy: () => context.MJAnalysisPanel.destroy(), element: id => elements.get('#' + id), html: () => container.innerHTML.replace('<div data-analysis-content></div>', '<div data-analysis-content>' + content.innerHTML + '</div>'), stage: message => configChanged?.({ type: 'model:stage', ...message }, { id: 'fixture' }), modeSwitched: (sender = { id: 'fixture' }) => configChanged?.({ type: 'model:mode-switched' }, sender), configChanged: (sender = { id: 'fixture' }) => configChanged?.({ type: 'model:config-changed' }, sender), resolve: value => resolveAnalysis(value) };
}
test('chat review shares only the currently selected group and shows a safe error', async () => {
  const state = S.initial('live', 1);
  state.round = { wind: 0, index: 0 };
  state.scores = [25000, 25000, 25000, 25000];
  const snapshot = C.snapshot(state, { game: true, rivers: 'none' });
  const records = ['live-one', 'live-two'].map(id => ({
    id, snapshot, at: 0, chat: [], context: { identity: { matchId: id } },
    analysis: { result: { decision: { action: 'fold', reasons: ['fixture'] } } }
  }));
  const p = panel({ reviewRecords: records, chatReply: { ok: false, code: 'disabled', error: 'PRIVATE_WEBHOOK' } });
  await flush();
  p.state.result = { gameEnded: true };
  p.render();
  p.element('review-toggle').onclick();
  assert.match(p.html(), /<option value="1" selected>对局 · live-two/);
  p.element('review-match').onchange({ target: { value: '0' } });
  assert.match(p.html(), /<option value="0" selected>对局 · live-one/);
  const chatMessages = () => structuredClone(p.messages.filter(message => message.type.startsWith('chat:')));
  await p.shareButton().onclick({ isTrusted: false });
  assert.deepEqual(chatMessages(), []);
  await p.shareButton().onclick({ isTrusted: true });
  assert.deepEqual(chatMessages(), [{ type: 'chat:prepare-share', groupKey: Review.groupKey(records[0]) }]);
  assert.match(p.html(), /开启发送/);
  assert.doesNotMatch(p.html(), /PRIVATE_WEBHOOK|确认发送摘要/);
});
test('global preview and request use combined data regardless of automatic features, and escape model text', async () => {
  const p = panel(); await flush();
  p.element('feature-strategy').onchange({ isTrusted: true, target: { checked: false } }); p.element('feature-danger').onchange({ isTrusted: true, target: { checked: false } }); p.element('model-preview').onclick(); await flush();
  assert.match(p.html(), /mj-analysis-v2/); assert.match(p.html(), /candidateMeaning/);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const req = p.messages.find(m => m.type === 'model:analyze'), prep = A.prepare(req.snapshot, req.task);
  assert.equal(req.provider, 'chat'); assert.equal('engineRequest' in req, false);
  p.resolve({ ok: true, model: '<mock>', localAnalysis: prep.data.localAnalysis, result: { task: 'efficiency', danger: [], efficiency: [{ tile: '1m', reasons: ['<img onerror=bad>'] }], decision: { action: 'attack', tile: '1m', reasons: ['测试'] }, limitations: [] } });
  await pending; assert.match(p.html(), /<table>/); assert.match(p.html(), /1m\.svg/); assert.match(p.html(), /&lt;img onerror=bad&gt;/); assert.doesNotMatch(p.html(), /<img onerror/);
  assert.equal(req.task, 'combined');
  const saved = globalSection(p);
  p.state.lastStep++; p.render(); assert.equal(globalSection(p), saved);
});
test('failed model content is hidden behind an inline view button and escaped when expanded', async () => {
  const p = panel(); await flush();
  assert.doesNotMatch(p.html(), /model-failure-global|模型失败原始结果/);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.resolve({ ok: false, error: '模型分析结果不符合结构化要求：结果缺少必需字段。',
    rawModelResult: { content: '<img onerror=bad>\n  {}', model: 'fixture', capturedAt: '2026-10-24T00:00:00Z', truncated: false },
    validation: { code: 'missing_fields', path: 'result' } });
  await pending;
  assert.match(p.html(), /缺少必需字段。 <button id="model-failure-global"[^>]*>查看<\/button>/);
  assert.doesNotMatch(p.html(), /模型失败原始结果|查看最近一次失败原文/);
  p.element('model-failure-global').onclick();
  assert.match(p.html(), /aria-expanded="true"/);
  assert.match(p.html(), /&lt;img onerror=bad&gt;\n  {}/);
  assert.doesNotMatch(p.html(), /<img onerror=bad>/);
  p.state.lastStep++; p.render(); assert.match(p.html(), /模型失败原始结果/);
  p.element('model-failure-global').onclick(); assert.doesNotMatch(p.html(), /模型失败原始结果/);
  const retry = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.doesNotMatch(p.html(), /model-failure-global/);
  p.resolve(modelResult()); await retry;
  assert.doesNotMatch(p.html(), /model-failure-global|模型失败原始结果/);
  p.destroy(); p.render(); await flush();
  assert.doesNotMatch(p.html(), /model-failure-global/);
});

test('panel cancellation discards delayed model results and synthetic clicks send no request', async () => {
  const p = panel(); await flush(); await p.element('model-run').onclick({ isTrusted: false });
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.match(p.html(), /正在分析，可继续对局/);
  assert.equal((p.html().match(/正在分析/g) || []).length, 1);
  p.element('model-cancel').onclick({ isTrusted: true });
  p.resolve({ ok: true, model: 'late', result: { danger: [], efficiency: [], decision: { action: 'unknown', tile: null, reasons: ['late-result'] }, limitations: [] } });
  await pending; assert.doesNotMatch(p.html(), /late-result|正在分析，可继续对局/); assert.match(p.html(), /已取消分析/);
});

test('configuration changes cancel pending global analysis', async () => {
  for (const change of [p => p.configChanged(), p => p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: false } })]) {
    const p = panel(); await flush(); const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
    change(p); p.resolve({ ok: true, model: 'late', result: { danger: [], efficiency: [], decision: { action: 'unknown', tile: null, reasons: ['late-old-task'] }, limitations: [] } });
    await pending; assert.doesNotMatch(p.html(), /late-old-task/); assert.equal(p.messages.some(m => m.type === 'model:cancel'), true);
  }
});

test('destroy cancels pending work and remount reloads configuration with default authorization', async () => {
  const p = panel(); await flush();

  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.destroy();
  const oldHtml = p.html(), statusCalls = p.messages.filter(m => m.type === 'model:status').length;
  p.resolve({ ok: true, model: 'late', result: { danger: [], efficiency: [], decision: { action: 'unknown', tile: null, reasons: ['destroyed-result'] }, limitations: [] } });
  await pending; assert.equal(p.html(), oldHtml);
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), true);
  p.render(); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:status').length, statusCalls + 1);
  assert.doesNotMatch(p.html(), /destroyed-result/);
  assert.match(p.html(), /id="model-use-llm"/);
  assert.match(p.html(), /id="model-use-mortal"/);
  assert.doesNotMatch(p.html(), /正在分析/);
});

test('background notifications refresh model availability and provider without storage events or focus', async () => {
  let status = { enabled: false, preferences: { useModel: true, consent: true } };
  const p = panel({ status: () => status }); await flush();
  assert.match(p.html(), /请在模型设置中接入并开启模型/);
  status = { ...status, enabled: true, provider: 'mjai' };
  p.configChanged(); await flush();
  assert.doesNotMatch(p.html(), /请在模型设置中接入并开启模型/);
  assert.match(p.html(), /本地 mjai：/);
  status = { ...status, enabled: false };
  p.configChanged(); await flush();
  assert.match(p.html(), /请在模型设置中接入并开启模型/);
  const count = p.messages.length;
  p.configChanged({ id: 'other' }); p.configChanged({ id: 'fixture', tab: { id: 7 } }); await flush();
  assert.equal(p.messages.length, count);
  p.destroy(); p.configChanged(); await flush();
  assert.equal(p.messages.length, count);
});

test('late status responses cannot overwrite configuration refreshed by a background notification', async () => {
  for (const failOld of [false, true]) {
    const pending = [];
    const p = panel({ status: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) });
    p.configChanged();
    pending[1].resolve({ enabled: true, preferences: { useModel: true, consent: true } }); await flush();
    if (failOld) pending[0].reject(new Error('Old request failed'));
    else pending[0].resolve({ enabled: false });
    await flush();
    assert.doesNotMatch(p.html(), /请在模型设置中接入并开启模型/);
    assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
    assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
    assert.doesNotMatch(p.html(), /此前使用本地分析/);
    p.destroy();
  }
});


const modelResult = () => ({ ok: true, model: 'fixture', result: { danger: [{ tile: '1m', opponents: [{ seat: 2, level: 'high', reasons: ['警戒'] }] }], efficiency: [{ tile: '2m', reasons: ['候选'] }], decision: { action: 'attack', tile: '1m', reasons: ['测试结论'] }, limitations: ['仅供参考'] } });
const globalSection = p => p.html().split('<section class="analysis-global"')[1].split('</section>')[0];

test('decision discussion stays tied to original event across live turns; late answer never replaces current card', async () => {
  const p = panel({ discussions: true }); await flush();
  const analysis = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.resolve(modelResult()); await analysis; await flush();
  assert.match(p.html(), /最新分析/);
  p.element('discussion-question-0').oninput({ target: { value: '为什么旧决策？' } });
  const ask = p.element('discussion-send-0').onclick({ isTrusted: true }); await flush(); await flush();
  const req = p.messages.find(m => m.discussionId);
  assert.ok(req); assert.deepEqual(JSON.parse(JSON.stringify(req.selection)), { game: true, rivers: 'all', hand: true });
  p.state.lastStep += 2; p.state.selfHand[0] = '9p'; p.render();
  assert.equal(p.messages.filter(m => m.type === 'model:cancel').length, 0);
  p.resolve({ ...modelResult(), result: { ...modelResult().result, decision: { action: 'attack', tile: '1m', reasons: ['旧决策的回答'] } } });
  await ask;
  assert.match(p.html(), /旧决策的回答/); assert.match(p.html(), /为什么旧决策/);
  const next = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await next;
  assert.match(p.html(), /保留讨论/); assert.match(p.html(), /旧决策的回答/);
  assert.equal(p.messages.filter(m => m.type === 'discussion:list').length, 2);
  p.destroy();
});

test('remove during question response preserves hidden chat and history can reopen it after reload', async () => {
  const storage = { value: {}, async get() { return structuredClone(this.value); }, async set(value) { this.value = structuredClone(value); } };
  const p = panel({ discussions: true, discussionStorage: storage }); await flush();
  const analysis = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await analysis;
  p.element('discussion-question-0').oninput({ target: { value: '保留问题' } });
  const ask = p.element('discussion-send-0').onclick({ isTrusted: true }); await flush(); await flush();
  await p.element('discussion-remove-0').onclick();
  p.resolve(modelResult()); await ask;
  assert.doesNotMatch(p.html(), /保留问题/);
  p.element('discussion-history').onclick();
  assert.match(p.html(), /重新打开讨论/);
  assert.match(p.html(), /id="analysis-history"[^>]*>对局历史<\/button>/);
  assert.doesNotMatch(p.html(), /整场结算记录|class="tools-card"/);
  assert.match(p.html(), /class="tools-history-badge">1 追问<\/span>/);
  await p.element('discussion-open-0').onclick();
  assert.match(p.html(), /保留问题/);
  p.destroy();
  const restored = panel({ discussions: true, discussionStorage: storage }); await flush(); await flush();
  assert.match(restored.html(), /保留问题/); restored.destroy();
});

test('recorded decision selector distinguishes events, keeps live collection running and exposes match/round only after play', async () => {
  const p = panel({ discussions: true }); await flush();
  for (const step of [1, 2]) {
    p.state.lastStep = step; p.render();
    const run = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await run;
  }
  assert.match(p.html(), /id="decision-position"[^]*记录 1[^]*记录 2/);
  assert.doesNotMatch(p.html(), /事件 \d+/);
  assert.doesNotMatch(p.html(), /id="decision-match"|id="decision-round"/);
  p.element('decision-position').onchange({ target: { value: '0' } });
  assert.match(p.html(), /历史决策/); assert.match(p.html(), /所选决策手牌/);
  assert.equal(p.hints.at(-1), null);
  p.state.lastStep = 3; p.render();
  assert.equal(p.state.lastStep, 3); assert.match(p.html(), /历史决策/);
  p.element('decision-current').onclick();
  assert.doesNotMatch(p.html(), /历史决策 ·/); assert.match(p.html(), /上次分析/);
  p.state.phase = 'ended'; p.render();
  assert.doesNotMatch(p.html(), /id="decision-match"/);
  p.state.result = { gameEnded: true }; p.render();
  assert.match(p.html(), /id="decision-match"/); assert.match(p.html(), /id="decision-round"/);
  p.element('decision-position').onchange({ target: { value: '0' } });
  p.element('discussion-question-0').oninput({ target: { value: '赛后追问旧巡目' } });
  const ask = p.element('discussion-send-0').onclick({ isTrusted: true }); await flush(); await flush();
  assert.equal(p.messages.findLast(m => m.discussionId).question, '赛后追问旧巡目');
  p.resolve(modelResult()); await ask; assert.match(p.html(), /赛后追问旧巡目/);
  p.destroy();
});
const automaticPanel = (options = {}) => panel({ ...options, manualTimers: true, preferences: { automatic: true, useModel: true, ...options.preferences } });
async function automaticResult(p, response = modelResult()) {
  p.state.turn = p.state.selfSeat; p.render(); p.fireTimer(); await flush();
  p.resolve(response); await flush();
}

test('automatic failures expose their own raw result beside the automatic error', async () => {
  const p = automaticPanel(); await flush();
  await automaticResult(p, { ok: false, error: '结构化错误', rawModelResult: { content: '{"task":"combined"}', model: 'fixture' } });
  assert.match(p.html(), /结构化错误 <button id="model-failure-automatic"/);
  assert.doesNotMatch(p.html(), /model-failure-global|模型失败原始结果/);
  p.element('model-failure-automatic').onclick();
  assert.match(p.html(), /模型失败原始结果/);
  p.state.lastStep++; p.state.turn = 2; p.render();
  p.destroy();
});

test('hints only describe the matching live hand and never alter sending authorization', async () => {
  const p = automaticPanel(); await flush();
  assert.equal(p.hints.at(-1), null);
  await automaticResult(p);
  assert.deepEqual(Array.from(p.messages.find(m => m.type === 'model:analyze').snapshot.selfHand), p.state.selfHand);
  const value = p.hints.at(-1);
  assert.deepEqual(Array.from(value.hand), p.state.selfHand);
  assert.notEqual(value.hand, p.state.selfHand);
  assert.equal(value.decision.tile, '1m');
  p.position.mode = 'history'; p.render(); assert.equal(p.hints.at(-1), null);
  p.position.mode = 'live'; p.render(); assert.equal(p.hints.at(-1), null);
  p.state.lastStep++; await automaticResult(p);
  p.state.selfHand[0] = '9s'; p.render(); assert.equal(p.hints.at(-1), null);
  assert.match(p.html(), /旧结果/);
  p.destroy(); assert.equal(p.hints.at(-1), null);
});

test('automatic pending and failed next-turn requests retain the completed card with its old position', async () => {
  const p = automaticPanel(); await flush(); p.state.lastStep = 1;
  const previous = modelResult(); previous.result.decision.reasons = ['previous-completed-advice'];
  await automaticResult(p, previous);
  for (const error of ['请求超时', '模型返回失败']) {
    p.state.lastStep++; p.render(); p.fireTimer(); await flush();
    assert.match(p.html(), /previous-completed-advice/);
    assert.match(p.html(), /上一份已完成建议 · 东1局 · 0本场 · 巡目未知 · 旧结果，仅供回看/);
    assert.equal(p.hints.at(-1), null);
    p.resolve({ ok: false, error }); await flush();
    assert.match(p.html(), /previous-completed-advice/); assert.match(p.html(), new RegExp(error));
  }
  p.state.lastStep++; p.render(); p.fireTimer(); await flush();
  const next = modelResult(); next.result.decision.reasons = ['new-completed-advice'];
  p.resolve(next); await flush();
  assert.match(p.html(), /new-completed-advice/); assert.doesNotMatch(p.html(), /previous-completed-advice|上一份已完成建议/);
  p.destroy();
});

test('automatic analysis finishes after player discards into opponents turn, while a superseding own-discard turn cancels it', async () => {
  const p = automaticPanel(); await flush();
  const previous = modelResult(); previous.result.decision.reasons = ['previous-completed-advice'];
  await automaticResult(p, previous);
  // Start a new automatic analysis on own turn, then discard so turn moves to opponent.
  p.state.lastStep++; p.render(); p.fireTimer(); await flush();
  p.state.lastStep++; p.state.turn = (p.state.selfSeat + 1) % 4; p.state.selfHand = p.state.selfHand.slice(0, 13); p.render();
  assert.match(p.html(), /正在分析，可继续对局/); assert.equal(p.hints.at(-1), null);
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), false);
  const finishedAfterDiscard = modelResult(); finishedAfterDiscard.result.decision.reasons = ['completed-after-discard'];
  p.resolve(finishedAfterDiscard); await flush();
  assert.match(p.html(), /completed-after-discard/); assert.equal(p.hints.at(-1), null);

  // If a newer own-discard turn arrives while an earlier automatic request is still pending, cancel and fence the late response.
  p.state.lastStep++; p.state.turn = p.state.selfSeat; p.state.selfHand = [...p.state.selfHand, '9p']; p.render(); p.fireTimer(); await flush();
  p.state.lastStep++; p.state.selfHand[13] = '8p'; p.render();
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), true);
  const late = modelResult(); late.result.decision.reasons = ['late-cancelled-advice'];
  p.resolve(late); await flush();
  assert.match(p.html(), /completed-after-discard/); assert.doesNotMatch(p.html(), /late-cancelled-advice/);
  p.destroy();
});

test('visible mode switch exposes replay navigation and preserves global analysis', async () => {
  const p = panel({ recordCount: 3 }); await flush();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await pending;
  assert.equal(p.hints.at(-1), null);
  const requests = p.messages.filter(m => m.type === 'model:analyze').length;
  p.element('analysis-mode-replay').onclick();
  assert.equal(p.position.mode, 'replay');
  assert.match(p.html(), /id="analysis-mode-replay" aria-pressed="true"/);
  assert.match(p.html(), /进度 1 \/ 3/); assert.match(p.html(), /分析所选局面/);
  assert.match(globalSection(p), /测试结论/); assert.equal(p.hints.at(-1), null);
  p.element('analysis-replay-next').onclick(); assert.equal(p.position.cursor, 2);
  p.element('analysis-replay-prev').onclick(); assert.equal(p.position.cursor, 1);
  p.element('analysis-replay-cursor').onchange({ target: { value: '3' } }); assert.equal(p.position.cursor, 3);
  p.element('analysis-replay-start').onclick(); assert.equal(p.roundStartCalls(), 1);
  p.element('analysis-replay-seat').onchange({ target: { value: '2' } }); assert.equal(p.state.selfSeat, 2);
  const review = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await review;
  assert.match(globalSection(p), /测试结论/); assert.equal(p.hints.at(-1), null);
  p.element('analysis-mode-live').onclick(); assert.match(globalSection(p), /测试结论/); assert.doesNotMatch(p.html(), /analysis-replay-heading/);
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, requests + 1);
});

test('global requests finish for their captured replay position after mode, replacement or cursor changes', async () => {
  for (const change of [p => p.element('analysis-mode-live').onclick(), p => { p.position.replayRevision = 2; p.render(); }, p => p.element('analysis-replay-next').onclick()]) {
    const p = panel({ recordCount: 3 }); await flush(); p.element('analysis-mode-replay').onclick();
    const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
    change(p); p.resolve(modelResult()); await pending;
    assert.match(globalSection(p), /测试结论/); assert.doesNotMatch(p.html(), /正在分析…/);
    assert.equal(p.messages.some(m => m.type === 'model:cancel'), false);
    assert.match(globalSection(p), /牌谱[^]*东1局/);
    assert.doesNotMatch(globalSection(p), /事件 \d+/);
    assert.equal(p.hints.at(-1), null);
  }
});

test('empty replay explains how to load records and never substitutes the live result', async () => {
  const p = panel(); await flush(); p.element('analysis-mode-replay').onclick();
  assert.match(p.html(), /请在雀魂中打开牌谱/);
  assert.doesNotMatch(p.html(), /id="analysis-replay-cursor"/);
});

test('feature changes preserve global output without creating live hints', async () => {
  const p = panel(); await flush();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await pending;
  p.element('feature-danger').onchange({ isTrusted: true, target: { checked: false } });
  assert.match(globalSection(p), /测试结论/); assert.equal(p.hints.at(-1), null);
});

test('disclosures and scroll persist and utility entry points call supplied callbacks', async () => {
  const p = panel({ riichiLabels: ['南家', '<西家>'] }); await flush();
  p.details[0].open = true; p.details[0].ontoggle(); p.section.scrollTop = 128;
  const previousHtml = p.html();
  p.state.lastStep++; p.render();
  assert.equal(p.details[0].open, true); assert.equal(p.section.scrollTop, 128);
  assert.equal(p.details[0].open, true);
  assert.match(p.html(), /analysis-riichi-dot[^>]*><\/span>南家立直/);
  assert.match(p.html(), /analysis-riichi-dot[^>]*><\/span>&lt;西家&gt;立直/);
  assert.doesNotMatch(p.html(), /立直警戒/);
  for (const id of ['analysis-collector', 'analysis-history', 'analysis-calibrate']) p.element(id).onclick();
  assert.deepEqual(p.calls(), [1, 1, 1]);
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
});


test('styles resolve inside the panel for extension and offline shadow roots', async () => {
  const extension = panel(); await flush();
  assert.match(extension.html(), /<link rel="stylesheet" href="chrome-extension:\/\/fixture\/analysis-panel.css">/);
  const offline = panel({ offline: true });
  assert.match(offline.html(), /<link rel="stylesheet" href="https:\/\/fixture\/extension\/analysis-panel.css">/);
  await offline.element('model-run').onclick({ isTrusted: true });
  assert.equal(offline.messages.length, 0);
});


test('round and seat identify the hand, drawn tile separates and current results annotate tile kinds', async () => {
  const p = automaticPanel(); await flush();
  p.state.drawnTiles[p.state.selfSeat] = '4z'; p.render();
  assert.match(p.html(), /东1局 · 南家/);
  assert.match(p.html(), /class="analysis-hand-drawn"/);
  assert.match(p.html(), /--hand-count:14;--concealed-count:13/);
  await automaticResult(p);
  assert.match(p.html(), /aria-label="[^"<>]*建议[^"<>]*高危"/);
  p.state.lastStep++; p.render();
  assert.doesNotMatch(p.html(), /class="analysis-hand-tile is-/);
  assert.match(p.html(), /旧结果/);
});

test('waiting snapshot errors stay in settings and calibration only runs with a game canvas', async () => {
  const p = panel({ hintsReady: false, hintsCalibrated: true }); await flush();
  p.state.round = null; p.render();
  const main = p.html().split('<div class="analysis-main"')[1].split('<div class="analysis-actions"')[0];
  assert.match(main, /等待开局数据/);
  assert.doesNotMatch(p.html(), /历史或结算局面/);
  p.state.phase = 'ended'; p.render(); assert.match(p.html(), /历史或结算局面/);
  p.state.phase = 'playing'; p.position.mode = 'history'; p.render(); assert.match(p.html(), /历史或结算局面/);
  p.state.phase = 'waiting'; p.position.mode = 'live'; p.render(); assert.doesNotMatch(p.html(), /历史或结算局面/);
  assert.doesNotMatch(main, /请先等待开局数据/);
  assert.match(p.html(), /id="analysis-calibrate" disabled>重新校准手牌提示/);
  assert.match(p.html(), /进入游戏牌桌后可校准手牌提示/);
  p.element('analysis-calibrate').onclick(); assert.deepEqual(p.calls(), [0, 0, 0]);
  const styles = fs.readFileSync(require.resolve('../extension/analysis-panel.css'), 'utf8');
  assert.match(styles, /grid-template-columns:repeat\(var\(--concealed-count\),minmax\(0,1fr\)\)/);
  assert.doesNotMatch(styles, /analysis-hand[^}]*flex-wrap:wrap/);
});


test('suggested tiles distinguish red fives while danger applies to their shared tile kind', async () => {
  const p = automaticPanel(); await flush();
  p.state.selfHand = ['0m', '5m', ...p.state.selfHand.slice(2)]; p.render();
  const response = modelResult(); response.result.decision.tile = '5m'; response.result.danger[0].tile = '5m';
  await automaticResult(p, response);
  const red = p.html().match(/<span class="analysis-hand-tile[^>]*aria-label="[^"]*"[^>]*><img[^>]*src="[^"]*0m\.svg"/)[0];
  const normal = p.html().match(/<span class="analysis-hand-tile[^>]*aria-label="[^"]*"[^>]*><img[^>]*src="[^"]*5m\.svg"/)[0];
  assert.match(red, /is-dangerous/); assert.doesNotMatch(red, /is-suggested|建议/);
  assert.match(normal, /is-suggested is-dangerous/); assert.match(normal, /建议/);
  const styles = fs.readFileSync(require.resolve('../extension/analysis-panel.css'), 'utf8');
  const rootRule = styles.match(/\.analysis\{[^}]*\}/)[0];
  assert.doesNotMatch(rootRule, /max-height|overflow/);
  assert.match(styles, /analysis-hand-concealed\{[^}]*min-width:0/);
});


test('compact summary keeps hand and metadata folded while candidates switch explanation without requests', async () => {
  const p = automaticPanel(); await flush();
  const response = modelResult(); response.result.decision.action = 'defend';
  response.result.danger[0].opponents[0].reasons = ['警戒。', '仍有风险。；'];
  response.result.efficiency.unshift({ tile: '1m', reasons: ['保留搭子。', '进张较多。'] });
  await automaticResult(p, response);
  const main = () => p.html().split('<div class="analysis-main"')[1].split('<details data-section="reasons"')[0];
  const focus = () => p.html().split('<div class="analysis-focus"')[1].split('</div>')[0];
  assert.doesNotMatch(main(), /analysis-hand|analysis-meta/);
  assert.match(p.html(), /<details data-section="reasons"[^>]*><summary>详细分析<\/summary><div class="analysis-hand"/);
  assert.doesNotMatch(p.html(), /data-section="local"/);
  assert.match(p.html(), /id="model-run"[^>]*>分析当前局面<\/button>/);
  assert.match(focus(), /首选建议/); assert.match(focus(), /较高/); assert.match(focus(), /警戒/);
  assert.match(focus(), /警戒。 仍有风险。 保留搭子。 进张较多。/);
  assert.doesNotMatch(p.html(), /。；/);
  assert.match(main(), /防守 · 建议打<\/span>[^]*1m\.svg/); assert.doesNotMatch(main(), /回避/);
  const explanation = p.element('model-focus-text');
  explanation.scrollHeight = 180; explanation.clientHeight = 96; p.render();
  assert.equal(p.element('model-focus-toggle').hidden, false);
  p.element('model-focus-toggle').onclick();
  assert.match(p.html(), /analysis-focus is-expanded/);
  assert.match(p.html(), /id="model-focus-toggle" aria-expanded="true"/);
  p.render(); assert.match(p.html(), /analysis-focus is-expanded/);
  p.element('model-focus-toggle').onclick();
  assert.doesNotMatch(p.html(), /analysis-focus is-expanded/);
  p.element('model-focus-toggle').onclick();
  const originalDecision = p.hints.at(-1).decision;
  const requests = p.messages.length;
  p.element('model-candidate-1').onclick();
  assert.doesNotMatch(p.html(), /analysis-focus is-expanded/);
  explanation.scrollHeight = 20; explanation.clientHeight = 20; p.render();
  assert.equal(p.element('model-focus-toggle').hidden, true);
  assert.match(p.html(), /data-candidate-tile="2m" aria-pressed="true"/);
  assert.match(focus(), /候选解释/); assert.match(focus(), /候选/);
  assert.equal(p.messages.length, requests);
  assert.equal(p.hints.at(-1).decision, originalDecision);
  assert.equal(p.hints.at(-1).decision.tile, '1m');
  assert.match(main(), /analysis-decision[^]*1m\.svg/);
});

test('enabling model calls needs no separate consent, including legacy consent=false', async () => {
  const p = panel({ provider: 'mjai', preferences: { useModel: true, consent: false }, engineRequest: () => ({ events: [] }) }); await flush();
  assert.doesNotMatch(p.html(), /id="model-consent"|确认模型数据授权/);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), true);
  p.resolve(modelResult()); await pending; p.destroy();
});

test('engine preview matches its input and configuration invalidation hides saved display', async () => {
  const options = { provider: 'mjai', engineRequest: () => ({ format: 'majsoul-mjai-v1', seat: 0, events: [{ type: 'tsumo', actor: 0, pai: '9p' }] }) };
  const p = panel(options); await flush();

  p.element('model-preview').onclick(); await flush();
  assert.match(p.html(), /majsoul-mjai-v1/); assert.doesNotMatch(p.html(), /mj-analysis-v2/);
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const sent = p.messages.find(m => m.type === 'model:analyze');
  assert.equal(sent.provider, 'mjai'); assert.equal(sent.lane, 'manual-review');
  assert.deepEqual(sent.engineRequest, options.engineRequest());
  const response = modelResult(); response.engine = { action: { type: 'reach', actor: 0 } };
  response.result.decision = { action: 'unknown', tile: null, reasons: ['engine-reach'] };
  p.resolve(response); await pending;
  assert.match(globalSection(p), /立直意向/);
  options.provider = 'chat'; p.configChanged(); await flush();
  assert.doesNotMatch(globalSection(p), /engine-reach/);
  assert.equal(p.hints.at(-1), null);
});

test('known local engines manual analysis needs no repeated scope checkbox after the position changes', async () => {
  for (const engineProfile of ['voidshine-298k', 'yuchen-582500', 'akagi-v3-native']) {
    const p = panel({ status: () => ({ enabled: true, provider: 'mjai', engineProfile, preferences: { useModel: true, automatic: false } }), engineRequest: () => ({ events: [] }), manualTimers: true });
    await flush();
    assert.doesNotMatch(p.html(), /mortal-hanchan|本次为四人半庄|每次重新确认/);
    p.state.turn = p.state.selfSeat; p.render();
    assert.equal(p.timers.size, 0);
    for (let step = 1; step <= 2; step++) {
      p.state.lastStep = step; p.render();
      const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
      const sent = p.messages.filter(m => m.type === 'model:analyze');
      assert.equal(sent.length, step); assert.equal(sent.at(-1).lane, 'manual-review');
      assert.equal('hanchanConfirmation' in sent.at(-1), false);
      p.resolve(modelResult()); await pending;
    }
    p.destroy();
  }
});

test('known local engines use the existing opt-in automatic own-discard boundary', async () => {
  for (const engineProfile of ['voidshine-298k', 'yuchen-582500', 'akagi-v3-native']) {
    const p = panel({ status: () => ({ enabled: true, provider: 'mjai', engineProfile, preferences: { useModel: true, automatic: true } }), engineRequest: () => ({ events: [] }), manualTimers: true });
    await flush();
    assert.equal(p.timers.size, 0);
    p.state.turn = p.state.selfSeat; p.state.lastStep = 1; p.render();
    assert.equal(p.timers.size, 1); p.fireTimer(); await flush();
    const sent = p.messages.find(m => m.type === 'model:analyze');
    assert.equal(sent.lane, 'live'); assert.equal(sent.provider, 'mjai');
    assert.equal('hanchanConfirmation' in sent, false);
    p.resolve(modelResult()); await flush(); p.render();
    assert.equal(p.timers.size, 0);
    p.state.turn = (p.state.selfSeat + 1) % 4; p.state.lastStep = 2; p.render();
    assert.equal(p.timers.size, 0);
    assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
    p.destroy();
  }
});

test('engine skip action is shown in the global result', async () => {
  const p = panel({ provider: 'mjai', engineRequest: () => ({ events: [] }) }); await flush();

  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const response = modelResult(); response.engine = { action: { type: 'none' } };
  response.result.decision = { action: 'unknown', tile: null, reasons: [] };
  p.resolve(response); await pending;
  assert.match(globalSection(p), /跳过响应/);
});

const toggle = (p, id, checked) => p.element(id).onchange({ isTrusted: true, target: { checked } });

test('default local mode computes hand and danger without any model request, including preview', async () => {
  const p = panel({ preferences: {} }); await flush();
  p.element('model-preview').onclick(); await new Promise(resolve => setTimeout(resolve, 10));
  await p.element('model-run').onclick({ isTrusted: true });
  assert.match(p.html(), /本地分析 · 未调用模型/); assert.match(p.html(), /向听/); assert.match(p.html(), /<table>/);
  assert.equal(p.messages.some(m => ['model:analyze', 'model:prepare'].includes(m.type)), false);
  assert.doesNotMatch(p.html(), /id="model-(game|hand|rivers|task)"/);
});

test('automatic decisions merge features once, continue through player discard, and cancel when superseded by next own turn', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, interval: 8 } }); await flush();
  p.state.turn = p.state.selfSeat; p.state.lastStep = 1; p.render();
  assert.equal(p.timers.size, 1); p.fireTimer(); await flush();
  assert.match(p.html(), /正在分析，可继续对局/);
  assert.equal((p.html().match(/正在分析/g) || []).length, 1);
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
  assert.equal(p.messages.find(m => m.type === 'model:analyze').task, 'combined');
  p.resolve(modelResult()); await flush(); p.render(); assert.equal(p.timers.size, 0);
  assert.doesNotMatch(p.html(), /正在分析，可继续对局/);
  p.state.lastStep = 2; p.render(); assert.ok([...p.timers.values()][0].delay > 7000); p.fireTimer(); await flush();
  assert.match(p.html(), /正在分析，可继续对局/);
  assert.doesNotMatch(p.html(), /局面或分析功能已变化，以下为旧结果，请重新分析/);
  assert.equal((p.html().match(/正在分析/g) || []).length, 1);
  // Discarding into opponent's turn keeps the in-flight analysis running instead of cancelling.
  p.state.turn = (p.state.selfSeat + 1) % 4; p.state.lastStep = 3; p.state.selfHand = p.state.selfHand.slice(0, 13); p.render();
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), false);
  assert.match(p.html(), /正在分析，可继续对局/);
  // When the next own-discard turn arrives before it finishes, cancel the old request and schedule the new turn.
  p.state.turn = p.state.selfSeat; p.state.lastStep = 4; p.state.selfHand = [...p.state.selfHand, '9p']; p.render();
  p.resolve(modelResult()); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), true);
  assert.equal(p.hints.at(-1), null); assert.equal(p.timers.size, 1);
  p.destroy();
});

test('model threshold uses local analysis before the selected turn and model analysis starting at it', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, modelFromTurn: 7 }, turnProgress: { status: 'known', source: 'events', bySeat: [1,1,1,1], reason: null } }); await flush();
  p.state.turn = p.state.selfSeat; p.state.lastStep = 1; p.render(); p.fireTimer(); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  assert.match(p.html(), /本地分析 · 未调用模型/);
  p.state.players[p.state.selfSeat].discards = Array.from({ length: 6 }, (_, i) => ({ tile: `${i + 1}p` }));
  p.state.turnProgress.bySeat[p.state.selfSeat] = 7;
  p.state.lastStep = 7; p.render(); p.fireTimer(); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
  p.resolve(modelResult()); await flush(); p.destroy();
});

test('model off, replay and disabled features suppress automatic model calls', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, interval: 8 } }); await flush();
  p.state.turn = p.state.selfSeat; p.render();
  p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: false } }); p.fireTimer(); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: true } }); assert.equal(p.timers.size, 1);
  p.element('analysis-mode-replay').onclick(); assert.equal(p.timers.size, 0);
  for (const key of ['danger', 'efficiency', 'strategy']) toggle(p, 'feature-' + key, false);
  assert.equal(p.timers.size, 0); assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  p.destroy();
});

test('automatic model cap stops further requests but manual analysis remains available', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, limit: 1 } }); await flush();
  p.state.turn = p.state.selfSeat; p.state.lastStep = 1; p.render(); p.fireTimer(); await flush(); p.resolve(modelResult()); await flush();
  p.state.lastStep = 2; p.render(); assert.equal(p.timers.size, 0);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 2); p.resolve(modelResult()); await pending; p.destroy();
});

test('disabling strategic advice retains mathematical discard comparison and saved feature settings', async () => {
  const p = panel({ preferences: { useModel: false } }); await flush();
  p.state.selfHand[13] = '5z'; p.render();
  toggle(p, 'feature-strategy', false);
  await p.element('model-run').onclick({ isTrusted: true });
  assert.match(globalSection(p), /仅按牌效率比较/); assert.equal(p.hints.at(-1), null);
  const saved = p.messages.find(m => m.type === 'model:preferences'); assert.equal(saved.preferences.strategy, false);
  assert.equal(saved.preferences.danger, true); assert.equal(saved.preferences.efficiency, true);
  p.destroy();
});

test('local completed shape is identified without recommending a discard', async () => {
  const p = panel({ preferences: {} }); await flush();
  await p.element('model-run').onclick({ isTrusted: true });
  assert.match(globalSection(p), /当前手牌已成和牌形/); assert.equal(p.hints.at(-1), null);
  p.destroy();
});

test('unknown collector turns never cross a turn threshold from river length, but every-turn mode still works', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, modelFromTurn: 7 } }); await flush();
  p.state.turn = p.state.selfSeat;
  p.state.players[p.state.selfSeat].discards = Array.from({ length: 12 }, (_, i) => ({ tile: `${i % 9 + 1}p` }));
  p.render(); assert.match(p.html(), /巡目未知/);
  p.fireTimer(); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:analyze'), false);
  const globalPending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
  p.resolve(modelResult()); await globalPending;
  p.element('model-from-turn').onchange({ isTrusted: true, target: { value: '1' } });
  p.fireTimer(); await flush(); assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 2);
  p.resolve(modelResult()); await flush(); p.destroy();
});

test('loss of turn confidence cancels pending threshold requests and discards delayed results', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true, consent: true, modelFromTurn: 7 }, turnProgress: { status: 'known', source: 'events', bySeat: [7,7,7,7], reason: null } }); await flush();
  p.state.turn = p.state.selfSeat; p.render(); p.fireTimer(); await flush();
  p.state.turnProgress = { status: 'unknown', source: 'events', bySeat: [null,null,null,null], reason: 'event_gap' }; p.render();
  p.resolve(modelResult()); await flush();
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), true);
  assert.doesNotMatch(p.html(), /测试结论/); assert.equal(p.hints.at(-1), null);
  p.fireTimer(); await flush(); assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1); p.destroy();
});

test('global result survives play but configuration invalidation hides prior display', async () => {
  const p = automaticPanel(); await flush();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const response = modelResult(); response.result.decision.reasons = ['保留的全局结论'];
  response.result.decision.action = 'defend';
  p.resolve(response); await pending;
  assert.match(globalSection(p), /防守 · 建议打<\/span>[^]*1m\.svg/);
  const savedHand = p.state.selfHand.slice();
  assert.equal(p.hints.at(-1), null);
  p.state.selfHand[0] = '9p'; p.state.lastStep = 1; p.render();
  assert.match(globalSection(p), /保留的全局结论/);
  assert.match(globalSection(p), /分析时手牌[^]*1m\.svg/);
  p.state.round.index = 1; p.state.lastStep = 2; p.render();
  assert.match(globalSection(p), /东1局/);
  assert.deepEqual(savedHand.slice(0, 1), ['1m']);
  toggle(p, 'feature-efficiency', false);
  p.configChanged(); await flush();
  assert.doesNotMatch(globalSection(p), /保留的全局结论/);
  await automaticResult(p);
  assert.equal(p.hints.at(-1).decision.tile, '1m');
  assert.doesNotMatch(globalSection(p), /保留的全局结论|测试结论/);
  p.destroy();
});

test('manual global analysis captures input and finishes after live changes with all automatic features off', async () => {
  const p = panel({ preferences: { useModel: true, danger: false, efficiency: false, strategy: false, modelFromTurn: 7 } }); await flush();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const request = p.messages.find(m => m.type === 'model:analyze');
  assert.equal(request.task, 'combined');
  assert.equal(request.snapshot.selfHand[0], '1m');
  p.state.selfHand[0] = '9p'; p.state.round.index = 1; p.state.lastStep = 3; p.render();
  toggle(p, 'feature-danger', true);
  p.resolve(modelResult()); await pending;
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), false);
  assert.match(globalSection(p), /东1局[^]*测试结论/);
  assert.match(globalSection(p), /警戒/);
  assert.equal(p.hints.at(-1), null);
  p.destroy();
});

test('global analysis after discarding prioritizes in-progress status over stale automatic output', async () => {
  const p = automaticPanel(); await flush(); await automaticResult(p);
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.state.selfHand.pop(); p.state.turn = 2; p.state.lastStep = 2; p.render();
  assert.match(p.html(), /正在分析，可继续对局/);
  assert.doesNotMatch(p.html(), /局面或分析功能已变化，以下为旧结果，请重新分析/);
  assert.equal(p.hints.at(-1), null);
  p.resolve(modelResult()); await pending;
  assert.match(globalSection(p), /测试结论/);
  assert.doesNotMatch(p.html(), /正在分析/);
  p.destroy();
});

test('retry keeps the previous global result during loading, failure and cancellation and replaces only on success', async () => {
  const p = panel(); await flush();
  let pending = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(modelResult()); await pending;
  pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  assert.match(globalSection(p), /测试结论/);
  p.resolve({ ok: false, error: '服务暂不可用' }); await pending;
  assert.match(globalSection(p), /测试结论[^]*服务暂不可用/);
  pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.element('model-cancel').onclick({ isTrusted: true });
  const replacement = modelResult(); replacement.result.decision.reasons = ['新全局结论'];
  p.resolve(replacement); await pending;
  assert.match(globalSection(p), /测试结论/); assert.doesNotMatch(globalSection(p), /新全局结论/);
  pending = p.element('model-run').onclick({ isTrusted: true }); await flush(); p.resolve(replacement); await pending;
  assert.match(globalSection(p), /新全局结论/); assert.doesNotMatch(globalSection(p), /测试结论|服务暂不可用/);
  p.destroy();
});

test('manual followups send bounded questions and context while accounting stays in a disclosure', async () => {
  const p = panel({ analysisContext: () => ({ identity: { matchId: 'match1', roundStartId: 'start1' }, position: 3, events: [] }) });
  await flush();
  p.element('model-question').oninput({ target: { value: '为什么保留两面？' } });
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const sent = p.messages.find(m => m.type === 'model:analyze');
  assert.equal(sent.lane, 'manual-review'); assert.equal(sent.question, '为什么保留两面？');
  assert.equal(sent.context.identity.matchId, 'match1'); assert.equal(sent.context.position, 3);
  const response = modelResult();
  Object.assign(response, { usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: null, cacheWriteTokens: 0, reasoningTokens: null },
    cost: { currency: 'USD', totalCost: null }, calls: 1, elapsedMs: 42, contextMode: 'round' });
  p.resolve(response); await pending;
  assert.match(p.html(), /<details data-section="usage"><summary>用量与费用/);
  assert.match(p.html(), /缓存读取 未知/); assert.match(p.html(), /小局上下文/);
  assert.doesNotMatch(p.html(), /<details data-section="usage" open/);
  p.destroy();
});


test('engine melds, wins, phases and verified reach discard render with distinct tile meanings', async () => {
  const cases = [
    [{ type: 'chi', actor: 1, target: 0, pai: '3m', consumed: ['1m','2m'] }, 'response', /吃/, /鸣牌来源：东家.*鸣牌：/],
    [{ type: 'pon', actor: 1, target: 2, pai: 'P', consumed: ['P','P'] }, 'response', /碰/, /手牌用牌/],
    [{ type: 'daiminkan', actor: 1, target: 2, pai: '5mr', consumed: ['5m','5m','5m'] }, 'response', /大明杠/, /杠后等待补牌/],
    [{ type: 'ankan', actor: 1, consumed: ['1m','1m','1m','1m'] }, 'draw', /暗杠/, /杠后等待补牌/],
    [{ type: 'kakan', actor: 1, pai: 'P', consumed: ['P','P','P'] }, 'draw', /加杠/, /加杠牌/],
    [{ type: 'hora', actor: 1, target: 1, pai: 'P' }, 'draw', /自摸/, /和牌张/],
    [{ type: 'hora', actor: 1, target: 2, pai: 'C' }, 'response', /荣和/, /荣和来源/],
    [{ type: 'none', actor: 1 }, 'response', /跳过响应/, /他家弃牌响应/]
  ];
  for (const [action, phase, label, detail] of cases) {
    const p = panel({ provider: 'mjai', engineRequest: () => ({ events: [] }) }); await flush();
    assert.equal(p.element('model-run').disabled, undefined);
    const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
    const response = modelResult(); response.engine = { format: 'majsoul-engine-result-v1', action, phase, followUp: null };
    response.result.decision = { action: 'unknown', tile: null, reasons: [] };
    response.result.danger = []; response.result.efficiency = [];
    p.resolve(response); await pending;
    assert.match(globalSection(p), label); assert.match(globalSection(p), detail);
    assert.doesNotMatch(globalSection(p), /建议打|首选建议/); p.destroy();
  }
  const p = panel({ provider: 'mjai', engineRequest: () => ({ events: [] }) }); await flush();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  const response = modelResult(); response.engine = { action: { type: 'reach', actor: 1 }, phase: 'draw', followUp: { type: 'dahai', actor: 1, pai: '1m', tsumogiri: false } };
  p.resolve(response); await pending;
  assert.match(globalSection(p), /已验证立直配套弃牌/); assert.match(globalSection(p), /建议打/); p.destroy();
});


test('hybrid stage publishes action, late stage cannot replace current and teaching preserves old card', async () => {
  const p = panel({ discussions: true, provider: 'mjai', status: () => ({ enabled: true, provider: 'mjai', workflow: 'mortal-explain', preferences: { automatic: true, useModel: true } }), manualTimers: true, engineRequest: () => ({ format: 'majsoul-mjai-v1', seat: 1, events: [] }) });
  await flush(); p.state.turn = 1; p.state.lastStep = 1; p.render(); p.fireTimer(); await flush();
  const request = p.messages.find(m => m.type === 'model:analyze');
  assert.equal(request.lane, 'live');
  const a = { ...modelResult(), workflow: 'mortal-explain', engine: { action: { type: 'dahai', actor: 1, pai: '1m' } }, explanation: { status: 'pending' } };
  const record = { id: 'hybrid-fixture', snapshot: request.snapshot, context: { position: 1 }, analysis: a, at: Date.now(), chat: [], revision: 0 };
  p.stage({ clientRunId: request.clientRunId, analysis: a, record });
  assert.match(p.html(), /建议已出，正在解释/); assert.equal(p.hints.at(-1).decision.tile, '1m');
  p.state.lastStep = 2; p.state.selfHand[0] = '9p'; p.render();
  assert.equal(p.hints.at(-1), null); assert.match(p.html(), /测试结论/); assert.match(p.html(), /暂无当前可用建议/);
  p.stage({ clientRunId: request.clientRunId, analysis: { ...a, model: 'LATE_BAD_STAGE' }, record });
  assert.doesNotMatch(p.html(), /LATE_BAD_STAGE/);
  p.resolve({ ...a, explanation: { status: 'completed', summary: 'LATE_TEACHING' }, discussionRecord: record }); await flush();
  assert.doesNotMatch(p.html(), /LATE_TEACHING/); assert.equal(p.hints.at(-1), null);
  p.destroy();
});


test('clearing or configuration invalidation fences an already parsing official report before any record save', async () => {
  let finish;
  const p = panel({ discussions: true, importOfficialReport: () => new Promise(resolve => { finish = resolve; }) });
  await flush(); p.position.mode = 'replay'; p.render();
  const pending = p.element('official-file').onchange({ isTrusted: true, target: { files: [{ size: 1, text: async () => 'HTML' }] } });
  await flush(); p.configChanged(); await flush();
  finish({ model: 'LATE_IMPORTED_REPORT', entries: [], coverage: {} }); await pending;
  assert.doesNotMatch(p.html(), /LATE_IMPORTED_REPORT/);
  assert.equal(p.messages.some(m => m.type === 'discussion:save'), false);
  p.destroy();
});

test('network uncertainty cancels pending analysis, fences late results and resumes only after recovery', async () => {
  const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: true } });
  await flush(); p.state.turn = 1; p.state.lastStep = 1; p.render(); p.fireTimer(); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
  p.position.health = { state: 'uncertain', revision: 1 }; p.render();
  assert.equal(p.timers.size, 0);
  assert.equal(p.hints.at(-1), null);
  assert.match(p.html(), /当前局面待确认/);
  assert.ok(p.messages.some(m => m.type === 'model:cancel'));
  const late = modelResult(); late.result.decision.reasons = ['STALE_NETWORK_RESULT'];
  p.resolve(late); await flush();
  assert.doesNotMatch(p.html(), /STALE_NETWORK_RESULT/);
  p.position.health = { state: 'recovering', revision: 2 }; p.render();
  assert.equal(p.timers.size, 0); assert.match(p.html(), /正在同步局面/);
  p.position.health = { state: 'ready', revision: 3 }; p.render();
  p.fireTimer(); await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 2);
  p.destroy();
});

test('a completed synchronization invalidates an earlier manual request even at the same position', async () => {
  const p = panel(); await flush();
  p.position.health = { state: 'ready', revision: 0 }; p.render();
  const pending = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.position.health = { state: 'ready', revision: 2 }; p.render();
  const late = modelResult(); late.result.decision.reasons = ['BEFORE_SYNC_MANUAL_RESULT'];
  p.resolve(late); await pending;
  assert.doesNotMatch(p.html(), /BEFORE_SYNC_MANUAL_RESULT/);
  assert.ok(p.messages.some(m => m.type === 'model:cancel'));
  p.destroy();
});

test('live local result heading shows captured round without exposing internal event numbers', async () => {
  for (const step of [13, 0]) {
    const p = panel({ manualTimers: true, preferences: { automatic: true, useModel: false } }); await flush();
    p.state.turn = p.state.selfSeat; p.state.lastStep = step;
    p.render(); p.fireTimer(); await flush();
    assert.match(p.html(), /analysis-heading[\s\S]*?东1局/);
    assert.doesNotMatch(p.html(), /事件 \d+|事件 未知/);
    p.destroy();
  }
});

test('connection guidance distinguishes waiting, recovered collector and game-owned errors', async () => {
  const p = panel(); await flush();
  assert.doesNotMatch(p.html(), /局面已重新确认/);
  p.position.contextIdentity = { matchId: 'match', roundStartId: 'before' };
  p.position.health = { state: 'uncertain', revision: 1 }; p.render();
  assert.match(p.html(), /请先等待游戏自动重连/);
  assert.match(p.html(), /游戏内重连或刷新页面/);
  const round = p.state.round;
  p.state.round = null;
  p.position.contextIdentity = { matchId: 'match', roundStartId: null };
  p.position.health = { state: 'recovering', revision: 2 }; p.render();
  assert.match(p.html(), /正在同步局面/);
  assert.match(p.html(), /请等待游戏同步完成/);
  assert.doesNotMatch(p.html(), /等待开局数据|进入对局或打开牌谱后自动采集局面/);
  assert.doesNotMatch(p.html(), /局面已重新确认/);
  p.state.round = round;
  p.position.contextIdentity = { matchId: 'match', roundStartId: 'rebuilt' };
  p.position.health = { state: 'ready', revision: 3 }; p.render();
  assert.match(p.html(), /局面已重新确认/);
  assert.match(p.html(), /插件无法关闭游戏弹窗/);
  p.state.round = { wind: 0, index: 1 }; p.render();
  assert.doesNotMatch(p.html(), /局面已重新确认/);
  p.position.health = { state: 'uncertain', revision: 4 }; p.render();
  p.position.mode = 'replay'; p.render();
  assert.doesNotMatch(p.html(), /请先等待游戏自动重连|插件无法关闭游戏弹窗/);
  p.destroy();
});

test('idle lobby state before a match starts hides the red uncertainty warning while keeping manual run gated', async () => {
  const p = panel(); await flush();
  p.state.round = null;
  p.state.complete = false;
  p.position.health = { state: 'ready', revision: 0 };
  p.render();
  assert.doesNotMatch(p.html(), /当前局面待确认/);
  assert.doesNotMatch(p.html(), /请先等待开局数据/);
  assert.match(p.html(), /等待开局数据/);
  assert.match(p.html(), /id="model-run" disabled/);

  p.element('model-preview').onclick();
  assert.match(p.html(), /<p class="muted">请先等待开局数据。<\/p>/);
  assert.doesNotMatch(p.html(), /<p class="warn">请先等待开局数据。<\/p>/);
  assert.doesNotMatch(p.html(), /<pre>请先等待开局数据。<\/pre>/);
  p.element('model-preview').onclick();

  p.state.round = { wind: 0, index: 0 };
  p.render();
  assert.match(p.html(), /当前局面待确认/);

  p.state.round = null;
  p.position.health = { state: 'uncertain', revision: 1 };
  p.render();
  assert.match(p.html(), /当前局面待确认/);
  p.destroy();
});

test('settings action errors render inline beside the settings buttons instead of leaking into analysis-main', async () => {
  let reportError = null;
  const p = panel({ settingsActions: (_anchor, report) => { reportError = report; } });
  await flush();
  assert.equal(typeof reportError, 'function');
  reportError('请先在扩展设置的“聊天分享”中开启发送。');
  const html = p.html();
  const mainBlock = html.slice(html.indexOf('class="analysis-main"'), html.indexOf('data-section="reasons"'));
  const controlsBlock = html.slice(html.indexOf('data-section="controls"'));
  assert.doesNotMatch(mainBlock, /聊天分享/);
  assert.match(controlsBlock, /class="warn analysis-settings-error"[^>]*>请先在扩展设置的“聊天分享”中开启发送。/);
  assert.doesNotMatch(controlsBlock, /id="model-refresh"|刷新状态/);
  assert.match(controlsBlock, /id="feature-danger" type="checkbox" checked[\s\S]*id="feature-efficiency" type="checkbox" checked[\s\S]*id="feature-strategy" type="checkbox" checked/);
  assert.match(controlsBlock, /data-section="debug" class="analysis-settings-debug"[\s\S]*调试与数据预览[\s\S]*id="model-preview"/);
  p.destroy();
});

test('first-run non-intrusive coachmark points directly to model-settings beside switches, supports skip, and stays hidden once configured', async () => {
  const p1 = panel({ status: () => ({ enabled: false }) });
  await flush();
  assert.doesNotMatch(p1.html(), /analysis-onboarding-overlay/);
  assert.match(p1.html(), /analysis-coachmark is-point-up-right/);
  assert.match(p1.html(), /id="model-settings" class="analysis-model-config is-highlighted"/);
  assert.match(p1.html(), /首次使用/);
  assert.match(p1.html(), /接入你自己的 API/);
  assert.match(p1.html(), /id="analysis-onboarding-skip"[^>]*>跳过<\/button>/);
  p1.element('analysis-onboarding-skip').onclick();
  assert.doesNotMatch(p1.html(), /analysis-coachmark/);
  p1.destroy();

  const p2 = panel({ status: () => ({ enabled: false }) });
  await flush();
  p2.element('analysis-onboarding-settings').onclick({ isTrusted: true });
  assert.doesNotMatch(p2.html(), /analysis-coachmark/);
  assert.ok(p2.messages.some(m => m.type === 'model:settings'));
  p2.destroy();

  const p3 = panel({ status: () => ({ enabled: false }) });
  await flush();
  p3.element('model-settings').onclick({ isTrusted: true });
  assert.doesNotMatch(p3.html(), /analysis-coachmark/);
  assert.ok(p3.messages.some(m => m.type === 'model:settings'));
  p3.destroy();

  const p4 = panel({ status: () => ({ enabled: true }) });
  await flush();
  assert.doesNotMatch(p4.html(), /analysis-coachmark/);
  p4.destroy();
});

test('follow-up box omits optional tag, adds inline send button, and supports IME-safe Enter submit', async () => {
  const p = panel({ preferences: { useModel: true, consent: true } });
  await flush();
  assert.match(p.html(), /<label for="model-question">追问<\/label>/);
  assert.doesNotMatch(p.html(), /追问（可选）/);
  assert.match(p.html(), /id="model-question-send" disabled>发送<\/button>/);

  const q = p.element('model-question');
  const sendBtn = p.element('model-question-send');
  q.oninput({ target: { value: '为什么不打 5p？' } });
  assert.equal(sendBtn.disabled, false);

  // Shift+Enter and IME composition must not send.
  q.onkeydown({ isTrusted: true, key: 'Enter', shiftKey: true, preventDefault() {} });
  q.onkeydown({ isTrusted: true, key: 'Enter', isComposing: true, preventDefault() {} });
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 0);

  // Plain Enter sends immediately.
  const pending = q.onkeydown({ isTrusted: true, key: 'Enter', shiftKey: false, isComposing: false, preventDefault() {} });
  await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:analyze').length, 1);
  p.resolve(modelResult());
  await pending;
  p.destroy();
});

test('toggling LLM without an enabled model reverts toggle, guides user to settings, and allows enabling once configured', async () => {
  let enabled = false;
  const p = panel({ status: () => ({ enabled, preferences: { useModel: false } }) });
  await flush();
  p.element('analysis-onboarding-skip').onclick();

  const toggleTarget = { checked: true };
  p.element('model-use-llm').onchange({ isTrusted: true, target: toggleTarget });
  assert.equal(toggleTarget.checked, false);
  assert.equal(p.messages.some(m => m.type === 'model:preferences' && m.preferences?.useModel === true), false);
  assert.match(p.html(), /analysis-model-callout/);
  assert.match(p.html(), /请先点这里配置模型/);
  assert.match(p.html(), /id="model-settings" class="analysis-model-config is-highlighted"/);

  p.element('model-settings').onclick({ isTrusted: true });
  assert.doesNotMatch(p.html(), /analysis-model-callout/);
  assert.ok(p.messages.some(m => m.type === 'model:settings'));

  enabled = true;
  p.configChanged();
  await flush();
  const activeTarget = { checked: true };
  p.element('model-use-llm').onchange({ isTrusted: true, target: activeTarget });
  assert.equal(activeTarget.checked, true);
  assert.doesNotMatch(p.html(), /analysis-model-callout/);
  assert.ok(p.messages.some(m => m.type === 'model:preferences' && m.preferences?.useModel === true));
  p.destroy();
});

test('usage disclosure shows cache hit rate and falls back to approxTotalCost when exact cost is unavailable', async () => {
  const p = panel(); await flush();
  const run = p.element('model-run').onclick({ isTrusted: true }); await flush();
  p.resolve({
    ...modelResult(),
    contextMode: 'round', calls: 1, elapsedMs: 320,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: null, uncachedInputTokens: 200 },
    cost: { currency: 'CNY', totalCost: null, approxTotalCost: 0.0026 }
  });
  await run;
  assert.match(p.html(), /缓存读取 800（命中 80%）/);
  assert.match(p.html(), /≤ 0\.002600 元（按输入价估算）/);
  p.destroy();
});

test('model-settings catches synchronous Extension context invalidated throws and displays visible error outside collapsed controls', async () => {
  let invalidated = false;
  const p = panel({
    sendMessage(message, messages) {
      messages.push(message);
      if (invalidated) throw new Error('Extension context invalidated.');
      if (message.type === 'model:status') return Promise.resolve({ enabled: true, provider: 'chat', preferences: { useModel: false } });
      return Promise.resolve({ ok: true });
    }
  });
  await flush();

  // Simulate reloading the extension while the game page stays open.
  invalidated = true;
  assert.doesNotThrow(() => {
    p.element('model-settings').onclick({ isTrusted: true });
  });
  await flush();

  const html = p.html();
  const statusBlock = html.slice(html.indexOf('class="analysis-main-only"'), html.indexOf('class="analysis-main"'));
  const toolsBlock = html.slice(html.indexOf('class="analysis-tools-only"'));
  const controlsBlock = html.slice(html.indexOf('data-section="controls"'));
  assert.match(statusBlock, /class="warn analysis-settings-error analysis-connection-error"[^>]*>扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。/);
  assert.doesNotMatch(toolsBlock, /扩展已重新加载/);
  assert.doesNotMatch(controlsBlock, /扩展已重新加载/);
  p.destroy();
});

test('model-settings surfaces runtime.id loss and failed background openOptionsPage responses outside collapsed controls', async () => {
  const p = panel({
    sendMessage(message, messages) {
      messages.push(message);
      if (message.type === 'model:status') return Promise.resolve({ enabled: true, provider: 'chat', preferences: { useModel: false } });
      if (message.type === 'model:settings') return Promise.resolve({ ok: false, error: '无法打开模型配置页，请前往浏览器扩展页打开。' });
      return Promise.resolve({ ok: true });
    }
  });
  await flush();

  p.element('model-settings').onclick({ isTrusted: true });
  await flush();
  let html = p.html();
  let statusBlock = html.slice(html.indexOf('class="analysis-main-only"'), html.indexOf('class="analysis-main"'));
  assert.match(statusBlock, /无法打开模型配置页，请前往浏览器扩展页打开。/);

  // Dropping runtime.id also triggers visible reload guidance in the status area without throwing.
  delete p.chrome.runtime.id;
  assert.doesNotThrow(() => {
    p.element('model-settings').onclick({ isTrusted: true });
  });
  await flush();
  html = p.html();
  statusBlock = html.slice(html.indexOf('class="analysis-main-only"'), html.indexOf('class="analysis-main"'));
  assert.match(statusBlock, /扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。/);
  p.destroy();
});

test('independent LLM and Mortal toggles cover all four modes, fall back to pure rules when both off, default automatic on, and preserve discussions', async () => {
  let activeProvider = 'chat';
  let activeWorkflow = 'llm';
  const p = panel({
    discussions: true,
    manualTimers: true,
    engineRequest: () => ({ format: 'majsoul-mjai-v1', seat: 1, events: [] }),
    status: () => ({
      enabled: true,
      provider: activeProvider,
      workflow: activeWorkflow,
      preferences: { useModel: false, danger: true, efficiency: true, strategy: false },
      modes: {
        chat: { ready: true },
        mjai: { ready: true, workflow: activeWorkflow === 'mortal-explain' ? 'mortal-explain' : 'engine' },
        mjaiEngine: { ready: true, workflow: 'engine' },
        mjaiExplain: { ready: true, workflow: 'mortal-explain' }
      }
    }),
    switchMode: message => {
      activeProvider = message.provider;
      activeWorkflow = activeProvider === 'mjai' ? (message.workflow || 'engine') : 'llm';
      return {
        ok: true,
        enabled: true,
        provider: activeProvider,
        workflow: activeWorkflow,
        modes: {
          chat: { ready: true },
          mjai: { ready: true, workflow: activeWorkflow === 'mortal-explain' ? 'mortal-explain' : 'engine' },
          mjaiEngine: { ready: true, workflow: 'engine' },
          mjaiExplain: { ready: true, workflow: 'mortal-explain' }
        }
      };
    }
  });
  await flush();

  // Defaults: automatic ON, both 调用模型 and 本地模型(mortal) OFF (pure rules fallback).
  assert.match(p.html(), /class="analysis-engine-switches"[\s\S]*id="model-auto" type="checkbox" checked[\s\S]*id="model-use-llm" type="checkbox"  >[\s\S]*id="model-use-mortal" type="checkbox"  >/);
  assert.match(p.html(), /id="model-use-llm" type="checkbox"  >[\s\S]*<span>调用模型<\/span>/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >[\s\S]*<span>本地模型\(mortal\)<\/span>/);
  assert.doesNotMatch(p.html(), /id="model-quick-select"/);

  // Turning LLM ON enters pure LLM mode and exposes follow-up input + model bar.
  p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: true } });
  await flush();
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
  assert.match(p.html(), /<label for="model-question">追问<\/label>/);
  assert.match(p.html(), /id="model-quick-select"/);

  // Create a recorded decision first so we can verify mode switch preserves discussion history.
  const run = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve(modelResult());
  await run;
  await flush();
  assert.match(p.html(), /最新分析/);

  // Turning Mortal ON while LLM is ON enters Mortal + LLM (mortal-explain) mode.
  p.state.turn = p.state.selfSeat;
  p.state.lastStep++;
  p.render();
  assert.equal(p.timers.size, 1);

  await p.element('model-use-mortal').onchange({ isTrusted: true, target: { checked: true } });
  await flush();
  assert.equal(p.messages.some(m => m.type === 'model:switch-mode' && m.provider === 'mjai' && m.workflow === 'mortal-explain'), true);
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox" checked/);
  assert.match(p.html(), /已自动开启「攻守建议」以配合本地 Mortal/);
  assert.match(p.html(), /id="feature-strategy" type="checkbox" checked/);
  assert.match(p.html(), /class="analysis-engine-switches"[\s\S]*id="model-auto" type="checkbox" checked[\s\S]*id="model-use-llm" type="checkbox" checked[\s\S]*id="model-use-mortal" type="checkbox" checked/);
  assert.match(p.html(), /id="model-quick-select"/);
  assert.doesNotMatch(p.html(), /<label for="model-question">追问<\/label>/);
  assert.match(p.html(), /上次分析/);
  assert.equal(p.timers.size, 1);

  // Turning LLM OFF while Mortal is ON enters pure local Mortal (engine) mode and hides LLM model bar.
  await p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: false } });
  await flush();
  assert.equal(p.messages.some(m => m.type === 'model:switch-mode' && m.provider === 'mjai' && m.workflow === 'engine'), true);
  assert.match(p.html(), /id="model-use-llm" type="checkbox"  >/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox" checked/);
  assert.doesNotMatch(p.html(), /id="model-quick-select"/);
  assert.match(p.html(), /上次分析/);

  // Turning LLM ON then Mortal OFF switches back to pure LLM and restores top follow-up box.
  await p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: true } });
  await flush();
  await p.element('model-use-mortal').onchange({ isTrusted: true, target: { checked: false } });
  await flush();
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
  assert.match(p.html(), /<label for="model-question">追问<\/label>/);
  assert.match(p.html(), /上次分析/);

  // Turning LLM OFF leaves both OFF -> falls back to pure rules (useModel: false).
  p.element('model-use-llm').onchange({ isTrusted: true, target: { checked: false } });
  await flush();
  assert.match(p.html(), /id="model-use-llm" type="checkbox"  >/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
  assert.ok(p.messages.some(m => m.type === 'model:preferences' && m.preferences?.useModel === false));
  p.destroy();
});

test('toggling an unconfigured Mortal mode shows targeted callout and opens the corresponding settings tab', async () => {
  const p = panel({
    status: () => ({
      enabled: true,
      provider: 'chat',
      workflow: 'llm',
      preferences: { useModel: true },
      modes: {
        chat: { ready: true },
        mjai: { ready: false, workflow: 'engine', reason: '请先点这里配置本地 Mortal', settingsTab: 'mjai' },
        mjaiEngine: { ready: false, workflow: 'engine', reason: '请先点这里配置本地 Mortal', settingsTab: 'mjai' },
        mjaiExplain: { ready: false, workflow: 'mortal-explain', reason: '请先点这里配置本地 Mortal', settingsTab: 'mjai' }
      }
    }),
    switchMode: () => ({
      ok: false,
      error: '请先点这里配置本地 Mortal',
      settingsTab: 'mjai',
      modes: {
        chat: { ready: true },
        mjai: { ready: false, workflow: 'engine', reason: '请先点这里配置本地 Mortal', settingsTab: 'mjai' }
      }
    })
  });
  await flush();

  const target = { checked: true };
  await p.element('model-use-mortal').onchange({ isTrusted: true, target });
  await flush();
  assert.equal(target.checked, false);
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
  assert.match(p.html(), /analysis-model-callout/);
  assert.match(p.html(), /请先点这里配置本地 Mortal/);
  assert.match(p.html(), /id="model-settings" class="analysis-model-config is-highlighted"/);

  p.element('model-settings').onclick({ isTrusted: true });
  await flush();
  assert.doesNotMatch(p.html(), /analysis-model-callout/);
  assert.deepEqual(structuredClone(p.messages.findLast(m => m.type === 'model:settings')), { type: 'model:settings', provider: 'mjai' });
  p.destroy();
});

test('mjai failures and three-player games offer quick fallback to pure LLM, and mode-switched broadcast keeps discussions', async () => {
  let activeProvider = 'mjai';
  let activeWorkflow = 'mortal-explain';
  const p = panel({
    discussions: true,
    engineRequest: () => ({ format: 'majsoul-mjai-v1', seat: 1, events: [] }),
    status: () => ({
      enabled: true,
      provider: activeProvider,
      workflow: activeWorkflow,
      preferences: { useModel: true },
      modes: {
        chat: { ready: true },
        mjai: { ready: true, workflow: 'mortal-explain' }
      }
    }),
    switchMode: message => {
      activeProvider = message.provider;
      activeWorkflow = activeProvider === 'mjai' ? (message.workflow || 'mortal-explain') : 'llm';
      return {
        ok: true,
        enabled: true,
        provider: activeProvider,
        workflow: activeWorkflow,
        modes: { chat: { ready: true }, mjai: { ready: true, workflow: 'mortal-explain' } }
      };
    }
  });
  await flush();

  // Save a decision first.
  const first = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve(modelResult());
  await first;
  await flush();
  assert.match(p.html(), /最新分析/);

  // Fail a manual mjai request -> inline "切回纯 LLM" fallback button appears.
  const failed = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve({ ok: false, error: '无法连接本地引擎服务。' });
  await failed;
  assert.match(p.html(), /id="model-fallback-chat-global"[^>]*>切回纯 LLM<\/button>/);

  await p.element('model-fallback-chat-global').onclick({ isTrusted: true });
  await flush();
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox"  >/);
  assert.doesNotMatch(p.html(), /无法连接本地引擎服务/);
  assert.match(p.html(), /上次分析/);

  // Cross-tab model:mode-switched broadcast refreshes provider while retaining discussion records.
  activeProvider = 'mjai';
  activeWorkflow = 'mortal-explain';
  await new Promise(resolve => setTimeout(resolve, 520));
  p.modeSwitched();
  await flush();
  assert.match(p.html(), /id="model-use-llm" type="checkbox" checked/);
  assert.match(p.html(), /id="model-use-mortal" type="checkbox" checked/);
  assert.match(p.html(), /最新分析/);
  p.destroy();
});

test('decision card hides redundant metadata, folds secondary tools, and preserves line breaks and bullet structure in advice', async () => {
  const p = panel({ discussions: true, turnProgress: { status: 'known', source: 'events', bySeat: [3, 3, 3, 3], reason: null } });
  await flush();
  p.state.lastStep = 15;
  p.render();

  const first = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve({
    ok: true,
    model: 'deepseek-flash',
    result: {
      task: 'combined',
      danger: [],
      efficiency: [],
      decision: {
        action: 'attack',
        tile: '1m',
        reasons: [
          '当前没有立直，优先以牌效率推进。\n保留二向听并兼顾听口。',
          '1m 与 4z 同为二向听，进张上界并列。',
          '- 保留高价值搭子，<script>bad</script> 不被解析。'
        ]
      },
      limitations: []
    }
  });
  await first;
  await flush();

  const html = p.html();
  // Single live record hides the navigator completely and strips noisy boilerplate.
  assert.doesNotMatch(html, /class="decision-navigator(?:\s|")|切换已记录分析|可回看所有已生成分析|固定在该决策时点|· combined/);
  // Header stays concise (omits round & honba by default) while model/time/round live inside collapsed detail.
  const card = html.slice(html.indexOf('<article class="decision-discussion"'), html.indexOf('</article>'));
  const cardHead = card.slice(0, card.indexOf('<div class="analysis-decision">'));
  assert.match(cardHead, /class="discussion-status-dot is-live"/);
  assert.match(cardHead, />最新分析 · 第3巡<\/strong>/);
  assert.doesNotMatch(cardHead, />[^<]*(?:东1局|0本场|deepseek-flash)[^<]*<\/strong>/);
  // Advice preserves line breaks (<br>) and separates supporting points into list items with HTML escaped, without duplicating the model name shown in the control bar.
  const decisionBox = card.slice(card.indexOf('<div class="analysis-decision">'), card.indexOf('<div class="discussion-disclosures">'));
  assert.doesNotMatch(decisionBox, /class="analysis-decision-model"|deepseek-flash/);
  assert.match(decisionBox, /class="analysis-reason-lead">当前没有立直，优先以牌效率推进。<br>保留二向听并兼顾听口。<\/p>/);
  assert.match(decisionBox, /<ul class="analysis-reason-list"><li>1m 与 4z 同为二向听，进张上界并列。<\/li><li>保留高价值搭子，&lt;script&gt;bad&lt;\/script&gt; 不被解析。<\/li><\/ul>/);
  assert.doesNotMatch(decisionBox, /<script>/);
  // Follow-up and full details start collapsed when no question has been asked.
  assert.match(card, /<details data-section="discussion-followup-[^"]*" class="discussion-followup" >/);
  assert.match(card, /<details data-section="discussion-detail-[^"]*" class="discussion-detail" >/);
  assert.match(card, /class="discussion-raw-snapshot"/);

  // Adding a second record merges the navigator into the card header row and hides "回到当前" until history is selected.
  p.state.lastStep = 16;
  p.render();
  const second = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve(modelResult());
  await second;
  await flush();

  const multiHtml = p.html();
  const multiHeader = multiHtml.slice(multiHtml.indexOf('<article class="decision-discussion"'), multiHtml.indexOf('</header>'));
  const navSelect = multiHtml.slice(multiHtml.indexOf('id="decision-position"'), multiHtml.indexOf('</select>', multiHtml.indexOf('id="decision-position"')));
  assert.match(multiHeader, /class="decision-navigator(?:\s|")/);
  assert.match(multiHeader, />最新分析<\/strong>/);
  assert.match(multiHeader, /id="decision-position"/);
  assert.match(multiHeader, /id="decision-prev"/);
  assert.doesNotMatch(multiHeader, /id="discussion-collapse-0"/);
  assert.doesNotMatch(multiHeader, />[^<]*(?:东1局|0本场)[^<]*<\/strong>/);
  assert.match(navSelect, /第3巡 \(1\) · 打1万[^]*第3巡 \(2\) · 打1万/);
  assert.doesNotMatch(navSelect, /事件|combined/);
  assert.match(multiHeader, /id="decision-current"[^>]*hidden>回到最新<\/button>/);

  // Collapse button lives inside .analysis-decision-head and folds only the explanation text below it.
  const multiDecisionBox = multiHtml.slice(multiHtml.indexOf('<div class="analysis-decision"'), multiHtml.indexOf('<div class="discussion-disclosures">'));
  assert.match(multiDecisionBox, /class="analysis-decision-head"[\s\S]*id="discussion-collapse-0"[\s\S]*aria-expanded="true"/);
  assert.match(multiDecisionBox, /class="analysis-reasons"/);
  await p.element('discussion-collapse-0').onclick();
  await flush();
  const collapsedHtml = p.html();
  const collapsedCard = collapsedHtml.slice(collapsedHtml.indexOf('<article class="decision-discussion"'), collapsedHtml.indexOf('</article>'));
  const collapsedBox = collapsedCard.slice(collapsedCard.indexOf('<div class="analysis-decision'), collapsedCard.indexOf('<div class="discussion-disclosures">'));
  assert.match(collapsedBox, /进攻 · 建议打/);
  assert.match(collapsedBox, /id="discussion-collapse-0"[\s\S]*aria-expanded="false"/);
  assert.doesNotMatch(collapsedBox, /class="analysis-reasons"/);
  assert.match(collapsedCard, /追问该决策/);
  assert.match(collapsedCard, /详细依据与局面/);
  await p.element('discussion-collapse-0').onclick();
  await flush();
  assert.match(p.html().slice(p.html().indexOf('<div class="analysis-decision'), p.html().indexOf('<div class="discussion-disclosures">')), /class="analysis-reasons"/);

  p.element('decision-position').onchange({ target: { value: '0' } });
  assert.match(p.html(), /id="decision-current"[^>]* >回到最新<\/button>/);
  p.destroy();
});

test('data source mode bar stays folded in controls during a live match and returns at top outside play', async () => {
  const p = panel();
  await flush();
  const splitControls = () => {
    const html = p.html();
    const idx = html.indexOf('data-section="controls"');
    return { top: html.slice(0, idx), controls: html.slice(idx) };
  };

  // Active live match: mode bar is not shown at the top, folded inside controls, without developer "数据源" jargon.
  let parts = splitControls();
  assert.doesNotMatch(parts.top, /class="analysis-mode-bar"/);
  assert.match(parts.controls, /class="analysis-mode-bar"/);
  assert.doesNotMatch(p.html(), /数据源/);
  assert.match(parts.controls, /id="analysis-mode-live" aria-pressed="true"[\s\S]*实时对局[\s\S]*id="analysis-mode-replay" aria-pressed="false"[\s\S]*牌谱复盘/);

  // Between rounds in the same match: still folded inside controls.
  p.state.phase = 'ended';
  p.render();
  parts = splitControls();
  assert.doesNotMatch(parts.top, /class="analysis-mode-bar"/);
  assert.match(parts.controls, /class="analysis-mode-bar"/);

  // After match ends: returns to top.
  p.state.result = { gameEnded: true };
  p.render();
  parts = splitControls();
  assert.match(parts.top, /class="analysis-mode-bar"/);
  assert.doesNotMatch(parts.controls, /class="analysis-mode-bar"/);

  // Lobby waiting state: shown at top.
  p.state.result = null;
  p.state.round = null;
  p.state.phase = 'waiting';
  p.render();
  parts = splitControls();
  assert.match(parts.top, /class="analysis-mode-bar"/);
  assert.doesNotMatch(parts.controls, /class="analysis-mode-bar"/);

  // Replay mode: shown at top.
  p.state.round = { wind: 0, index: 0 };
  p.state.phase = 'playing';
  p.element('analysis-mode-replay').onclick();
  parts = splitControls();
  assert.match(parts.top, /class="analysis-mode-bar"/);
  assert.doesNotMatch(parts.controls, /class="analysis-mode-bar"/);
  p.destroy();
});

test('latest analysis stays visible after discarding (even during async save) and supports one-click prev/current switching', async () => {
  let holdSave = false, releaseSave = null;
  const storage = {
    value: {},
    async get() { return structuredClone(this.value); },
    async set(v) {
      if (holdSave) await new Promise(resolve => { releaseSave = resolve; });
      this.value = structuredClone(v);
    }
  };
  const p = automaticPanel({
    discussions: true,
    discussionStorage: storage,
    analysisContext: () => ({ identity: { matchId: 'live-m1', roundStartId: 'r1' }, position: p.state.lastStep }),
    turnProgress: { status: 'known', source: 'events', bySeat: [2, 2, 2, 2], reason: null }
  });
  p.position.contextIdentity = { matchId: 'live-m1', roundStartId: 'r1' };
  await flush();

  // First automatic analysis completes, and player discards while discussion:save is still pending.
  p.state.turn = p.state.selfSeat;
  p.state.lastStep = 10;
  p.render();
  p.fireTimer();
  await flush();
  holdSave = true;
  const first = modelResult();
  first.result.decision.reasons = ['第一份自动建议'];
  p.resolve(first);
  await flush();
  // Player discards immediately while storage.set has not resolved yet.
  p.state.lastStep = 11;
  p.state.turn = 2;
  p.state.selfHand = ['2m','3m','4m','5m','6m','7m','8m','9m','1s','2s','3s','4z','4z'];
  p.render();
  assert.match(p.html(), /第一份自动建议/);
  assert.doesNotMatch(p.html(), /等待轮到你出牌/);

  // Now storage save finishes; analysis stays visible in the discussion card without disappearing.
  holdSave = false;
  releaseSave?.();
  await flush();
  await flush();

  assert.match(p.html(), /第一份自动建议/);
  assert.doesNotMatch(p.html(), /等待轮到你出牌/);
  assert.doesNotMatch(p.html(), /id="decision-prev"/);

  // Second automatic analysis completes on next turn -> "上一次" button appears while "回到当前" stays hidden.
  p.state.turn = p.state.selfSeat;
  p.state.lastStep = 15;
  p.state.selfHand = ['1m','2m','3m','4m','5m','6m','7m','8m','9m','1s','2s','3s','4z','4z'];
  p.state.turnProgress.bySeat = [3, 3, 3, 3];
  p.render();
  p.fireTimer();
  await flush();
  const second = modelResult();
  second.result.decision.reasons = ['第二份自动建议'];
  p.resolve(second);
  await flush();
  await flush();

  // Player discards again -> previous turn's analysis remains visible labeled "上次分析" (no contradictory "最新分析 + 非当前").
  p.state.lastStep = 16;
  p.state.turn = 2;
  p.state.selfHand = ['2m','3m','4m','5m','6m','7m','8m','9m','1s','2s','3s','4z','4z'];
  p.render();
  assert.match(p.html(), /上次分析/);
  assert.doesNotMatch(p.html(), /最新分析|非当前|discussion-status-dot/);
  assert.match(p.html(), /第二份自动建议/);
  assert.doesNotMatch(p.html(), /等待轮到你出牌/);
  assert.match(p.html(), /id="decision-prev"[^>]*>前一条<\/button>/);
  assert.match(p.html(), /id="decision-current"[^>]*hidden>回到最新<\/button>/);

  // Click "前一条" -> switches to first analysis and reveals "回到最新" (and hides "前一条" at oldest).
  p.element('decision-prev').onclick();
  assert.match(p.html(), /历史决策/);
  assert.match(p.html(), /第一份自动建议/);
  assert.doesNotMatch(p.html(), /id="decision-prev"/);
  assert.match(p.html(), /id="decision-current"[^>]* >回到最新<\/button>/);

  // Click "回到最新" -> returns to last completed analysis and hides "回到最新".
  p.element('decision-current').onclick();
  assert.match(p.html(), /上次分析/);
  assert.match(p.html(), /第二份自动建议/);
  assert.match(p.html(), /id="decision-prev"[^>]*>前一条<\/button>/);
  assert.match(p.html(), /id="decision-current"[^>]*hidden>回到最新<\/button>/);

  // When a new analysis starts, the prominent busy banner appears ABOVE the discussion card.
  p.state.turn = p.state.selfSeat;
  p.state.lastStep = 20;
  p.state.selfHand = ['1m','2m','3m','4m','5m','6m','7m','8m','9m','1s','2s','3s','4z','4z'];
  p.render();
  p.fireTimer();
  await flush();
  const busyHtml = p.html();
  assert.ok(busyHtml.indexOf('class="analysis-busy-banner') >= 0);
  assert.ok(busyHtml.indexOf('class="analysis-busy-banner') < busyHtml.indexOf('<article class="decision-discussion'));
  p.destroy();

  // Remounting during the same live match restores the latest analysis of that match instead of showing waiting state.
  const sameMatch = automaticPanel({ discussions: true, discussionStorage: storage });
  sameMatch.position.contextIdentity = { matchId: 'live-m1', roundStartId: 'r2' };
  sameMatch.state.turn = 2;
  sameMatch.render();
  await flush();
  await flush();
  assert.match(sameMatch.html(), /第二份自动建议/);
  assert.doesNotMatch(sameMatch.html(), /等待轮到你出牌/);
  sameMatch.destroy();

  // A different match never resurrects the old match's analysis.
  const newMatch = automaticPanel({ discussions: true, discussionStorage: storage });
  newMatch.position.contextIdentity = { matchId: 'live-m2', roundStartId: 'r1' };
  newMatch.state.turn = 2;
  newMatch.render();
  await flush();
  await flush();
  assert.doesNotMatch(newMatch.html(), /第二份自动建议/);
  assert.match(newMatch.html(), /等待轮到你出牌/);
  newMatch.destroy();
});

test('first-turn automatic analysis continues after player discards early and renders result without waiting empty state', async () => {
  const p = automaticPanel({
    discussions: true,
    turnProgress: { status: 'known', source: 'events', bySeat: [1, 1, 1, 1], reason: null }
  });
  p.position.contextIdentity = { matchId: 'live-early-discard', roundStartId: 'r1' };
  await flush();

  p.state.turn = p.state.selfSeat;
  p.state.lastStep = 1;
  p.render();
  p.fireTimer();
  await flush();
  assert.match(p.html(), /正在分析，可继续对局/);

  // Player discards BEFORE the very first analysis finishes.
  p.state.turn = (p.state.selfSeat + 1) % 4;
  p.state.lastStep = 2;
  p.state.selfHand = p.state.selfHand.slice(0, 13);
  p.render();
  assert.match(p.html(), /正在分析，可继续对局/);
  assert.doesNotMatch(p.html(), /等待轮到你出牌/);
  assert.equal(p.messages.some(m => m.type === 'model:cancel'), false);

  // Result arrives while opponents are acting -> displayed cleanly as "上次分析" with no stale live hints.
  const late = modelResult();
  late.result.decision.reasons = ['出牌后返回的建议'];
  p.resolve(late);
  await flush();
  await flush();
  assert.match(p.html(), /上次分析/);
  assert.match(p.html(), /出牌后返回的建议/);
  assert.doesNotMatch(p.html(), /等待轮到你出牌|正在分析，可继续对局/);
  assert.equal(p.hints.at(-1), null);
  p.destroy();
});

test('control bar model switcher lists discovered models, fetches models via refresh button, and switches active LLM without losing discussions', async () => {
  let activeModel = 'deepseek-chat';
  let discovered = [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }];
  const p = panel({
    discussions: true,
    status: () => ({
      enabled: true,
      provider: 'chat',
      workflow: 'llm',
      model: activeModel,
      chatModel: activeModel,
      availableModels: discovered,
      preferences: { useModel: true, automatic: true },
      modes: { chat: { ready: true }, mjai: { ready: false } }
    }),
    listModels: () => {
      discovered = [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'deepseek-v4-pro' }];
      return { ok: true, models: discovered };
    },
    switchModel: m => {
      activeModel = m.model;
      return { ok: true, enabled: true, model: activeModel, chatModel: activeModel, provider: 'chat', workflow: 'llm', availableModels: discovered };
    }
  });
  await flush();

  // Control bar exposes the model switcher and refresh button right below the switches row.
  assert.match(p.html(), /class="analysis-model-bar"[\s\S]*id="model-quick-select"[\s\S]*id="model-list-refresh"/);
  assert.match(p.html(), /<option value="deepseek-chat" selected>deepseek-chat<\/option><option value="deepseek-reasoner" >deepseek-reasoner<\/option>/);

  // Trigger manual analysis so a decision card renders cleanly without duplicating the model name already shown in the control bar.
  const run = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve({ ...modelResult(), model: 'deepseek-chat' });
  await run;
  await flush();
  assert.doesNotMatch(p.html(), /class="analysis-decision-model"/);

  // Clicking the refresh button calls model:list-models and populates the newly fetched model.
  await p.element('model-list-refresh').onclick({ isTrusted: true });
  await flush();
  assert.equal(p.messages.some(m => m.type === 'model:list-models'), true);
  assert.match(p.html(), /<option value="deepseek-v4-pro" >deepseek-v4-pro<\/option>/);

  // Selecting another discovered model calls model:switch-model, updates selection, and retains the card.
  const switchTarget = { value: 'deepseek-v4-pro' };
  await p.element('model-quick-select').onchange({ isTrusted: true, target: switchTarget });
  await flush();
  assert.equal(p.messages.some(m => m.type === 'model:switch-model' && m.model === 'deepseek-v4-pro'), true);
  assert.match(p.html(), /<option value="deepseek-v4-pro" selected>deepseek-v4-pro<\/option>/);
  assert.match(p.html(), /测试结论/);
  p.destroy();
});

test('detail evidence aggregates key candidates up to top 3, filters unknown noise, strips match UUID, and hides redundant reasons disclosure', async () => {
  const p = panel({
    discussions: true,
    turnProgress: { status: 'known', source: 'events', bySeat: [7, 7, 7, 7], reason: null },
    analysisContext: () => ({ identity: { matchId: 'live-b7a60696-0769-4979-9978-1718f70bf1fd', roundStartId: 'r2' } })
  });
  await flush();
  const run = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolve({
    ok: true,
    model: 'deepseek-flash',
    result: {
      task: 'combined',
      danger: [
        { tile: '4z', opponents: [{ seat: 0, level: 'unknown', reasons: ['下家牌河未出现此牌；无现物、筋或壁依据可比较。'] }, { seat: 2, level: 'unknown', reasons: ['对家牌河未出现此牌；无现物、筋或壁依据可比较。'] }] },
        { tile: '7z', opponents: [{ seat: 0, level: 'unknown', reasons: ['下家牌河未出现此牌；无现物、筋或壁依据可比较。'] }] },
        { tile: '9m', opponents: [{ seat: 0, level: 'safe', reasons: ['下家牌河已有9m，当前对下家是现物。'] }, { seat: 2, level: 'unknown', reasons: ['对家牌河未出现此牌；无充分风险比较依据。'] }] },
        { tile: '5m', opponents: [{ seat: 2, level: 'safe', reasons: ['对家牌河已有5m。'] }, { seat: 3, level: 'unknown', reasons: ['上家仅有一条筋侧参考，不能据此确认安全。'] }] },
        { tile: '6p', opponents: [{ seat: 0, level: 'unknown', reasons: ['下家牌河未出现此牌；无充分风险比较依据。'] }] }
      ],
      efficiency: [
        { tile: '4z', reasons: ['弃牌后仍为4向听，有效牌未见总数上界68。'] }
      ],
      decision: { action: 'attack', tile: '4z', reasons: ['优先推进手牌。'] },
      limitations: [
        '有效牌数均为未见枚数上界，并非牌山剩余枚数；同一摸牌路径的后续可达性没有完整搜索。',
        '风险依据只覆盖现物、部分筋和壁；未出现这些依据不等于安全或确定高危，三家均尚未立直。',
        '效率计算不核验役种、振听与计分；形状完成不等于已确认可以和牌或获得确定打点。',
        '当前未授权对手暗牌，不能据此推断对手手牌或牌山。',
        '尚未采集到对家的完整牌河，风险判断有限。'
      ]
    }
  });
  await run;
  await flush();

  const html = p.html();
  // Redundant outer "详细分析" disclosure is hidden when saved card already provides "详细依据与局面".
  assert.doesNotMatch(html, /data-section="reasons"/);
  const detail = html.slice(html.indexOf('class="discussion-detail"'), html.indexOf('</article>'));
  const keyPart = detail.slice(0, detail.indexOf('class="analysis-evidence-more"'));
  // Internal match UUID and duplicate decision heading are removed from key view.
  assert.doesNotMatch(keyPart, /live-b7a60696|<h4>建议<\/h4>/);
  // Key section renders top 3 meaningful candidates (4z recommended, 9m safe, 5m safe+suji) and omits all-unknown 7z/6p.
  assert.equal((keyPart.match(/class="analysis-evidence-card/g) || []).length, 3);
  assert.match(keyPart, /4z\.svg[\s\S]*推荐[\s\S]*无现物\/高危依据[\s\S]*弃牌后仍为4向听/);
  assert.match(keyPart, /9m\.svg[\s\S]*备选[\s\S]*✓ 东家现物/);
  assert.match(keyPart, /5m\.svg[\s\S]*备选[\s\S]*✓ 西家现物[\s\S]*北家筋参考/);
  assert.doesNotMatch(keyPart, /7z\.svg|6p\.svg|无现物、筋或壁依据可比较|无充分风险比较依据/);
  // Generic math/rule boilerplate limitations are stripped while genuine data-gap warnings stay visible.
  assert.doesNotMatch(detail, /未见枚数上界，并非牌山剩余枚数|风险依据只覆盖现物|不核验役种、振听与计分|当前未授权对手暗牌/);
  assert.match(keyPart, /class="warn analysis-evidence-limit">尚未采集到对家的完整牌河，风险判断有限。<\/p>/);
  // Secondary disclosure preserves full raw breakdown and raw snapshot JSON.
  assert.match(detail, /查看全部 5 张候选与调试信息/);
  assert.match(detail, /class="discussion-raw-snapshot"/);

  // Main decision header renders up to 2 smaller alternative tile buttons on the same row after the recommended tile, without model name.
  const headHtml = html.slice(html.indexOf('<div class="analysis-decision-head">'), html.indexOf('<div class="discussion-disclosures">'));
  assert.doesNotMatch(headHtml, /class="analysis-decision-model"|deepseek-flash/);
  assert.match(headHtml, /id="discussion-alt-0-primary" class="decision-tile-btn is-primary" aria-pressed="true"[\s\S]*4z\.svg/);
  assert.match(headHtml, /class="decision-alt-group"[\s\S]*<span class="decision-alt-label">备选<\/span>[\s\S]*id="discussion-alt-0-0" class="decision-tile-btn is-alt" data-alt-tile="9m" aria-pressed="false"[\s\S]*id="discussion-alt-0-1" class="decision-tile-btn is-alt" data-alt-tile="5m" aria-pressed="false"/);
  assert.match(headHtml, /优先推进手牌。/);

  // Clicking an alternative tile swaps the explanation body to that alternative's risk badges and reasons.
  p.element('discussion-alt-0-0').onclick();
  await flush();
  const alt0Box = p.html().slice(p.html().indexOf('<div class="analysis-decision-head">'), p.html().indexOf('<div class="discussion-disclosures">'));
  assert.match(alt0Box, /id="discussion-alt-0-primary"[^>]*aria-pressed="false"/);
  assert.match(alt0Box, /id="discussion-alt-0-0"[^>]*aria-pressed="true"/);
  assert.match(alt0Box, /备选 · 打9万[\s\S]*✓ 东家现物[\s\S]*东家现物：下家牌河已有9m/);

  // Clicking the primary tile returns to the primary recommendation reasons.
  p.element('discussion-alt-0-primary').onclick();
  await flush();
  const backBox = p.html().slice(p.html().indexOf('<div class="analysis-decision-head">'), p.html().indexOf('<div class="discussion-disclosures">'));
  assert.match(backBox, /id="discussion-alt-0-primary"[^>]*aria-pressed="true"/);
  assert.match(backBox, /优先推进手牌。/);

  // Clicking an alternative while explanations are collapsed expands the card and displays that alternative's reasons.
  await p.element('discussion-collapse-0').onclick();
  await flush();
  assert.match(p.html(), /class="analysis-decision is-reasons-collapsed"/);
  await p.element('discussion-alt-0-1').onclick();
  await flush();
  const alt1Box = p.html().slice(p.html().indexOf('<div class="analysis-decision-head">'), p.html().indexOf('<div class="discussion-disclosures">'));
  assert.doesNotMatch(p.html(), /class="analysis-decision is-reasons-collapsed"/);
  assert.match(alt1Box, /id="discussion-alt-0-1"[^>]*aria-pressed="true"/);
  assert.match(alt1Box, /备选 · 打5万[\s\S]*✓ 西家现物[\s\S]*北家筋参考/);
  p.destroy();
});

test('default interval is unlimited (debounce-only) and pure local Mortal is exempt from LLM rate limits', async () => {
  // 1. Paid LLM defaults to interval=0 (unlimited -> 350ms debounce only, no 8s cooldown between consecutive turns).
  const llm = automaticPanel({ preferences: { automatic: true, useModel: true } });
  await flush();
  assert.match(llm.html(), /id="model-interval" type="number" min="0" max="60" placeholder="不限" value=""/);
  llm.state.turn = llm.state.selfSeat;
  llm.state.lastStep = 1;
  llm.render();
  assert.equal([...llm.timers.values()][0].delay, 350);
  const firstRun = llm.fireTimer();
  await flush();
  llm.resolve(modelResult());
  await firstRun;
  await flush();

  llm.state.lastStep = 2;
  llm.render();
  assert.equal([...llm.timers.values()][0].delay, 350);

  // User can explicitly set an interval or clear it back to 0 (unlimited).
  llm.element('model-interval').onchange({ isTrusted: true, target: { value: '5' } });
  await flush();
  assert.equal(llm.messages.some(m => m.type === 'model:preferences' && m.preferences.interval === 5), true);
  llm.element('model-interval').onchange({ isTrusted: true, target: { value: '' } });
  await flush();
  assert.equal(llm.messages.some(m => m.type === 'model:preferences' && m.preferences.interval === 0), true);
  llm.destroy();

  // 2. Pure local Mortal (mjai engine-only) ignores modelFromTurn, interval, and per-round limit, and marks rate card exempt.
  const mortal = panel({
    manualTimers: true,
    turnProgress: { status: 'known', source: 'events', bySeat: [1, 1, 1, 1], reason: null },
    engineRequest: () => ({ format: 'majsoul-mjai-v1', seat: 1, events: [] }),
    status: () => ({
      enabled: true,
      provider: 'mjai',
      workflow: 'engine',
      preferences: { automatic: true, useModel: true, modelFromTurn: 7, interval: 30, limit: 1 }
    })
  });
  await flush();
  assert.match(mortal.html(), /class="analysis-rate-card is-inactive"[\s\S]*本地模型不限流/);
  mortal.state.turn = mortal.state.selfSeat;
  mortal.state.lastStep = 1;
  mortal.render();
  assert.equal([...mortal.timers.values()][0].delay, 100);
  const m1 = mortal.fireTimer();
  await flush();
  assert.equal(mortal.messages.filter(m => m.type === 'model:analyze' && m.provider === 'mjai').length, 1);
  mortal.resolve(modelResult());
  await m1;
  await flush();

  // Even after 1 call with limit=1 and interval=30, pure local Mortal still runs immediately (100ms debounce) on turn 2.
  mortal.state.lastStep = 2;
  mortal.render();
  assert.equal(mortal.timers.size, 1);
  assert.equal([...mortal.timers.values()][0].delay, 100);
  const m2 = mortal.fireTimer();
  await flush();
  assert.equal(mortal.messages.filter(m => m.type === 'model:analyze' && m.provider === 'mjai').length, 2);
  mortal.resolve(modelResult());
  await m2;
  await flush();
  assert.match(mortal.html(), /已用 0 次/);
  mortal.destroy();
});

test('inline match history renders inside agent panel with standings, folded round details, and match switching without opening collector', async () => {
  let selectedId = 'm1';
  const matchHistory = {
    matches: [
      {
        id: 'm1',
        source: 'live',
        startedAt: Date.UTC(2026, 11, 18, 5, 5),
        updatedAt: Date.UTC(2026, 11, 18, 5, 25),
        closed: true,
        droppedRounds: 0,
        rounds: [
          {
            key: '0:0:0',
            round: { wind: 0, index: 0 },
            honba: 0,
            selfSeat: 1,
            scores: [23000, 29000, 24000, 24000],
            seatWinds: ['东', '南', '西', '北'],
            doras: ['2m'],
            selfHand: ['1m', '2m', '3m', '4p', '5p', '6p'],
            result: {
              kind: 'Hule',
              scoresKnown: true,
              scores: [23000, 29000, 24000, 24000],
              deltas: [-2000, 4000, -1000, -1000],
              winners: [{ seat: 1, tile: '5p', tsumo: true, han: 3, fu: 40 }]
            }
          },
          {
            key: '0:1:1',
            round: { wind: 0, index: 1 },
            honba: 1,
            selfSeat: 1,
            scores: [23000, 29000, 24000, 24000],
            seatWinds: ['北', '东', '南', '西'],
            doras: [],
            selfHand: [],
            result: { kind: 'NoTile', nagashi: false, scoresKnown: false, scores: [], deltas: [], winners: [] }
          }
        ]
      },
      {
        id: 'm2',
        source: 'replay',
        startedAt: Date.UTC(2026, 11, 17, 12, 0),
        updatedAt: Date.UTC(2026, 11, 17, 12, 30),
        closed: false,
        droppedRounds: 0,
        rounds: [
          {
            key: '1:0:0',
            round: { wind: 1, index: 0 },
            honba: 0,
            selfSeat: 0,
            scores: [20000, 30000, 25000, 25000],
            seatWinds: ['东', '南', '西', '北'],
            doras: [],
            selfHand: [],
            result: { kind: 'LiuJu', scoresKnown: false, scores: [], deltas: [], winners: [] }
          }
        ]
      }
    ],
    get selectedId() { return selectedId; },
    warning: '',
    onSelectMatch: id => { selectedId = id; p.render(); }
  };

  const p = panel({ matchHistory });
  await flush();
  assert.doesNotMatch(p.html(), /class="match-history-panel"/);

  // Clicking "对局历史" opens inline match history without calling external collector onHistory.
  p.element('analysis-history').onclick();
  assert.deepEqual(p.calls(), [0, 0, 0]);
  const html = p.html();
  assert.match(html, /class="match-history-panel"/);
  assert.match(html, /class="match-history-pill">已完局<\/span>/);
  assert.match(html, /class="match-standing-chip is-self"[\s\S]*1位[\s\S]*自家[\s\S]*29000/);
  // Redundant boilerplate is removed; rounds default to collapsed and omit "0本场".
  assert.doesNotMatch(html, /本地保存最近20场|已收到整场结束标记|净变化包含本局立直扣点|0本场/);
  assert.match(html, /<details class="match-round-item" data-section="mh-m1-0:0:0" ><summary><span class="match-round-name">东1局<\/span><span class="match-round-outcome">自家自摸 · 3番40符<\/span><span class="match-round-delta is-pos">\+4000<\/span><\/summary>/);
  assert.match(html, /<details class="match-round-item" data-section="mh-m1-0:1:1" ><summary><span class="match-round-name">东2局 1本场<\/span><span class="match-round-outcome">荒牌流局<\/span><\/summary>/);
  assert.match(html, /class="match-round-extra"><summary>终局手牌与宝牌<\/summary>/);

  // Selecting another match updates the inline list.
  p.element('match-history-select').onchange({ target: { value: 'm2' } });
  assert.match(p.html(), /南1局[\s\S]*途中流局/);
  p.destroy();
});
