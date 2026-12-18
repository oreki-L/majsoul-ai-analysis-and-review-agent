const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const Endpoint = require('../extension/adapters/model-endpoint.js');
const S = require('../extension/state.js');
const C = require('../extension/contracts/snapshot.js');
const Snap = require('../extension/collector/snapshot-adapter.js');
const M = require('../extension/mahjong-analysis.js');
const A = require('../extension/analysis.js');

const panelScript = readFileSync(join(__dirname, '..', 'extension', 'analysis-panel.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

test('balanceSpec matches DeepSeek and whitelisted providers while rejecting unsupported hosts', () => {
  assert.deepEqual(Endpoint.balanceSpec({ endpoint: 'https://api.deepseek.com/v1' }), {
    provider: 'deepseek',
    label: 'DeepSeek',
    url: 'https://api.deepseek.com/user/balance',
  });
  assert.deepEqual(Endpoint.balanceSpec('https://api.deepseek.com/chat/completions'), {
    provider: 'deepseek',
    label: 'DeepSeek',
    url: 'https://api.deepseek.com/user/balance',
  });
  assert.deepEqual(Endpoint.balanceSpec({ endpoint: 'https://api.moonshot.cn/v1' }), {
    provider: 'moonshot',
    label: 'Kimi (Moonshot)',
    url: 'https://api.moonshot.cn/v1/users/me/balance',
  });
  assert.deepEqual(Endpoint.balanceSpec({ endpoint: 'https://api.moonshot.ai/v1' }), {
    provider: 'moonshot',
    label: 'Kimi (Moonshot)',
    url: 'https://api.moonshot.ai/v1/users/me/balance',
  });
  assert.deepEqual(Endpoint.balanceSpec({ endpoint: 'https://api.siliconflow.cn/v1' }), {
    provider: 'siliconflow',
    label: '硅基流动',
    url: 'https://api.siliconflow.cn/v1/user/info',
  });
  assert.deepEqual(Endpoint.balanceSpec({ endpoint: 'https://openrouter.ai/api/v1' }), {
    provider: 'openrouter',
    label: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/key',
  });
  assert.equal(Endpoint.balanceSpec({ endpoint: 'https://api.openai.com/v1' }), null);
  assert.equal(Endpoint.balanceSpec({ endpoint: 'https://api.anthropic.com/v1' }), null);
  assert.equal(Endpoint.balanceSpec({ endpoint: 'https://generativelanguage.googleapis.com/v1beta' }), null);
  assert.equal(Endpoint.balanceSpec({ endpoint: 'http://127.0.0.1:8080/v1' }), null);

  assert.equal(Endpoint.lookupReferencePricing('deepseek-chat')?.pricing?.currency, 'CNY');
  assert.equal(Endpoint.lookupReferencePricing('deepseek/deepseek-reasoner')?.label, 'deepseek-reasoner');
  assert.equal(Endpoint.lookupReferencePricing('my-local-model', '', 'http://127.0.0.1:11434/v1')?.pricing?.input, 0);
  assert.equal(Endpoint.lookupReferencePricing('unknown-custom-model-xyz', '', 'https://example.com/v1'), null);
});

test('parseBalanceResponse parses DeepSeek single/multi-currency, unavailable, and other whitelisted providers', () => {
  const ds = Endpoint.parseBalanceResponse('deepseek', {
    is_available: true,
    balance_infos: [
      { currency: 'USD', total_balance: '1.50', granted_balance: '0.00', topped_up_balance: '1.50' },
      { currency: 'CNY', total_balance: '12.34', granted_balance: '2.00', topped_up_balance: '10.34' },
    ],
  });
  assert.equal(ds.provider, 'deepseek');
  assert.equal(ds.available, true);
  assert.equal(ds.currency, 'CNY');
  assert.equal(ds.totalBalance, 12.34);
  assert.equal(ds.grantedBalance, 2);
  assert.equal(ds.toppedUpBalance, 10.34);
  assert.equal(ds.balances.length, 2);

  const dsEmpty = Endpoint.parseBalanceResponse('deepseek', {
    is_available: false,
    balance_infos: [{ currency: 'CNY', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' }],
  });
  assert.equal(dsEmpty.available, false);
  assert.equal(dsEmpty.totalBalance, 0);

  const kimi = Endpoint.parseBalanceResponse('moonshot', {
    status: true,
    data: { available_balance: 25.5, cash_balance: 20.5, voucher_balance: 5 },
  });
  assert.equal(kimi.provider, 'moonshot');
  assert.equal(kimi.totalBalance, 25.5);
  assert.equal(kimi.toppedUpBalance, 20.5);
  assert.equal(kimi.grantedBalance, 5);

  const sf = Endpoint.parseBalanceResponse('siliconflow', {
    status: true,
    data: { balance: '1.25', chargeBalance: '8.75', totalBalance: '10.00', status: 'normal' },
  });
  assert.equal(sf.provider, 'siliconflow');
  assert.equal(sf.totalBalance, 10);
  assert.equal(sf.available, true);

  const orLimited = Endpoint.parseBalanceResponse('openrouter', {
    data: { limit: 10, limit_remaining: 6.5, usage: 3.5, usage_daily: 0.4, usage_monthly: 3.5 },
  });
  assert.equal(orLimited.provider, 'openrouter');
  assert.equal(orLimited.currency, 'USD');
  assert.equal(orLimited.totalBalance, 6.5);
  assert.equal(orLimited.limit, 10);
  assert.equal(orLimited.used, 3.5);

  assert.throws(() => Endpoint.parseBalanceResponse('deepseek', {}), /balance_infos/);
});

function mountPanel(options = {}) {
  const messages = [];
  const elements = new Map();
  let html = '';
  const container = {
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; elements.clear(); },
    querySelector(sel) {
      if (sel === '[data-analysis-content]') return container;
      if (sel === '.analysis') return { scrollTop: 0 };
      if (!sel.startsWith('#')) return null;
      const id = sel.slice(1);
      if (!elements.has(id)) elements.set(id, { id, value: '', disabled: false, checked: false, hidden: false });
      return elements.get(id);
    },
    querySelectorAll() { return []; },
  };
  let resolveAnalyze = null;
  const chrome = {
    runtime: {
      id: 'test-ext',
      getURL: p => 'chrome-extension://test-ext/' + p,
      onMessage: { addListener() {}, removeListener() {} },
      sendMessage(message) {
        messages.push(message);
        if (message.type === 'model:status') {
          return Promise.resolve({
            enabled: true,
            provider: 'chat',
            model: options.model || 'deepseek-chat',
            preferences: { danger: true, efficiency: true, strategy: true, automatic: false, useModel: true, modelFromTurn: 1, interval: 8, limit: 20 },
            modes: { chat: { ready: true } },
            balanceProvider: options.balanceProvider === undefined ? { provider: 'deepseek', label: 'DeepSeek' } : options.balanceProvider,
            ...(options.budgetStatus ? { budgetStatus: options.budgetStatus } : {}),
          });
        }
        if (message.type === 'model:balance') {
          const res = typeof options.balance === 'function' ? options.balance(message) : (options.balance || {
            ok: true,
            supported: true,
            provider: 'deepseek',
            label: 'DeepSeek',
            available: true,
            currency: 'CNY',
            totalBalance: 12.34,
            toppedUpBalance: 10.34,
            grantedBalance: 2,
            balances: [{ currency: 'CNY', totalBalance: 12.34, toppedUpBalance: 10.34, grantedBalance: 2 }],
            fetchedAt: Date.now(),
          });
          return Promise.resolve(res);
        }
        if (message.type === 'model:update-budget') {
          if (typeof options.updateBudget === 'function') return Promise.resolve(options.updateBudget(message));
          const b = message.budget || {};
          return Promise.resolve({
            ok: true,
            budgetStatus: {
              dailyCost: b.dailyCost ?? null,
              dailyTokens: b.dailyTokens ?? null,
              lowBalanceAlert: b.lowBalanceAlert ?? null,
              currency: 'CNY',
              pricingReady: true,
              todayCost: 2.5,
              todayTokens: 25000,
            },
          });
        }
        if (message.type === 'discussion:list') return Promise.resolve({ ok: true, records: [] });
        if (message.type === 'discussion:save') return Promise.resolve({ ok: true, record: { id: 'd1', chat: [], ...message.record } });
        if (message.type === 'model:analyze') return new Promise(resolve => { resolveAnalyze = resolve; });
        return Promise.resolve({ ok: true });
      },
    },
  };
  const context = {
    chrome,
    MJState: S,
    MJSnapshotContract: C,
    MJMahjongAnalysis: M,
    MJAnalysis: A,
    console,
    setTimeout,
    clearTimeout,
    URL,
    window: { addEventListener() {}, removeEventListener() {} },
    document: {},
    location: { href: 'https://game.maj-soul.com/' },
  };
  context.globalThis = context;
  vm.runInNewContext(panelScript, context);
  let state = S.initial();
  state = S.apply(state, { kind: 'NewRound', source: 'live', step: 0, wind: 0, round: 0, honba: 0, scores: [25000, 25000, 25000, 25000], doras: ['1m'], hand: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '2z', '2z', '5z'], seat: 0 });
  state.selfSeat = 0;
  const position = { mode: 'live', cursor: 0, health: { state: 'ready', revision: 0 }, contextIdentity: { matchId: 'm1', roundStartId: 'r1' } };
  const render = () => context.MJAnalysisPanel.mount(container, {
    snapshot: sel => Snap.snapshot(state, sel),
    seatLabels: ['东家 · 座位 0', '南家 · 座位 1', '西家 · 座位 2', '北家 · 座位 3'],
    phase: state.phase,
    round: state.round,
    honba: state.honba,
    selfSeat: state.selfSeat,
    selfHand: state.selfHand,
    drawnTile: state.drawnTiles[state.selfSeat],
    riichiLabels: [],
    recordCount: 0,
  }, position, render);
  render();
  return {
    messages,
    render,
    state,
    html: () => html,
    element: id => container.querySelector('#' + id),
    resolveAnalyze: value => resolveAnalyze?.(value),
    destroy: () => context.MJAnalysisPanel.destroy(),
  };
}

test('usage ring popover accumulates session/round tokens and fetches DeepSeek balance on hover and refresh', async () => {
  const p = mountPanel();
  await flush();
  assert.match(p.html(), /id="model-usage-trigger"/);
  assert.match(p.html(), /id="model-usage-popover"/);
  assert.match(p.html(), /deepseek-chat/);
  assert.equal(p.messages.filter(m => m.type === 'model:balance').length, 0);

  // Trigger manual model analysis and resolve with usage + cost.
  const runPromise = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolveAnalyze({
    ok: true,
    model: 'deepseek-chat',
    calls: 1,
    elapsedMs: 420,
    usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 1200, cacheWriteTokens: 0, reasoningTokens: 0 },
    cost: { currency: 'CNY', totalCost: 0.0042 },
    result: { danger: [], efficiency: [], decision: { action: 'attack', tile: '5z', reasons: ['切孤张字牌'] }, limitations: [] },
    localAnalysis: A.prepare(Snap.snapshot(p.state, { game: true, rivers: 'all', hand: true }), 'combined').data.localAnalysis,
  });
  await runPromise;
  await flush();

  assert.match(p.html(), /本会话已用 2\.5k tokens/);
  assert.match(p.html(), /本会话：输入 2k · 输出 500 · 缓存 60%/);
  assert.match(p.html(), /本会话估算费用：CNY 0\.004200/);

  // Hovering usage ring fetches DeepSeek balance once.
  p.element('model-usage-wrap').onmouseenter();
  await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:balance').length, 1);
  assert.equal(p.messages.find(m => m.type === 'model:balance').force, false);
  assert.match(p.html(), /DeepSeek 剩余余额/);
  assert.match(p.html(), /CNY 12\.34/);
  assert.match(p.html(), /充值 10\.34 · 赠金 2\.00/);

  // Clicking refresh forces a fresh DeepSeek balance query.
  p.element('model-balance-refresh').onclick({ stopPropagation() {} });
  await flush();
  const balanceCalls = p.messages.filter(m => m.type === 'model:balance');
  assert.equal(balanceCalls.length, 2);
  assert.equal(balanceCalls[1].force, true);
  p.destroy();
});

test('usage ring popover shows unsupported guidance for non-whitelisted providers without calling model:balance', async () => {
  const p = mountPanel({ model: 'gpt-5', balanceProvider: null });
  await flush();
  p.element('model-usage-wrap').onmouseenter();
  await flush();
  assert.equal(p.messages.filter(m => m.type === 'model:balance').length, 0);
  assert.match(p.html(), /当前供应商不支持通过普通 API Key 查余额/);
  p.destroy();
});

test('usage ring links daily budget limits and triggers low-balance alert badge automatically when threshold is set', async () => {
  const p = mountPanel({
    budgetStatus: {
      dailyCost: 10,
      dailyTokens: 100000,
      lowBalanceAlert: 5,
      currency: 'CNY',
      todayCost: 4.5,
      todayTokens: 20000,
    },
    balance: {
      ok: true,
      supported: true,
      provider: 'deepseek',
      label: 'DeepSeek',
      available: true,
      currency: 'CNY',
      totalBalance: 3.2,
      toppedUpBalance: 3.2,
      grantedBalance: 0,
      balances: [{ currency: 'CNY', totalBalance: 3.2, toppedUpBalance: 3.2, grantedBalance: 0 }],
      fetchedAt: Date.now(),
    },
  });
  await flush();
  await flush();

  // Auto-fetched DeepSeek balance once because lowBalanceAlert is configured.
  assert.equal(p.messages.filter(m => m.type === 'model:balance').length, 1);
  assert.match(p.html(), /今日预算：45% 已用（剩余 55%）/);
  assert.match(p.html(), /今日费用：CNY 4\.5000 \/ 10/);
  assert.match(p.html(), /今日 Token：2万 \/ 10万/);
  assert.match(p.html(), /class="analysis-usage-trigger is-warn"/);
  assert.match(p.html(), /class="analysis-usage-badge"/);
  assert.match(p.html(), /余额预警：剩余余额已低于阈值 CNY 5\.00/);
  assert.match(p.html(), /id="model-balance-alert"[^>]*><span>DeepSeek余额偏低（CNY 3\.20）<\/span>/);

  // Manual dismiss hides the persistent top banner cleanly.
  p.element('balance-alert-dismiss').onclick({ stopPropagation() {} });
  assert.doesNotMatch(p.html(), /id="model-balance-alert"/);

  // Completing an analysis increments todayCost immediately and marks budget exceeded at >= 100%.
  const runPromise = p.element('model-run').onclick({ isTrusted: true });
  await flush();
  p.resolveAnalyze({
    ok: true,
    model: 'deepseek-chat',
    calls: 1,
    elapsedMs: 300,
    usage: { inputTokens: 85000, outputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
    cost: { currency: 'CNY', totalCost: 6.0 },
    result: { danger: [], efficiency: [], decision: { action: 'attack', tile: '5z', reasons: ['切孤张'] }, limitations: [] },
    localAnalysis: A.prepare(Snap.snapshot(p.state, { game: true, rivers: 'all', hand: true }), 'combined').data.localAnalysis,
  });
  await runPromise;
  await flush();

  assert.match(p.html(), /今日预算已达上限（自动分析已暂停）/);
  p.destroy();
});

test('standalone rate-and-budget card displays outside folded controls and syncs budget/alert via model:update-budget', async () => {
  const p = mountPanel({
    balance: {
      ok: true,
      supported: true,
      provider: 'deepseek',
      label: 'DeepSeek',
      available: true,
      currency: 'CNY',
      totalBalance: 4.2,
      toppedUpBalance: 4.2,
      grantedBalance: 0,
      balances: [{ currency: 'CNY', totalBalance: 4.2, toppedUpBalance: 4.2, grantedBalance: 0 }],
      fetchedAt: Date.now(),
    },
  });
  await flush();

  // Standalone card renders directly before folded controls, without needing to click the usage ring.
  const html = p.html();
  const cardIdx = html.indexOf('id="analysis-rate-budget-card"');
  const controlsIdx = html.indexOf('data-section="controls"');
  assert.ok(cardIdx > 0 && controlsIdx > cardIdx);
  assert.match(html, /id="model-from-turn"/);
  assert.match(html, /id="model-interval"/);
  assert.match(html, /id="model-limit"/);
  assert.match(html, /id="usage-budget-cost"/);
  assert.match(html, /id="usage-budget-tokens"/);
  assert.match(html, /id="usage-budget-alert"/);
  assert.doesNotMatch(html, /id="usage-budget-toggle"/);

  // Invalid negative input is rejected locally without sending message.
  p.element('usage-budget-alert').oninput({ target: { value: '-3' } });
  await p.element('usage-budget-save').onclick({ stopPropagation() {} });
  assert.equal(p.messages.filter(m => m.type === 'model:update-budget').length, 0);
  assert.match(p.html(), /余额预警阈值须为非负数字/);

  // Entering 0 clears that limit cleanly (treated as unlimited / null).
  p.element('usage-budget-cost').oninput({ target: { value: '5' } });
  p.element('usage-budget-tokens').oninput({ target: { value: '0' } });
  p.element('usage-budget-alert').oninput({ target: { value: '5' } });
  await p.element('usage-budget-save').onclick({ stopPropagation() {} });
  await flush();

  const savedCalls = p.messages.filter(m => m.type === 'model:update-budget');
  assert.equal(savedCalls.length, 1);
  assert.deepEqual({ ...savedCalls[0].budget }, { dailyCost: 5, dailyTokens: null, lowBalanceAlert: 5 });
  assert.match(p.html(), /已保存并同步到扩展设置/);
  assert.match(p.html(), /今日预算：50% 已用（剩余 50%）/);
  assert.match(p.html(), /余额预警：剩余余额已低于阈值 CNY 5\.00/);
  assert.match(p.html(), /class="analysis-usage-badge"/);
  p.destroy();
});
