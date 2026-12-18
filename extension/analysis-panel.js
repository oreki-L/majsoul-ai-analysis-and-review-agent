(function () {
  'use strict';
  const ext = globalThis.MJBrowserApi?.get?.() || (globalThis.browser?.runtime ? globalThis.browser : globalThis.chrome);
  const available = !!ext?.runtime?.id;
  const selection = { game: true, rivers: 'all', hand: true };
  const defaults = () => ({ danger: true, efficiency: true, strategy: true, automatic: true, useModel: false, modelFromTurn: 1, interval: 0, limit: 20 });
  let previousDiscards = 0;
  let discussionRecords = [], currentDiscussionId = null, discussionLoaded = false, discussionBusy = null, discussionError = '';
  let latestCommittedId = 0;
  let historyOpen = false, matchHistoryOpen = false, historyFilter = '', historyAsked = false, selectedDecisionId = null;
  const ONBOARDING_KEY = 'mj-agent-onboarding-seen-v1';
  let reviewOpen = false, reviewKey = '', reviewError = '', settingsError = '', connectionError = '';
  let onboardingSeen = false, modelPromptNeeded = false, modelPromptMessage = '', modelPromptTab = null;
  let modeStatus = null, modeNotice = '', modeSwitchBusy = false, lastSelfModeSwitchAt = 0;
  let activeModelName = '', chatModelName = '', availableModels = [], modelListBusy = false, balanceProvider = null, budgetStatus = null;
  const BALANCE_CLIENT_TTL_MS = 60000;
  const emptyUsageBucket = () => ({
    requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    reasoningTokens: 0, unknownUsageRequests: 0, costByCurrency: {}, approxCostByCurrency: {}, lastModel: ''
  });
  let sessionUsage = emptyUsageBucket(), roundUsage = emptyUsageBucket();
  let balanceState = { status: 'idle', data: null, error: '', loading: false, fetchedAt: 0 };
  let balanceRequestSeq = 0;
  let usageBudgetSaving = false, usageBudgetError = '', usageBudgetSavedNote = '';
  let usageBudgetDraft = { dailyCost: '', dailyTokensW: '', lowBalanceAlert: '' };
  let usageBudgetDirty = false;
  let balanceAlertDismissedKey = '';
  function getLowBalanceAlert() {
    const bal = balanceState.data;
    if (balanceState.status !== 'ready' || !bal) return null;
    const threshold = Number.isFinite(budgetStatus?.lowBalanceAlert) && budgetStatus.lowBalanceAlert > 0 ? budgetStatus.lowBalanceAlert : null;
    const isLow = bal.available === false || (threshold !== null && Number.isFinite(bal.totalBalance) && bal.totalBalance <= threshold);
    if (!isLow) return null;
    const currency = bal.currency || (bal.provider === 'openrouter' ? 'USD' : 'CNY');
    const key = `${bal.provider || ''}|${bal.available === false ? '0' : '1'}|${bal.totalBalance ?? ''}|${threshold ?? ''}`;
    const text = bal.available === false
      ? `${bal.label || '模型'}余额不可用，请充值`
      : `${bal.label || '模型'}余额偏低（${formatMoney(currency, bal.totalBalance)}）`;
    return { key, text, currency, threshold, bal };
  }
  function syncUsageBudgetDraft() {
    usageBudgetDraft = {
      dailyCost: Number.isFinite(budgetStatus?.dailyCost) && budgetStatus.dailyCost > 0 ? String(budgetStatus.dailyCost) : '',
      dailyTokensW: Number.isFinite(budgetStatus?.dailyTokens) && budgetStatus.dailyTokens > 0 ? String(Math.round((budgetStatus.dailyTokens / 10000) * 1000) / 1000) : '',
      lowBalanceAlert: Number.isFinite(budgetStatus?.lowBalanceAlert) && budgetStatus.lowBalanceAlert > 0 ? String(budgetStatus.lowBalanceAlert) : '',
    };
    usageBudgetDirty = false;
  }
  async function saveInlineBudget() {
    if (!available || usageBudgetSaving) return;
    const rawCost = String(usageBudgetDraft.dailyCost ?? '').trim();
    const rawTokensW = String(usageBudgetDraft.dailyTokensW ?? '').trim();
    const rawAlert = String(usageBudgetDraft.lowBalanceAlert ?? '').trim();
    const parseOpt = (raw, label) => {
      if (raw === '') return null;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${label}须为非负数字，留空或填 0 表示不限。`);
      return n === 0 ? null : n;
    };
    let dailyCost, tokensW, lowBalanceAlert;
    try {
      dailyCost = parseOpt(rawCost, '每日费用上限');
      tokensW = parseOpt(rawTokensW, '每日 Token 上限');
      lowBalanceAlert = parseOpt(rawAlert, '余额预警阈值');
    } catch (err) {
      usageBudgetError = err.message;
      usageBudgetSavedNote = '';
      repaint?.();
      return;
    }
    const dailyTokens = tokensW !== null ? Math.round(tokensW * 10000) : null;
    usageBudgetSaving = true;
    usageBudgetError = '';
    usageBudgetSavedNote = '';
    repaint?.();
    const generation = lifecycle;
    try {
      const response = await send({
        type: 'model:update-budget',
        budget: { dailyCost, dailyTokens, lowBalanceAlert }
      });
      if (generation !== lifecycle) return;
      if (!response?.ok) {
        usageBudgetError = response?.error || '保存预算设置失败。';
      } else {
        if (response.budgetStatus && typeof response.budgetStatus === 'object') {
          budgetStatus = { ...response.budgetStatus };
        }
        syncUsageBudgetDraft();
        balanceAlertDismissedKey = '';
        usageBudgetSavedNote = response.appliedReferencePricing
          ? `已保存（自动套用 ${response.appliedReferencePricing} 参考价）`
          : '已保存并同步到扩展设置';
        if (balanceProvider && Number.isFinite(budgetStatus?.lowBalanceAlert) && budgetStatus.lowBalanceAlert > 0 && balanceState.status === 'idle') {
          requestBalance(false);
        }
      }
    } catch (error) {
      if (generation !== lifecycle) return;
      usageBudgetError = isContextInvalidated(error) ? '扩展已重载，请刷新页面。' : '保存预算设置失败。';
    } finally {
      if (generation === lifecycle) {
        usageBudgetSaving = false;
        repaint?.();
      }
    }
  }
  function resetBalanceState() {
    balanceRequestSeq++;
    balanceAlertDismissedKey = '';
    balanceState = { status: 'idle', data: null, error: '', loading: false, fetchedAt: 0 };
  }
  function addUsageToBucket(bucket, response) {
    if (!bucket || !response) return;
    const u = response.usage;
    if (!u || typeof u !== 'object') return;
    const calls = Number.isFinite(response.calls) && response.calls > 0 ? Math.trunc(response.calls) : 1;
    bucket.requests += calls;
    if (typeof response.model === 'string' && response.model.trim()) bucket.lastModel = response.model.trim();
    const hasNumbers = Number.isFinite(u.inputTokens) || Number.isFinite(u.outputTokens);
    if (hasNumbers) {
      if (Number.isFinite(u.inputTokens)) bucket.inputTokens += u.inputTokens;
      if (Number.isFinite(u.outputTokens)) bucket.outputTokens += u.outputTokens;
      if (Number.isFinite(u.cacheReadTokens)) bucket.cacheReadTokens += u.cacheReadTokens;
      if (Number.isFinite(u.cacheWriteTokens)) bucket.cacheWriteTokens += u.cacheWriteTokens;
      if (Number.isFinite(u.reasoningTokens)) bucket.reasoningTokens += u.reasoningTokens;
    } else {
      bucket.unknownUsageRequests += calls;
    }
    const cost = response.cost;
    if (cost?.currency) {
      if (Number.isFinite(cost.totalCost)) {
        bucket.costByCurrency[cost.currency] = (bucket.costByCurrency[cost.currency] || 0) + cost.totalCost;
      } else if (Number.isFinite(cost.approxTotalCost)) {
        bucket.approxCostByCurrency[cost.currency] = (bucket.approxCostByCurrency[cost.currency] || 0) + cost.approxTotalCost;
      }
    }
  }
  function recordUsage(response) {
    if (!response || response.actualProvider === 'local' || !response.usage) return;
    addUsageToBucket(sessionUsage, response);
    addUsageToBucket(roundUsage, response);
    if (budgetStatus && typeof budgetStatus === 'object') {
      const u = response.usage;
      const addedTokens = (Number.isFinite(u.inputTokens) ? u.inputTokens : 0) + (Number.isFinite(u.outputTokens) ? u.outputTokens : 0);
      if (addedTokens > 0) budgetStatus.todayTokens = (budgetStatus.todayTokens || 0) + addedTokens;
      const c = response.cost;
      if (budgetStatus.currency && c?.currency === budgetStatus.currency) {
        const addedCost = Number.isFinite(c.totalCost) ? c.totalCost : (Number.isFinite(c.approxTotalCost) ? c.approxTotalCost : 0);
        if (addedCost > 0) budgetStatus.todayCost = (budgetStatus.todayCost || 0) + addedCost;
      }
    }
  }
  function formatCompactTokens(value) {
    if (!Number.isFinite(value) || value <= 0) return '0';
    if (value >= 1000000) return (value / 1000000).toFixed(value >= 10000000 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (value >= 1000) return (value / 1000).toFixed(value >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(value));
  }
  function formatCurrencyUnit(currency) {
    const raw = String(currency || '').trim();
    return raw.toUpperCase() === 'CNY' ? '元' : raw;
  }
  function formatMoney(currency, amount) {
    if (!Number.isFinite(amount)) return '未知';
    const fixed = Math.abs(amount) >= 1 ? amount.toFixed(2) : Math.abs(amount) >= 0.01 ? amount.toFixed(4) : amount.toFixed(6);
    const unit = formatCurrencyUnit(currency);
    return unit === '元' ? `${fixed} 元` : `${unit} ${fixed}`;
  }
  function formatBucketCost(bucket) {
    const exact = Object.entries(bucket.costByCurrency || {});
    if (exact.length) return exact.map(([c, v]) => formatMoney(c, v)).join(' + ');
    const approx = Object.entries(bucket.approxCostByCurrency || {});
    if (approx.length) return '≤ ' + approx.map(([c, v]) => formatMoney(c, v)).join(' + ');
    return '';
  }
  async function requestBalance(force = false) {
    if (!available || !balanceProvider) return;
    if (balanceState.loading) return;
    if (!force && balanceState.status === 'ready' && Date.now() - balanceState.fetchedAt < BALANCE_CLIENT_TTL_MS) return;
    const generation = lifecycle, seq = ++balanceRequestSeq;
    balanceState = { ...balanceState, loading: true, error: force ? '' : balanceState.error };
    repaint?.();
    try {
      const response = await send({ type: 'model:balance', force });
      if (generation !== lifecycle || seq !== balanceRequestSeq) return;
      if (response?.supported === false) {
        balanceState = { status: 'unsupported', data: null, error: '', loading: false, fetchedAt: Date.now() };
      } else if (response?.ok) {
        balanceState = { status: 'ready', data: response, error: '', loading: false, fetchedAt: response.fetchedAt || Date.now() };
      } else {
        balanceState = { status: 'error', data: balanceState.data, error: response?.error || '查询余额失败。', loading: false, fetchedAt: Date.now() };
      }
    } catch (error) {
      if (generation !== lifecycle || seq !== balanceRequestSeq) return;
      balanceState = { status: 'error', data: balanceState.data, error: isContextInvalidated(error) ? '扩展已重载，请刷新页面。' : '查询余额失败。', loading: false, fetchedAt: Date.now() };
    }
    repaint?.();
  }
  function readOnboardingSeen() {
    try { return globalThis.localStorage?.getItem(ONBOARDING_KEY) === '1'; } catch (_) { return false; }
  }
  function markOnboardingSeen() {
    onboardingSeen = true;
    try { globalThis.localStorage?.setItem(ONBOARDING_KEY, '1'); } catch (_) {}
  }
  onboardingSeen = readOnboardingSeen();
  let reviewLimits = {}, reviewPlan = null;
  let reviewWasEnded = false;
  const discussionDrafts = new Map();
  const cardFocusTiles = new Map();
  const clone = value => JSON.parse(JSON.stringify(value));
  function mergeDiscussion(record) {
    if (!record?.id) return;
    record.analysis = { ...record.analysis,
      seatLabels: record.analysis.seatLabels || Array.from({ length: record.snapshot.playerCount || 4 }, (_, seat) => '座位 ' + seat),
      time: record.analysis.time || new Date(record.at).toLocaleTimeString('zh-CN'),
      position: record.analysis.position || { round: record.snapshot.game?.round, source: record.snapshot.source, cursor: record.context?.position, selfSeat: record.snapshot.selfSeat, hand: record.snapshot.selfHand || [] } };
    const index = discussionRecords.findIndex(r => r.id === record.id);
    if (index < 0) discussionRecords.push(record); else if ((record.revision || 0) >= (discussionRecords[index].revision || 0)) discussionRecords[index] = record;
  }
  async function discussionCall(message) {
    if (!available) throw new Error('离线演示不保存讨论；请在扩展中使用。');
    const generation = lifecycle;
    const response = await send(message);
    if (!response?.ok) throw new Error(response?.error || '讨论历史保存失败。');
    if (response.record && generation === lifecycle) mergeDiscussion(response.record);
    return response;
  }
  async function loadDiscussions() {
    if (discussionLoaded || !available) return;
    discussionLoaded = true;
    const generation = lifecycle;
    try {
      const response = await discussionCall({ type: 'discussion:list' });
      if (generation !== lifecycle) return;
      for (const record of response.records || []) mergeDiscussion(record);
      // Loaded records restore retained panels; only a new result can become current.
      // A previous game's last analysis must not masquerade as this game's latest decision.
    } catch (e) { if (generation === lifecycle) { discussionLoaded = false; discussionError = e.message; } }
    if (generation === lifecycle) repaint?.();
  }
  async function saveDecision(data, capturedContext, type, analysis, id, generation, automatic = false) {
    if (!available) return;
    try {
      if (analysis.discussionRecord) {
        const record = { ...analysis.discussionRecord, analysis: { ...analysis, discussionRecord: undefined } }; mergeDiscussion(record);
        analysis.savedRecordId = record.id;
        if (generation === lifecycle && id >= latestCommittedId) { currentDiscussionId = record.id; if (!automatic) selectedDecisionId = null; repaint?.(); }
        return;
      }
      const response = await discussionCall({ type: 'discussion:save', record: { snapshot: data, context: capturedContext || {}, type, analysis } });
      if (response.record?.id) analysis.savedRecordId = response.record.id;
      if (generation === lifecycle && id >= latestCommittedId) { currentDiscussionId = response.record?.id || currentDiscussionId; if (!automatic) selectedDecisionId = null; repaint?.(); }
    } catch (e) { discussionError = e.message; if (generation === lifecycle) repaint?.(); }
  }
  async function askDiscussion(record) {
    const question = (discussionDrafts.get(record.id) || '').trim();
    if (!question || discussionBusy) return;
    if (busy && pendingAutomatic) cancelWork();
    if (busy) { discussionError = '请先完成或取消当前手动分析。'; repaint?.(); return; }
    const generation = lifecycle, token = `${Date.now()}-${Math.random()}`;
    if (record.id !== currentDiscussionId) selectedDecisionId = record.id;
    detailsState['discussion-followup-' + record.id] = true;
    discussionBusy = record.id; busy = true; pendingAutomatic = false; pendingFingerprint = ''; discussionError = '';
    repaint?.();
    try {
      await discussionCall({ type: 'discussion:ask', id: record.id, question, token });
      discussionDrafts.delete(record.id); repaint?.();
      const response = await send({ type: 'model:analyze', provider: 'chat', discussionId: record.id, discussionToken: token, question, selection: { ...selection } });
      if (generation !== lifecycle) return;
      if (response?.ok) recordUsage(response);
      // The worker commits the answer even when this card was removed or the live position advanced.
      const loaded = await discussionCall({ type: 'discussion:list' });
      for (const saved of loaded.records || []) mergeDiscussion(saved);
      if (!response?.ok) discussionError = response?.error || '追问失败，请重试。';
    } catch (e) { if (generation === lifecycle) discussionError = e.message; }
    finally { if (generation === lifecycle) { discussionBusy = null; busy = false; repaint?.(); } }
  }
  async function retryExplanation(record) {
    if (busy || !enabled) return;
    const generation = lifecycle; busy = true; discussionBusy = record.id; repaint?.();
    try {
      const response = await send({ type: 'model:analyze', provider: 'chat', discussionId: record.id, retryExplanation: true, selection: { ...selection } });
      if (generation !== lifecycle) return;
      if (!response?.ok) throw new Error(response?.error || '解释失败。');
      recordUsage(response);
      if (response.discussionRecord) mergeDiscussion(response.discussionRecord);
      if (result?.discussionRecord?.id === record.id) result = { ...result, explanation: response.explanation };
    } catch (e) { if (generation === lifecycle) discussionError = e.message; }
    finally { if (generation === lifecycle) { busy = false; discussionBusy = null; repaint?.(); } }
  }
  function explanationHtml(response) {
    const value = response?.explanation;
    if (!value) return '';
    if (value.status !== 'completed') {
      return `<p class="muted" role="status">${value.status === 'not-requested' ? '官方历史建议已导入；按需解释，不会自动逐手调用 LLM。' : value.status === 'pending' ? '建议已出，正在解释；可继续对局。' : '已有建议，解释未完成：' + (value.error || '请求中断，费用状态未知；不会自动重发。')}</p>`;
    }
    const limitItems = filterActionableLimitations(value.limitations);
    return `<div class="engine-explanation"><strong title="${escape([value.model, '基于可见事实，不是引擎内部思考'].filter(Boolean).join(' · '))}">教学解读</strong><p class="analysis-reason-lead">${formatLines(value.summary)}</p>${reasonsBlockHtml(value.reasons, '', true)}${limitItems.length ? `<p class="muted analysis-explanation-note">${limitItems.map(formatLines).join('<br>')}</p>` : ''}</div>`;
  }
  function discussionLabel(record, full = false) {
    const snap = record.snapshot, round = snap.game?.round, identity = record.context?.identity;
    const roundText = round ? `${['东','南','西','北'][round.wind] || '东'}${round.index + 1}局${snap.game?.honba ? ` ${snap.game.honba}本场` : ''}` : '';
    const turn = turnNumber(snap);
    if (!full) {
      return [roundText, turn !== null ? `第${turn}巡` : ''].filter(Boolean).join(' · ');
    }
    const typeText = record.type === 'danger' ? '防守' : record.type === 'efficiency' ? '牌效' : '';
    return [identity?.matchId || '未命名对局', roundText, turn !== null ? `第${turn}巡` : '巡目未知', typeText].filter(Boolean).join(' · ');
  }
  const matchKey = record => JSON.stringify(record.context?.identity?.matchId || 'unknown');
  const roundGroup = record => JSON.stringify([record.context?.identity?.roundStartId, record.snapshot.game?.round, record.snapshot.game?.honba]);
  function navigatorRecords() {
    if (context?.mode !== 'live' || current?.matchEnded === true) return discussionRecords;
    const identity = context.contextIdentity || {};
    const inRound = discussionRecords.filter(r => identity.roundStartId
      ? r.context?.identity?.roundStartId === identity.roundStartId && r.context?.identity?.matchId === identity.matchId
      : JSON.stringify(r.snapshot.game?.round) === JSON.stringify(current.round));
    if (selectedDecisionId) {
      const chosen = discussionRecords.find(r => r.id === selectedDecisionId);
      if (chosen && !inRound.includes(chosen)) return [...inRound, chosen];
    }
    return inRound;
  }
  function activeDiscussionRecord() {
    const explicitId = selectedDecisionId || currentDiscussionId;
    if (explicitId) {
      const found = discussionRecords.find(r => r.id === explicitId);
      if (found) return found;
    }
    if (context?.mode === 'live' && current?.round && context?.contextIdentity?.matchId) {
      const matchId = context.contextIdentity.matchId;
      const matched = discussionRecords.filter(r => !r.removed && r.context?.identity?.matchId === matchId);
      return matched.at(-1) || null;
    }
    return null;
  }
  function stepRecords() {
    if (context?.mode === 'live' && current?.matchEnded !== true) {
      const matchId = context?.contextIdentity?.matchId;
      if (matchId) return discussionRecords.filter(r => !r.removed && r.context?.identity?.matchId === matchId);
      return navigatorRecords();
    }
    return discussionRecords;
  }
  function previousDecision(latest) {
    if (!latest) return null;
    const list = stepRecords();
    const index = list.findIndex(r => r.id === latest.id);
    return index > 0 ? list[index - 1] : null;
  }
  function navigationGroups(latest) {
    const records = navigatorRecords();
    const selected = records.includes(latest) ? latest : records.at(-1);
    const matches = [...new Set(records.map(matchKey))];
    const inMatch = records.filter(r => matchKey(r) === matchKey(selected));
    const rounds = [...new Set(inMatch.map(roundGroup))];
    const decisions = inMatch.filter(r => roundGroup(r) === roundGroup(selected));
    return { selected, matches, inMatch, rounds, decisions };
  }
  function hasDecisionNavigator(latest) {
    const records = navigatorRecords();
    if (!records.length) return false;
    if (context?.mode !== 'live' || current?.matchEnded === true || selectedDecisionId || previousDecision(latest)) return true;
    const { matches, rounds, decisions } = navigationGroups(latest);
    return matches.length > 1 || rounds.length > 1 || decisions.length > 1;
  }
  function decisionScopeHtml(latest) {
    if (!hasDecisionNavigator(latest)) return '';
    const showScope = context?.mode !== 'live' || current?.matchEnded === true;
    if (!showScope) return '';
    const { selected, matches, inMatch, rounds } = navigationGroups(latest);
    const options = (values, label, chosen) => values.map((value, i) => `<option value="${i}" ${value === chosen ? 'selected' : ''}>${escape(label(value, i))}</option>`).join('');
    return `<div class="decision-navigator-scope"><label>对局<select id="decision-match">${options(matches, (_,i) => `对局 ${i + 1}`, matchKey(selected))}</select></label>
      <label>小局<select id="decision-round">${options(rounds, key => discussionLabel(inMatch.find(r => roundGroup(r) === key)).split(' · ')[0], roundGroup(selected))}</select></label></div>`;
  }
  function decisionPositionControlsHtml(latest) {
    if (!hasDecisionNavigator(latest)) return '';
    const { selected, decisions } = navigationGroups(latest);
    const prev = previousDecision(latest);
    const options = (values, label, chosen) => values.map((value, i) => `<option value="${i}" ${value === chosen ? 'selected' : ''}>${escape(label(value, i))}</option>`).join('');
    const taskTag = type => type === 'danger' ? ' · 防守' : type === 'efficiency' ? ' · 牌效' : '';
    const decisionOptionLabel = (r, i) => {
      const turn = turnNumber(r.snapshot);
      const sameTurn = turn !== null ? decisions.filter(item => turnNumber(item.snapshot) === turn) : [];
      const base = turn !== null
        ? `第${turn}巡${sameTurn.length > 1 ? ` (${sameTurn.indexOf(r) + 1})` : ''}`
        : `记录 ${i + 1}`;
      const tile = r.analysis?.result?.decision?.tile;
      const actionHint = tile ? `打${MJSnapshotContract.label(tile)}` : '';
      return [base, actionHint].filter(Boolean).join(' · ') + taskTag(r.type);
    };
    return `<div class="decision-navigator decision-navigator-row" aria-label="巡目复盘选择器"><select id="decision-position" aria-label="切换已记录分析">${options(decisions, decisionOptionLabel, selected)}</select>${prev ? '<button type="button" id="decision-prev" title="查看更早一条分析">前一条</button>' : ''}<button type="button" id="decision-current" title="回到最新一条分析" ${selectedDecisionId ? '' : 'hidden'}>回到最新</button></div>`;
  }
  function wireDecisionNavigator($, render, latest) {
    if (!hasDecisionNavigator(latest)) return;
    const { matches, inMatch, rounds, decisions } = navigationGroups(latest);
    const prev = previousDecision(latest);
    const select = record => { selectedDecisionId = record?.id || null; render(); };
    if (context?.mode !== 'live' || current?.matchEnded === true) {
    $('decision-match').onchange = e => select(discussionRecords.filter(r => matchKey(r) === matches[Number(e.target.value)]).at(-1));
    $('decision-round').onchange = e => select(inMatch.filter(r => roundGroup(r) === rounds[Number(e.target.value)]).at(-1));
    }
    $('decision-position').onchange = e => select(decisions[Number(e.target.value)]);
    if ($('decision-prev') && prev) $('decision-prev').onclick = () => select(prev);
    $('decision-current').onclick = () => { selectedDecisionId = null; render(); };
  }
  function discussionHtml() {
    const latest = activeDiscussionRecord();
    const cards = [...(latest ? [latest] : []), ...discussionRecords.filter(r => r.panel && r.id !== latest?.id).reverse()];
    const hasNav = hasDecisionNavigator(latest);
    const inlineNavHtml = hasNav && latest ? decisionPositionControlsHtml(latest) : '';
    const cardHtml = (record, index) => {
      const a = record.analysis;
      const cardFingerprint = a?.fingerprint || (record.id === currentDiscussionId ? result?.fingerprint : '');
      const isStaleCard = record === latest && !selectedDecisionId && !!cardFingerprint && cardFingerprint !== fingerprint();
      const detailKey = 'discussion-detail-' + record.id;
      const followupKey = 'discussion-followup-' + record.id;
      const followupOpen = detailsState[followupKey] !== undefined ? !!detailsState[followupKey] : (record.chat.length > 0 || discussionBusy === record.id || !!(discussionDrafts.get(record.id) || '').trim());
      const showInlineNav = index === 0 && record === latest && !!inlineNavHtml;
      const turn = turnNumber(record.snapshot);
      const roundSnap = record.snapshot?.game?.round;
      const roundMeta = roundSnap ? `${['东', '南', '西', '北'][roundSnap.wind] || '东'}${roundSnap.index + 1}局${record.snapshot.game?.honba ? ` ${record.snapshot.game.honba}本场` : ''}` : '';
      const turnMeta = turn !== null ? `第${turn}巡` : '';
      const detailMeta = [roundMeta, turnMeta, a.time].filter(Boolean).join(' · ');
      const compactTitle = record !== latest
        ? `保留讨论 · ${discussionLabel(record)}`
        : showInlineNav
          ? (selectedDecisionId ? '历史决策' : isStaleCard ? '上次分析' : '最新分析')
          : `${selectedDecisionId ? '历史决策' : isStaleCard ? '上次分析' : '最新分析'}${turn !== null ? ` · 第${turn}巡` : ''}`;
      const titleHint = isStaleCard ? '局面已变化，暂无当前可用建议' : discussionLabel(record);
      const reasonsCollapsed = !!record.collapsed;
      const toggleLabel = reasonsCollapsed ? '展开解释' : '折叠解释';
      const showEngineAction = !reasonsCollapsed || (a.engine?.action?.type && a.engine.action.type !== 'dahai');
      const showExplanation = !reasonsCollapsed || (a.explanation && a.explanation.status !== 'completed');
      const isLiveFresh = record === latest && !selectedDecisionId && !isStaleCard;
      const liveDotHtml = isLiveFresh ? '<span class="discussion-status-dot is-live" aria-hidden="true"></span>' : '';
      const primaryTile = a.result?.decision?.tile || null;
      const { candidates: allCandidates } = extractCandidates(a);
      const alternatives = primaryTile ? allCandidates.filter(item => !item.isRecommended && item.meaningful).slice(0, 2) : [];
      const activeFocus = cardFocusTiles.get(record.id);
      const selectedAlt = alternatives.find(item => item.tile === activeFocus) || null;
      const primaryTileHtml = primaryTile
        ? (alternatives.length
          ? `<button type="button" id="discussion-alt-${index}-primary" class="decision-tile-btn is-primary" aria-pressed="${!selectedAlt}" title="首选建议：打${escape(MJSnapshotContract.label(primaryTile))}" aria-label="查看首选建议${escape(MJSnapshotContract.label(primaryTile))}的理由">${face(primaryTile)}</button>`
          : face(primaryTile))
        : '';
      const alternativesHtml = alternatives.length
        ? `<span class="decision-alt-group" role="group" aria-label="备选出牌"><span class="decision-alt-label">备选</span>${alternatives.map((alt, altIndex) => `<button type="button" id="discussion-alt-${index}-${altIndex}" class="decision-tile-btn is-alt" data-alt-tile="${escape(alt.tile)}" aria-pressed="${selectedAlt?.tile === alt.tile}" title="点击查看备选：打${escape(MJSnapshotContract.label(alt.tile))}" aria-label="查看备选${escape(MJSnapshotContract.label(alt.tile))}的理由">${face(alt.tile)}</button>`).join('')}</span>`
        : '';
      const decisionBodyHtml = reasonsCollapsed
        ? (a.engine?.action?.type && a.engine.action.type !== 'dahai' ? engineActionHtml(a) : '')
        : selectedAlt
          ? alternativeReasonHtml(a, selectedAlt)
          : `${showEngineAction ? engineActionHtml(a) : ''}${reasonsBlockHtml(a.result.decision.reasons)}`;
      return `<article class="decision-discussion${isStaleCard ? ' is-stale' : ''}" aria-label="${index === 0 && record === latest ? '最新决策讨论' : '保留的决策讨论'}"><header><div class="discussion-title">${liveDotHtml}<strong${isStaleCard ? ' aria-label="暂无当前可用建议"' : ''} title="${escape(titleHint)}">${escape(compactTitle)}</strong>${showInlineNav ? inlineNavHtml : ''}</div>${record.panel ? `<div class="discussion-head-actions"><button type="button" id="discussion-remove-${index}" title="移出面板（仍保留在历史记录中）">移出</button></div>` : ''}</header>
        ${selectedDecisionId === record.id ? `<p class="warn discussion-history-note">正在复盘历史决策（牌面提示已暂停）</p><div class="analysis-global-hand" aria-label="所选决策手牌">${(record.snapshot.selfHand || []).map(face).join('')}</div>` : ''}<div class="analysis-decision${reasonsCollapsed ? ' is-reasons-collapsed' : ''}"><div class="analysis-decision-head"><span class="analysis-decision-label">${decisionHeading(a)}</span>${primaryTileHtml}${alternativesHtml}<span class="analysis-decision-head-end"><button type="button" id="discussion-collapse-${index}" class="decision-reasons-toggle" aria-expanded="${!reasonsCollapsed}" title="${toggleLabel}" aria-label="${toggleLabel}"><svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2 3.2L5 7.2L8 3.2Z"/></svg></button></span></div>${decisionBodyHtml}</div>
        ${showExplanation ? explanationHtml(a) : ''}${['mortal-explain','official-mortal-review'].includes(a.workflow) && ['not-requested','failed','interrupted'].includes(a.explanation?.status) ? `<button id="explanation-retry-${index}" ${busy || !enabled ? 'disabled' : ''}>${a.explanation?.status === 'not-requested' ? '解释此决策（仅 LLM）' : '重试解释（仅 LLM）'}</button>` : ''}
        <div class="discussion-disclosures">
        <details data-section="${escape(followupKey)}" class="discussion-followup" ${followupOpen ? 'open' : ''}><summary>追问该决策${record.chat.length ? `（${record.chat.length}）` : ''}</summary>
        ${record.chat.length ? `<div class="discussion-chat">${record.chat.map(t => `<div class="discussion-turn"><p class="discussion-q"><strong>你：</strong>${escape(t.question)}</p><div class="discussion-a">${t.status === 'completed' ? resultHtml(t.response) : `<p class="muted">${escape(t.status === 'pending' ? '正在回答…' : t.error)}</p>`}</div></div>`).join('')}</div>` : ''}
        <textarea id="discussion-question-${index}" aria-label="追问该决策" maxlength="4000" rows="2" placeholder="针对该局面追问…">${escape(discussionDrafts.get(record.id) || '')}</textarea>
        <div class="discussion-compose-bar"><button id="discussion-send-${index}" ${discussionBusy || record.analysis.explanation?.status === 'pending' || !enabled || (provider !== 'chat' && workflow !== 'mortal-explain') ? 'disabled' : ''}>${discussionBusy === record.id ? '正在追问…' : '发送追问'}</button></div>${!enabled || (provider !== 'chat' && workflow !== 'mortal-explain') ? '<p class="muted">追问需在模型设置中开启 LLM 接口。</p>' : ''}</details>
        <details data-section="${escape(detailKey)}" class="discussion-detail" ${detailsState[detailKey] ? 'open' : ''}><summary>详细依据与局面</summary>${detailMeta ? `<p class="analysis-meta muted">${escape(detailMeta)}</p>` : ''}${resultHtml(a, { includeDecision: false, includeExplanation: false, rawSnapshot: record.snapshot })}</details>
        </div></article>`;
    };
    const standaloneNav = hasNav && !latest ? decisionPositionControlsHtml(latest) : '';
    return `<section class="decision-discussions${!cards.length && !hasNav && !discussionError ? ' is-empty' : ''}" aria-label="决策讨论">${decisionScopeHtml(latest)}${standaloneNav}${cards.map(cardHtml).join('')}${discussionError ? `<p class="warn">${escape(discussionError)}</p>` : ''}</section>`;
  }
  function historyItemTitle(record) {
    const base = discussionLabel(record, false) || '未命名局面';
    const tile = record.analysis?.result?.decision?.tile;
    const tileText = tile ? `打${MJSnapshotContract.label(tile)}` : '';
    return [base, tileText].filter(Boolean).join(' · ');
  }
  function shortMatchGroupLabel(record) {
    const id = String(record.context?.identity?.matchId || '').trim();
    if (!id) return '未归属对局';
    if (context?.contextIdentity?.matchId && id === context.contextIdentity.matchId) return '当前对局';
    const liveMatch = id.match(/^live-([0-9a-f]{6})/i);
    if (liveMatch) return `历史对局 · #${liveMatch[1]}`;
    return id.length > 20 ? `历史对局 · ${id.slice(0, 14)}…` : `历史对局 · ${id}`;
  }
  function formatCompactDate(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function formatDelta(n) {
    if (!Number.isFinite(n)) return '—';
    return n > 0 ? `+${n}` : String(n);
  }
  function matchHistoryHtml() {
    const mh = current?.matchHistory;
    if (!matchHistoryOpen || !mh) return '';
    const matches = Array.isArray(mh.matches) ? mh.matches : [];
    const warnHtml = mh.warning ? `<p class="warn match-history-warn">${escape(mh.warning)}</p>` : '';
    if (!matches.length) {
      return `<div class="match-history-panel">${warnHtml}<p class="muted tools-history-empty">暂无对局历史记录。</p></div>`;
    }
    const selected = matches.find(m => m.id === mh.selectedId) || matches[0];
    const windText = (r, seat) => {
      if (Number.isInteger(r.selfSeat) && seat === r.selfSeat) return '自家';
      const w = r.seatWinds?.[seat];
      return w && w !== '座风待定' ? `${w}家` : `座位${seat + 1}`;
    };
    const roundTitle = r => r.round ? `${['东', '南', '西', '北'][r.round.wind] || '东'}${r.round.index + 1}局${r.honba > 0 ? ` ${r.honba}本场` : ''}` : '未知局';
    const latestScored = [...(selected.rounds || [])].reverse().find(r => r.result?.scoresKnown && r.result.scores?.length)
      || [...(selected.rounds || [])].reverse().find(r => r.scores?.length);
    const latestScores = latestScored?.result?.scoresKnown ? latestScored.result.scores : (latestScored?.scores || []);
    const selfSeatLatest = Number.isInteger(latestScored?.selfSeat) ? latestScored.selfSeat : null;
    const matchOptionLabel = m => {
      const src = m.source === 'replay' ? '牌谱' : '实时';
      const time = formatCompactDate(m.startedAt);
      const countText = `${(m.rounds || []).length}局`;
      const last = [...(m.rounds || [])].reverse().find(r => r.result?.scoresKnown && Number.isInteger(r.selfSeat) && Number.isFinite(r.result.scores?.[r.selfSeat]));
      const scoreText = last ? `${last.result.scores[last.selfSeat]}点` : '';
      return [src, time, countText, scoreText].filter(Boolean).join(' · ');
    };
    let summaryHtml = '';
    if (latestScores.length) {
      const ranked = latestScores.map((score, seat) => ({
        seat,
        score,
        isSelf: seat === selfSeatLatest,
        label: seat === selfSeatLatest ? '自家' : (latestScored.seatWinds?.[seat] || `位${seat + 1}`)
      })).sort((a, b) => b.score - a.score || a.seat - b.seat);
      summaryHtml = `<div class="match-history-standings" aria-label="对局点数">${ranked.map((item, idx) => `<span class="match-standing-chip${item.isSelf ? ' is-self' : ''}"><small>${idx + 1}位</small><b>${escape(item.label)}</b><span>${escape(item.score)}</span></span>`).join('')}</div>`;
    }
    const roundsHtml = (selected.rounds || []).length
      ? `<div class="match-history-rounds">${selected.rounds.map(r => {
        const res = r.result;
        const winners = Array.isArray(res?.winners) ? res.winners : [];
        let outcome = '未结算';
        if (res?.kind === 'Hule') {
          outcome = winners.map(w => {
            const actor = windText(r, w.seat);
            const method = w.tsumo ? '自摸' : '荣和';
            const value = [w.han ? `${w.han}番` : '', w.fu ? `${w.fu}符` : ''].join('');
            return `${actor}${method}${value ? ` · ${value}` : ''}`;
          }).join(' / ') || '和牌';
        } else if (res?.kind === 'NoTile') {
          outcome = res.nagashi ? '流局满贯' : '荒牌流局';
        } else if (res?.kind === 'LiuJu') {
          outcome = '途中流局';
        }
        const selfDelta = res?.scoresKnown && Number.isInteger(r.selfSeat) && Number.isFinite(res.deltas?.[r.selfSeat])
          ? res.deltas[r.selfSeat] : null;
        const deltaClass = selfDelta === null ? '' : selfDelta > 0 ? ' is-pos' : selfDelta < 0 ? ' is-neg' : ' is-zero';
        const deltaHtml = selfDelta !== null ? `<span class="match-round-delta${deltaClass}">${escape(formatDelta(selfDelta))}</span>` : '';
        const winnerDetailHtml = winners.length
          ? `<div class="match-round-winners">${winners.map(w => `<span class="match-round-winner"><strong>${escape(windText(r, w.seat))}${w.tsumo ? '自摸' : '荣和'}</strong>${w.tile && w.tile !== '?' ? face(w.tile) : ''}${w.han || w.fu ? `<span class="muted">${escape([w.han ? `${w.han}番` : '', w.fu ? `${w.fu}符` : ''].join(''))}</span>` : ''}</span>`).join('')}</div>`
          : '';
        const scoreRowsHtml = res?.scoresKnown && res.scores?.length
          ? `<table class="match-round-scores"><thead><tr><th>座风</th><th>点数</th><th>净变化</th></tr></thead><tbody>${res.scores.map((score, seat) => {
            const d = res.deltas?.[seat];
            const dCls = !Number.isFinite(d) ? '' : d > 0 ? ' is-pos' : d < 0 ? ' is-neg' : '';
            const isSelf = seat === r.selfSeat;
            return `<tr${isSelf ? ' class="is-self"' : ''}><td>${escape(r.seatWinds?.[seat] || `位${seat + 1}`)}${isSelf ? ' · 自家' : ''}</td><td>${escape(score)}</td><td class="${dCls}">${escape(formatDelta(d))}</td></tr>`;
          }).join('')}</tbody></table>`
          : '<p class="muted match-round-pending">本局结算点数未记录。</p>';
        const hasExtra = (r.selfHand && r.selfHand.length) || (r.doras && r.doras.length);
        const extraHtml = hasExtra
          ? `<details class="match-round-extra"><summary>终局手牌与宝牌</summary>${r.doras?.length ? `<div class="match-round-tiles"><span class="muted">宝牌</span>${r.doras.map(face).join('')}</div>` : ''}${r.selfHand?.length ? `<div class="match-round-tiles"><span class="muted">手牌</span>${r.selfHand.map(face).join('')}</div>` : ''}</details>`
          : '';
        const secKey = `mh-${selected.id}-${r.key}`;
        return `<details class="match-round-item" data-section="${escape(secKey)}" ${detailsState[secKey] ? 'open' : ''}><summary><span class="match-round-name">${escape(roundTitle(r))}</span><span class="match-round-outcome">${escape(outcome)}</span>${deltaHtml}</summary><div class="match-round-detail">${winnerDetailHtml}${scoreRowsHtml}${extraHtml}</div></details>`;
      }).join('')}</div>`
      : '<p class="muted tools-history-empty">该场暂无已结算小局。</p>';
    return `<div class="match-history-panel">
      ${warnHtml}
      <div class="match-history-head">
        <select id="match-history-select" aria-label="选择历史对局">${matches.map(m => `<option value="${escape(m.id)}" ${m.id === selected.id ? 'selected' : ''}>${escape(matchOptionLabel(m))}</option>`).join('')}</select>
        ${selected.closed ? '<span class="match-history-pill">已完局</span>' : ''}
      </div>
      ${selected.droppedRounds ? '<p class="warn match-history-warn">本场超过 100 局，仅保留最近 100 局。</p>' : ''}
      ${summaryHtml}
      ${roundsHtml}
    </div>`;
  }
  function toolsHistoryHtml() {
    const matches = discussionRecords.filter(r => (!historyAsked || r.chat.length) && discussionLabel(r, true).toLowerCase().includes(historyFilter.toLowerCase())).slice().reverse();
    const hasReview = reviewAvailable();
    const reviewBody = hasReview ? reviewHtml() : '';
    const hasInlineMatchHistory = !!current?.matchHistory;
    let lastGroup = '';
    const historyItemsHtml = matches.length
      ? `<ul class="tools-history-list">${matches.map((r, i) => {
        const group = shortMatchGroupLabel(r);
        const groupHeader = group !== lastGroup ? `<li class="tools-history-group">${escape(group)}</li>` : '';
        lastGroup = group;
        const badge = r.chat.length ? `<span class="tools-history-badge">${r.chat.length} 追问</span>` : '';
        return `${groupHeader}<li class="tools-history-item" title="${escape(discussionLabel(r, true))}"><span class="tools-history-item-main"><span class="tools-history-item-title">${escape(historyItemTitle(r))}</span>${badge}</span><button type="button" id="discussion-open-${i}" class="tools-history-open">重新打开讨论</button></li>`;
      }).join('')}</ul>`
      : '<p class="muted tools-history-empty">没有匹配的决策历史。</p>';
    return `<section class="tools-section tools-history-section" aria-label="历史与整理">
      <div class="tools-history-actions">
        <button type="button" id="discussion-history" aria-expanded="${historyOpen}">${historyOpen ? '收起决策历史' : '决策历史'}</button>
        <button type="button" id="analysis-history" ${hasInlineMatchHistory ? `aria-expanded="${matchHistoryOpen}"` : ''} title="查看保存的历史对局与每小局结算记录">${hasInlineMatchHistory && matchHistoryOpen ? '收起对局历史' : '对局历史'}</button>
        ${hasReview ? `<button type="button" id="review-toggle" class="tools-review-btn" aria-expanded="${reviewOpen}">${reviewOpen ? '收起整盘整理' : '整盘整理'}</button>` : ''}
      </div>
      ${reviewBody}
      ${matchHistoryHtml()}
      ${historyOpen ? `<div class="tools-history-panel">
        <div class="tools-history-toolbar">
          <input id="discussion-filter" type="text" aria-label="筛选对局、小局或巡目" value="${escape(historyFilter)}" placeholder="筛选小局或巡目，如 东1局">
          <label class="tools-history-check"><input id="discussion-asked" type="checkbox" ${historyAsked ? 'checked' : ''}><span>仅追问</span></label>
          <span class="tools-history-count muted" title="折叠和移出面板均保留历史；空间不足时优先淘汰未提问的旧分析。">${matches.length} 条</span>
        </div>
        ${historyItemsHtml}
      </div>` : ''}
    </section>`;
  }
  function switchPanelPage(node, targetPage) {
    try { node?.dispatchEvent?.(new CustomEvent('mj-panel-page', { bubbles: true, detail: targetPage })); } catch (_) {}
  }
  const isEnterSubmit = e => e?.isTrusted && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229;
  function wireDiscussions($, render) {
    wireReview($, render);
    const latest = activeDiscussionRecord();
    const cards = [...(latest ? [latest] : []), ...discussionRecords.filter(r => r.panel && r.id !== latest?.id).reverse()];
    const patch = async (r, value) => { try { await discussionCall({ type: 'discussion:patch', id: r.id, patch: value }); } catch (e) { discussionError = e.message; } render(); };
    cards.forEach((record, i) => {
      $('discussion-collapse-' + i).onclick = () => patch(record, { collapsed: !record.collapsed });
      const primaryTile = record.analysis?.result?.decision?.tile || null;
      const alternatives = primaryTile
        ? extractCandidates(record.analysis).candidates.filter(item => !item.isRecommended && item.meaningful).slice(0, 2)
        : [];
      const primaryBtn = $('discussion-alt-' + i + '-primary');
      if (primaryBtn && alternatives.length) primaryBtn.onclick = () => {
        cardFocusTiles.delete(record.id);
        if (record.collapsed) return patch(record, { collapsed: false });
        render();
      };
      alternatives.forEach((alt, altIndex) => {
        const altBtn = $('discussion-alt-' + i + '-' + altIndex);
        if (!altBtn) return;
        altBtn.onclick = () => {
          if (cardFocusTiles.get(record.id) === alt.tile && !record.collapsed) cardFocusTiles.delete(record.id);
          else cardFocusTiles.set(record.id, alt.tile);
          if (record.collapsed) return patch(record, { collapsed: false });
          render();
        };
      });
      if (record.panel) $('discussion-remove-' + i).onclick = () => { if (record.id === currentDiscussionId) currentDiscussionId = null; if (record.id === selectedDecisionId) selectedDecisionId = null; return patch(record, { panel: false }); };
      if ($('explanation-retry-' + i)) $('explanation-retry-' + i).onclick = e => { if (e.isTrusted) return retryExplanation(record); };
      const qBox = $('discussion-question-' + i);
      qBox.oninput = e => discussionDrafts.set(record.id, String(e.target.value || '').slice(0,4000));
      qBox.onkeydown = e => { if (isEnterSubmit(e) && !$('discussion-send-' + i).disabled && (discussionDrafts.get(record.id) || '').trim()) { e.preventDefault?.(); return askDiscussion(record); } };
      $('discussion-send-' + i).onclick = e => { if (e.isTrusted) return askDiscussion(record); };
    });
    wireDecisionNavigator($, render, latest);
    $('discussion-history').onclick = () => { historyOpen = !historyOpen; if (historyOpen) matchHistoryOpen = false; render(); };
    if (matchHistoryOpen && $('match-history-select')) {
      $('match-history-select').onchange = e => { current?.matchHistory?.onSelectMatch?.(e.target.value); };
    }
    if (historyOpen) {
      $('discussion-filter').onchange = e => { historyFilter = e.target.value; render(); };
      $('discussion-asked').onchange = e => { historyAsked = e.target.checked; render(); };
      discussionRecords.filter(r => (!historyAsked || r.chat.length) && discussionLabel(r, true).toLowerCase().includes(historyFilter.toLowerCase())).slice().reverse().forEach((r,i) => { $('discussion-open-' + i).onclick = () => { switchPanelPage($('discussion-open-' + i), 'analysis'); return patch(r, { panel: true, collapsed: false }); }; });
    }
  }
  function officialHtml() {
    if (context?.mode !== 'replay') {
      return `<section class="tools-section tools-mortal-hint" aria-label="官方 Mortal 复盘"><div class="tools-section-head"><strong>官方 Mortal 复盘</strong>${typeof current.onMode === 'function' ? '<button type="button" id="tools-switch-replay" class="tools-inline-btn">切到牌谱复盘</button>' : ''}</div><p class="muted">牌谱复盘模式下可预填分享链接或导入旧版 HTML 报告。</p></section>`;
    }
    const isOpen = detailsState.official !== undefined ? detailsState.official : true;
    return `<details class="tools-section" data-section="official" ${isOpen ? 'open' : ''}><summary>官方 Mortal 复盘</summary><div class="analysis-official-block">
      <p class="muted">官网仅支持四麻标准半庄。自行确认起始座位与模型、完成验证和提交；报告超过 15 天可能删除，请自行保存。</p>
      <label>雀魂原生分享链接<input id="official-share" type="url" value="${escape(officialShare)}" placeholder="https://game.maj-soul.com/1/?paipu=..."></label><button id="official-open">前往官方复盘（预填链接）</button>
      <p class="muted">此入口只打开官网；不会自动提交、读取或导入官方建议。</p>
      <label class="analysis-official-check"><input id="official-red" type="checkbox" ${officialRed ? 'checked' : ''}><span>本地牌谱为四麻喰断半庄、含赤五（取消表示无赤）</span></label>
      <label>导入本地保存的英文 Classic 1.5.3 / Mortal 3 HTML<input id="official-file" type="file" accept=".html,.htm,text/html"></label>
      <p class="muted">仅已验收旧版普通弃牌；当前 4.1 / KillerDucky / CLI JSON 未支持。文件只提取数据，不运行脚本或加载外部资源；未匹配条目不会猜游标。</p>
      ${officialReport ? `<p>${escape(officialReport.model)} · 视角座位 ${officialReport.player} · ${officialReport.entries.length} 条：匹配 ${officialReport.coverage.matched} / 歧义 ${officialReport.coverage.ambiguous} / 未适配 ${officialReport.coverage.unsupported} / 未匹配 ${officialReport.coverage.unmatched}</p>${officialReport.entries.map((entry,i) => `<p>条目 ${i + 1} · ${escape(entry.status)}${entry.recordId ? ` <button id="official-entry-${i}">定位并解释历史决策</button>` : ` · ${escape(entry.reason || '')}`}</p>`).join('')}` : ''}
      ${officialError ? `<p class="warn">${escape(officialError)}</p>` : ''}</div></details>`;
  }
  function wireOfficial($, render) {
    if (context?.mode !== 'replay') {
      if ($('tools-switch-replay')) $('tools-switch-replay').onclick = () => current.onMode?.('replay');
      return;
    }
    if (!$('official-open')) return;
    $('official-share').oninput = e => { officialShare = String(e.target.value || '').slice(0,4096); };
    $('official-red').onchange = e => { officialRed = !!e.target.checked; };
    $('official-open').onclick = e => {
      if (!e.isTrusted) return;
      try { const url = MJOfficialMortalReport.officialUrl(officialShare); window.open(url, '_blank', 'noopener,noreferrer'); officialError = ''; }
      catch (error) { officialError = error.message; } render();
    };
    $('official-file').onchange = async e => {
      if (!e.isTrusted) return;
      const file = e.target.files?.[0], generation = lifecycle;
      if (!file) return;
      try {
        if (file.size > 5 * 1024 * 1024) throw new Error('报告超过 5 MB。');
        if (typeof current.importOfficialReport !== 'function') throw new Error('此环境不支持报告对齐。');
        const importer = current.importOfficialReport;
        const report = await importer(await file.text(), { roundType: 'hanchan', redFives: officialRed, kuitan: true });
        if (generation !== lifecycle) return;
        officialReport = report; officialError = '';
        for (const entry of report.entries) {
          if (entry.status !== 'matched') continue;
          const engine = { format: 'majsoul-engine-result-v1', phase: 'draw', action: { type: 'dahai', actor: report.player, pai: /^0[mps]$/.test(entry.expectedTile) ? '5' + entry.expectedTile[1] + 'r' : ({ '1z':'E','2z':'S','3z':'W','4z':'N','5z':'P','6z':'F','7z':'C' })[entry.expectedTile] || entry.expectedTile }, candidates: [], followUp: null, limitations: ['官方历史复盘，仅作冻结教学，不提供实时操作资格。'] };
          const response = await discussionCall({ type: 'discussion:save', record: { snapshot: entry.snapshot, context: entry.context, type: 'combined', analysis: {
            workflow: 'official-mortal-review', runId: report.fingerprint + ':' + entry.index, model: '官方报告 · ' + report.model, engine,
            engineIdentity: { model: report.model, runtime: report.parserVersion, checkpoint: 'report-only' },
            officialSource: { reportFingerprint: report.fingerprint, parserVersion: report.parserVersion, reviewerVersion: report.reviewerVersion, model: report.model, player: report.player, rules: report.rules, coverage: report.coverage, entry: entry.index, actualTile: entry.actualTile },
            explanation: { status: 'not-requested' }, result: { task: 'combined', danger: [], efficiency: [], decision: { action: 'unknown', tile: entry.expectedTile, reasons: ['官方报告最终弃牌；实际玩家选择另存，不作为实时行为证据。'] }, limitations: ['旧版 Mortal 3 样本格式，不是当前官网 4.1。'] }
          } } });
          if (generation !== lifecycle) return;
          entry.recordId = response.record.id;
        }
      } catch (error) { if (generation === lifecycle) { officialReport = null; officialError = error.message; } }
      if (generation === lifecycle) render();
    };
    officialReport?.entries.forEach((entry,i) => {
      if (entry.recordId && $('official-entry-' + i)) $('official-entry-' + i).onclick = () => { selectedDecisionId = entry.recordId; current.onCursor?.(entry.cursor); switchPanelPage($('official-entry-' + i), 'analysis'); render(); };
    });
  }
  function reviewGroups() { return typeof MJPostgameReview === 'undefined' ? [] : MJPostgameReview.groups(discussionRecords); }
  function reviewAvailable() { return context?.mode !== 'live' || current?.matchEnded === true || historyOpen || !!selectedDecisionId; }
  function chosenReview(groups) {
    return groups.find(group => group.key === reviewKey) || groups.find(group => group.matchId && group.matchId === context?.contextIdentity?.matchId)
      || groups.find(group => group.records.some(record => record.id === (selectedDecisionId || currentDiscussionId))) || groups.at(-1);
  }
  function reviewHtml() {
    if (!reviewAvailable()) { reviewOpen = false; reviewLimits = {}; reviewPlan = null; return ''; }
    if (!reviewOpen) { reviewPlan = null; return ''; }
    const groups = reviewGroups(), group = chosenReview(groups);
    const summary = group && MJPostgameReview.summarize(discussionRecords, group.key);
    reviewPlan = { groups, group, summary, references: [] };
    const records = new Map(discussionRecords.map(record => [record.id, record]));
    let referenceIndex = 0;
    return `<section class="postgame-review" aria-label="整盘整理">
      <div class="postgame-review-bar"><p class="muted">仅整理留存分析，不新增模型调用。</p><button type="button" id="review-refresh">刷新记录</button></div>
      ${summary ? `<label>整理范围<select id="review-match">${groups.map((item, index) => `<option value="${index}" ${item.key === group.key ? 'selected' : ''}>${escape(item.matchId ? '对局 · ' + item.matchId : '归属未确认 · ' + (index + 1))}</option>`).join('')}</select></label>
        ${summary.verified ? '' : '<p class="warn">归属未确认：这些记录可能不属于同一盘对局。</p>'}
        <p class="review-overview">采样概览：${summary.roundCount} 个有记录小局 · ${summary.decisionCount} 个分析决策 · ${summary.questionCount} 次追问</p>
        <p class="muted">未记录实际出牌，以下为原建议与问答。</p>
        <details data-section="review-scope"><summary>整理范围说明</summary><p class="muted">仅覆盖留存的分析采样，未分析或已淘汰记录不在此列。实际动作未知；主题依据原分析、快照与问题整理，不用于判断失误率、整盘表现或用户偏好。归属未确认时，记录可能仅来自同一次查看，也可能只包含单个决策。</p></details>
        ${summary.topics.map(topic => `<div class="review-topic"><h4>${escape(topic.label)} · ${topic.references.length} 条来源</h4>${topic.references.length ? topic.references.slice(0, reviewLimits[topic.id] || 5).map(ref => {
          const index = referenceIndex++, record = records.get(ref.decisionId);
          reviewPlan.references.push(ref);
          return `<article><p><strong>${escape(ref.source)}</strong> · ${escape(ref.content.slice(0, 480))}${ref.content.length > 480 ? '…（完整内容见原决策）' : ''}</p>${record ? `<button id="review-reference-${index}" data-decision-id="${escape(ref.decisionId)}">回看并追问 · ${escape(discussionLabel(record))}</button>` : '<p class="muted">原决策已不在留存历史中，请刷新留存记录。</p>'}</article>`;
        }).join('') : '<p class="muted">暂无该主题的留存依据。</p>'}${topic.references.length > (reviewLimits[topic.id] || 5) ? `<button id="review-more-${topic.id}">再显示 5 条来源</button>` : ''}</div>`).join('')}` : '<p class="muted">暂无已保存的分析决策，生成分析后可在此整理。</p>'}
        ${reviewError ? `<p class="warn">${escape(reviewError)}</p>` : ''}</section>`;
  }
  function wireReview($, render) {
    if (!reviewAvailable() || !$('review-toggle')) return;
    $('review-toggle').onclick = () => { reviewOpen = !reviewOpen; if (reviewOpen) matchHistoryOpen = false; reviewError = ''; render(); };
    if (!reviewOpen) return;
    $('review-refresh').onclick = async () => {
      const generation = lifecycle;
      try {
        const response = await discussionCall({ type: 'discussion:list' });
        if (generation !== lifecycle) return;
        discussionRecords = response.records || [];
        if (selectedDecisionId && !discussionRecords.some(record => record.id === selectedDecisionId)) selectedDecisionId = null;
        reviewError = ''; render();
      } catch (error) { if (generation === lifecycle) { reviewError = error.message; render(); } }
    };
    const { groups, group, summary, references } = reviewPlan || {};
    if (!group) return;
    if (available && summary) hooks.reviewActions?.($('review-refresh'), group.key, error => { reviewError = error; render(); });
    $('review-match').onchange = event => { reviewKey = groups[Number(event.target.value)]?.key || ''; reviewError = ''; reviewLimits = {}; render(); };
    summary.topics.forEach(topic => {
      if (topic.references.length > (reviewLimits[topic.id] || 5)) $('review-more-' + topic.id).onclick = () => { reviewLimits[topic.id] = (reviewLimits[topic.id] || 5) + 5; render(); };
    });
    references.forEach((ref, index) => {
      const button = $('review-reference-' + index);
      if (!button) return;
      button.onclick = async () => {
        const generation = lifecycle;
        const record = discussionRecords.find(record => record.id === ref.decisionId);
        if (!record) { reviewError = '原决策已不在留存历史中。'; render(); return; }
        try {
          await discussionCall({ type: 'discussion:patch', id: record.id, patch: { panel: true, collapsed: false } });
          if (generation !== lifecycle) return;
          selectedDecisionId = record.id; detailsState['discussion-followup-' + record.id] = true; reviewError = ''; switchPanelPage(button, 'analysis'); render();
          $('discussion-question-0')?.focus?.({ preventScroll: false });
        } catch (error) { if (generation === lifecycle) { reviewError = error.message + ' 可点击“刷新留存记录”更新整理。'; render(); } }
      };
    });
  }
  let preferences = defaults(), preferencesLoaded = false, autoTimer = null, lastPosition = '', pendingFingerprint = '', lastAutoKey = '', roundKey = '', autoCalls = 0, lastModelAt = 0;
  function selectedTask() { return preferences.strategy || (preferences.danger && preferences.efficiency) ? 'combined' : preferences.danger ? 'danger' : 'efficiency'; }
  function hasFeatures() { return preferences.danger || preferences.efficiency || preferences.strategy; }
  function turnNumber(data) { return data?.game?.turnProgress?.status === 'known' && Number.isInteger(data.selfSeat) ? data.game.turnProgress.bySeat[data.selfSeat] ?? null : null; }
  const isLocalEngineOnly = () => preferences.useModel && provider === 'mjai' && workflow !== 'mortal-explain';
  function usesModel(data) {
    if (!preferences.useModel) return false;
    if (isLocalEngineOnly()) return true;
    return preferences.modelFromTurn === 1 || (turnNumber(data) !== null && turnNumber(data) >= preferences.modelFromTurn);
  }
  function cancelWork() {
    if (autoTimer !== null) clearTimeout(autoTimer); autoTimer = null;
    if (pendingCapture?.recordId) { const r = discussionRecords.find(r => r.id === pendingCapture.recordId); if (r?.analysis.explanation?.status === 'pending') r.analysis.explanation = { status: 'interrupted', error: '请求已取消，费用状态可能未知；仅显式重试。' }; }
    requestId++;
    if (busy && available) send({ type: 'model:cancel' }).catch(() => {});
    busy = false; pendingFingerprint = '';
  }
  function savePreferences() {
    if (available) send({ type: 'model:preferences', preferences: { ...preferences } }).then(response => {
      if (!response?.ok) { failure = '偏好未保存，请重试。'; repaint?.(); }
    }).catch(() => { failure = '偏好未保存，请刷新扩展。'; repaint?.(); });
  }
  function changePreferences(patch) {
    if (!busy || pendingAutomatic || patch.useModel === false) cancelWork();
    preferences = { ...preferences, ...patch }; task = selectedTask(); if (patch.useModel === false) { lifecycle++; officialReport = null; officialError = ''; result = null; globalResult = null; discussionRecords = []; currentDiscussionId = null; selectedDecisionId = null; modeNotice = ''; hooks.onHints?.(null); } failure = ''; lastAutoKey = ''; preparationKey = ''; preparation = null;
    savePreferences(); repaint?.();
  }
  function localResponse(data, requestedTask = task) {
    const local = MJAnalysis.prepare(data, requestedTask).data.localAnalysis;
    const candidates = [...(local.efficiency?.candidates || [])].sort((a, b) => a.shanten - b.shanten || b.totalUnseenUpperBound - a.totalUnseenUpperBound);
    const best = local.efficiency?.shanten === -1 ? null : candidates[0];
    return { ok: true, model: '本地分析 · 未调用模型', localAnalysis: local,
      result: { task: requestedTask, danger: (local.danger?.candidates || []).map(c => ({ tile: c.tile, opponents: c.opponents.map(o => ({ seat: o.seat, level: o.genbutsu ? 'safe' : 'unknown', reasons: [o.genbutsu ? '该对手牌河已有此牌（现物）' : '无法仅凭本地规则确定危险等级', ...(o.sujiReferences.length ? ['筋参考：' + o.sujiReferences.map(MJSnapshotContract.label).join('、')] : []), ...(o.kabeReferences.length ? ['壁参考：' + o.kabeReferences.map(MJSnapshotContract.label).join('、')] : [])] })) })),
      efficiency: candidates.map(c => ({ tile: c.tile, reasons: [`${c.shanten} 向听，有效牌未见合计上界 ${c.totalUnseenUpperBound} 枚`] })), decision: { action: 'unknown', tile: data.phase === 'playing' && best ? best.tile : null, reasons: [best ? `仅按牌效率比较：打出${MJSnapshotContract.label(best.tile)}后 ${best.shanten} 向听，有效牌未见合计 ≤${best.totalUnseenUpperBound} 枚；未综合放铳风险。` : local.efficiency?.shanten === -1 ? '当前手牌已成和牌形；是否可以和牌还需确认役种与规则。' : '本地分析提供确定性依据，不生成综合攻守结论。'] },
      limitations: local.danger?.limitations || [] } };
  }
  async function runAnalysis(automatic = false) {
    if (!automatic && busy && pendingAutomatic && pendingFingerprint && pendingFingerprint !== fingerprint()) cancelWork();
    if (busy || discussionBusy || !liveAnalysisReady() || (automatic && !hasFeatures())) return;
    const id = ++requestId;
    try {
      const data = snapshot(), external = automatic ? usesModel(data) : preferences.useModel;
      if (external && (!available || !enabled)) throw new Error('请先在模型设置中接入并开启模型。');
      const actualProvider = external ? provider : 'local', requestedTask = automatic ? task : 'combined';
      const useEngine = external && provider === 'mjai' && (workflow !== 'mortal-explain' || !automatic || preferences.strategy);
      const extra = useEngine ? { engineRequest: engineRequest(requestedTask) }
        : external ? { lane: automatic ? 'live' : 'manual-review', question: automatic ? '' : questionDraft,
          context: typeof current.analysisContext === 'function' ? current.analysisContext() : undefined } : {};
      const capturedContext = external && extra.context ? clone(extra.context) : (typeof current.analysisContext === 'function' ? clone(current.analysisContext()) : { identity: context?.contextIdentity, position: context?.cursor ?? data.lastStep });
      const captured = fingerprint(), seatLabels = current.seatLabels.slice();
      const capturedPosition = { round: data.game?.round, honba: data.game?.honba, lastStep: data.lastStep,
        turn: data.game?.turnProgress?.status === 'known' ? data.game.turnProgress.bySeat[data.selfSeat] : null,
        source: context?.mode, cursor: context?.cursor, selfSeat: data.selfSeat, hand: data.selfHand?.slice() || [] };
      pendingCapture = { id, generation: lifecycle, live: context?.mode === 'live', external, healthRevision: context?.health?.revision || 0, captured, data, capturedContext, requestedTask, automatic, actualProvider, seatLabels, capturedPosition };
      pendingFingerprint = automatic ? captured : ''; pendingAutomatic = automatic; busy = true;
      if (automatic) failure = ''; else globalFailure = '';
      modelFailureExpanded[automatic ? 'automatic' : 'global'] = false;
      delete modelFailures[automatic ? 'automatic' : 'global'];
      if (automatic && external && !isLocalEngineOnly()) { autoCalls++; lastModelAt = Date.now(); }
      repaint?.();
      const response = external ? await send({ type: 'model:analyze', provider, task: requestedTask, snapshot: data, ...extra, lane: automatic ? 'live' : 'manual-review', context: capturedContext, engineEnabled: useEngine, clientRunId: String(id) }) : localResponse(data, requestedTask);
      if (id !== requestId) return;
      if (!response?.ok) {
        if (typeof response?.rawModelResult?.content === 'string') {
          modelFailures[automatic ? 'automatic' : 'global'] = { ...response.rawModelResult, error: response.error, validation: response.validation };
        }
        throw new Error(response?.error || '分析失败，请重试。');
      }
      // A combined backend request may supply extra sections; display only enabled help.
      if (automatic) {
        if (!preferences.danger) response.result.danger = [];
        if (!preferences.efficiency) { response.result.efficiency = []; if (response.localAnalysis) delete response.localAnalysis.efficiency; }
        if (!preferences.strategy && task === 'combined') response.result.decision = localResponse(data).result.decision;
        if (actualProvider === 'local' && !preferences.efficiency) response.result.decision = { action: 'unknown', tile: null, reasons: [preferences.strategy ? '综合攻守解释需要模型；本地仅提供已开启的确定性依据。' : '本地仅提供危险牌依据，不生成弃牌建议。'] };
        focusTile = null; focusExpanded = false;
      }
      const completed = { ...response, actualProvider, seatLabels, positionPhase: data.phase, fingerprint: captured, time: new Date().toLocaleTimeString('zh-CN'), position: capturedPosition };
      if (external) recordUsage(response);
      latestCommittedId = id;
      if (automatic) result = completed; else globalResult = completed;
      busy = false; pendingFingerprint = '';
      repaint?.();
      await saveDecision(data, capturedContext, requestedTask, completed, id, lifecycle, automatic);
    } catch (e) { if (id === requestId) { if (automatic) failure = e.message; else globalFailure = e.message; } }
    finally { if (id === requestId) { busy = false; pendingFingerprint = ''; repaint?.(); } }
  }
  function liveAnalysisReady() {
    try { return context?.mode !== 'live' || (context?.health?.state !== 'uncertain' && context?.health?.state !== 'recovering' && snapshot().complete === true); } catch (_) { return false; }
  }
  function scheduleAnalysis(data) {
    if (autoTimer !== null) clearTimeout(autoTimer); autoTimer = null;
    if (!preferencesLoaded || !preferences.automatic || busy || !hasFeatures() || context?.mode !== 'live' || current.phase !== 'playing' || !data || !liveAnalysisReady()) return;
    const local = MJAnalysis.prepare(data, 'combined').data.localAnalysis.efficiency;
    if (!Number.isInteger(data.selfSeat) || data.game?.recentActor !== data.selfSeat || !local?.canDiscard) return;
    const key = fingerprint(); if (lastAutoKey === key) return;
    const external = usesModel(data);
    const rateLimited = external && !isLocalEngineOnly();
    if (external && (!enabled || !available)) return;
    if (rateLimited && autoCalls >= preferences.limit) return;
    const intervalMs = rateLimited && preferences.interval > 0 ? preferences.interval * 1000 : 0;
    const delay = rateLimited ? Math.max(350, intervalMs ? intervalMs - (Date.now() - lastModelAt) : 0) : 100;
    autoTimer = setTimeout(() => { autoTimer = null; if (key !== fingerprint()) return; lastAutoKey = key; runAnalysis(true); }, delay);
  }
  let officialReport = null, officialError = '', officialShare = '', officialRed = true;
  let workflow = 'llm', pendingCapture = null;
  let task = 'combined', enabled = false, busy = false, result = null, failure = '', preview = false, provider = 'chat';
  let pendingAutomatic = false, globalResult = null, globalFailure = '', questionDraft = '';
  let modelFailures = {}, modelFailureExpanded = {};
  let focusTile = null, hooks = {}, detailsState = {}, current, context, repaint, requestId = 0, lifecycle = 0, statusRequestId = 0, connected = false;
  let focusExpanded = false, focusResizeObserver = null;
  let decisionReasonsCollapsed = false, globalReasonsCollapsed = false;
  let interruptedRound = null;
  const isContextInvalidated = error => !ext?.runtime?.id || /Extension context invalidated|Receiving end does not exist/i.test(String(error?.message || error || ''));
  const send = message => {
    if (!ext?.runtime?.id || typeof ext.runtime.sendMessage !== 'function') {
      return Promise.reject(new Error('Extension context invalidated.'));
    }
    try {
      return Promise.resolve(ext.runtime.sendMessage(message));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  function reportConnectionError(message) {
    connectionError = String(message || '').trim();
    repaint?.();
  }
  function openModelSettings(targetProvider = null) {
    settingsError = '';
    connectionError = '';
    const message = targetProvider === 'chat' || targetProvider === 'mjai'
      ? { type: 'model:settings', provider: targetProvider }
      : { type: 'model:settings' };
    send(message).then(response => {
      if (response && response.ok === false) {
        connectionError = response.error || '无法打开模型配置页，请刷新游戏页面后重试。';
        repaint?.();
      }
    }).catch(error => {
      connectionError = isContextInvalidated(error)
        ? '扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。'
        : '无法打开模型配置页，请刷新游戏页面后重试。';
      repaint?.();
    });
  }
  async function switchModelMode(targetProvider, { workflow: targetWorkflow = null, enableUseModel = false } = {}) {
    const currentMjaiWorkflow = workflow === 'mortal-explain' ? 'mortal-explain' : 'engine';
    const unchanged = targetProvider === provider && (!targetWorkflow || targetWorkflow === currentMjaiWorkflow) && !enableUseModel;
    if (!available || modeSwitchBusy || !['chat', 'mjai'].includes(targetProvider) || unchanged) return;
    const generation = lifecycle;
    modeSwitchBusy = true;
    modeNotice = '';
    connectionError = '';
    repaint?.();
    try {
      const response = await send({ type: 'model:switch-mode', provider: targetProvider, ...(targetWorkflow ? { workflow: targetWorkflow } : {}) });
      if (generation !== lifecycle) return;
      if (response?.modes) modeStatus = response.modes;
      if (!response?.ok) {
        modelPromptNeeded = true;
        modelPromptMessage = response?.error || (targetProvider === 'mjai'
          ? (targetWorkflow === 'mortal-explain' ? '「Mortal + LLM」需先配置本地 Mortal 与大模型 API' : '请先点这里配置本地 Mortal')
          : '请先点这里配置大模型 API');
        modelPromptTab = response?.settingsTab || targetProvider;
        return;
      }
      cancelWork();
      provider = response.provider === 'mjai' ? 'mjai' : 'chat';
      workflow = response.workflow || (provider === 'mjai' ? 'engine' : 'llm');
      if (typeof response.model === 'string') activeModelName = response.model;
      if (typeof response.chatModel === 'string' && response.chatModel) chatModelName = response.chatModel;
      else if (provider === 'chat' && activeModelName) chatModelName = activeModelName;
      if (Array.isArray(response.availableModels)) availableModels = response.availableModels;
      enabled = response.enabled !== false;
      result = null; globalResult = null; failure = ''; globalFailure = '';
      modelFailures = {}; modelFailureExpanded = {};
      preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
      lastAutoKey = '';
      modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null;
      lastSelfModeSwitchAt = Date.now();
      hooks.onHints?.(null);
      const prefPatch = {};
      if (enableUseModel && !preferences.useModel) prefPatch.useModel = true;
      if (provider === 'mjai' && !preferences.strategy) {
        prefPatch.strategy = true;
        modeNotice = '已自动开启「攻守建议」以配合本地 Mortal。';
      }
      if (Object.keys(prefPatch).length) {
        preferences = { ...preferences, ...prefPatch };
        task = selectedTask();
        savePreferences();
      }
    } catch (error) {
      if (generation !== lifecycle) return;
      connectionError = isContextInvalidated(error)
        ? '扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。'
        : '切换分析模式失败，请刷新游戏页面后重试。';
    } finally {
      if (generation === lifecycle) {
        modeSwitchBusy = false;
        repaint?.();
      }
    }
  }
  async function fetchAvailableModels() {
    if (!available || modelListBusy) return;
    const generation = lifecycle;
    modelListBusy = true;
    modeNotice = '';
    connectionError = '';
    repaint?.();
    try {
      const response = await send({ type: 'model:list-models' });
      if (generation !== lifecycle) return;
      if (!response?.ok) {
        if (response?.settingsTab) {
          modelPromptNeeded = true;
          modelPromptMessage = response.error || '请先点这里配置大模型 API';
          modelPromptTab = response.settingsTab;
        } else {
          modeNotice = response?.error || '获取模型列表失败，请检查模型配置。';
        }
        return;
      }
      availableModels = Array.isArray(response.models) ? response.models : [];
      modeNotice = availableModels.length ? `已获取 ${availableModels.length} 个可用模型。` : '接口未返回可用模型列表。';
    } catch (error) {
      if (generation !== lifecycle) return;
      connectionError = isContextInvalidated(error)
        ? '扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。'
        : '获取模型列表失败，请稍后重试。';
    } finally {
      if (generation === lifecycle) {
        modelListBusy = false;
        repaint?.();
      }
    }
  }
  async function switchChatModel(nextModel) {
    const trimmed = String(nextModel || '').trim();
    if (!available || modeSwitchBusy || !trimmed || trimmed === currentChatModelName()) return;
    const generation = lifecycle;
    modeSwitchBusy = true;
    modeNotice = '';
    connectionError = '';
    repaint?.();
    try {
      const response = await send({ type: 'model:switch-model', model: trimmed });
      if (generation !== lifecycle) return;
      if (!response?.ok) {
        if (response?.settingsTab) {
          modelPromptNeeded = true;
          modelPromptMessage = response.error || '请先点这里配置大模型 API';
          modelPromptTab = response.settingsTab;
        } else {
          modeNotice = response?.error || '切换模型失败，请重试。';
        }
        return;
      }
      cancelWork();
      chatModelName = response.chatModel || trimmed;
      if (provider === 'chat') activeModelName = chatModelName;
      if (Array.isArray(response.availableModels)) availableModels = response.availableModels;
      result = null; globalResult = null; failure = ''; globalFailure = '';
      modelFailures = {}; modelFailureExpanded = {};
      preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
      lastAutoKey = '';
      lastSelfModeSwitchAt = Date.now();
      hooks.onHints?.(null);
    } catch (error) {
      if (generation !== lifecycle) return;
      connectionError = isContextInvalidated(error)
        ? '扩展已重新加载，当前页面连接失效，请刷新游戏页面后再点击。'
        : '切换模型失败，请刷新游戏页面后重试。';
    } finally {
      if (generation === lifecycle) {
        modeSwitchBusy = false;
        repaint?.();
      }
    }
  }
  const currentChatModelName = (fallbackResponse = null) => {
    const active = String(chatModelName || (provider === 'chat' ? activeModelName : '') || '').trim();
    if (active) return active;
    if (!fallbackResponse || fallbackResponse.actualProvider === 'local') return '';
    return String(fallbackResponse.explanation?.model || fallbackResponse.model || '').trim();
  };
  const isLlmModelSwitchable = () => available && enabled && preferences.useModel && (provider === 'chat' || workflow === 'mortal-explain');
  function modelBarHtml() {
    if (!isLlmModelSwitchable()) return '';
    const selected = currentChatModelName();
    const items = [];
    const seen = new Set();
    const pushItem = (value, label = '') => {
      const v = String(value || '').trim();
      if (!v || seen.has(v)) return;
      seen.add(v);
      items.push({ id: v, label: label && label !== v ? `${v} (${label})` : v });
    };
    const inList = availableModels.some(item => item?.id === selected);
    if (selected && !inList) pushItem(selected);
    for (const item of availableModels) pushItem(item?.id, item?.name);
    const refreshTitle = modelListBusy ? '正在获取模型列表…' : availableModels.length ? '刷新可用模型列表' : '获取可用模型列表';
    return `<div class="analysis-model-bar" role="group" aria-label="模型切换"><select id="model-quick-select" class="analysis-model-switcher" aria-label="切换模型" title="${escape(selected || '当前模型')}" ${modeSwitchBusy || modelListBusy ? 'disabled' : ''}>${items.length ? items.map(item => `<option value="${escape(item.id)}" ${item.id === selected ? 'selected' : ''}>${escape(item.id)}</option>`).join('') : '<option value="" selected>未设置模型</option>'}</select><button type="button" id="model-list-refresh" class="analysis-model-refresh${modelListBusy ? ' is-busy' : ''}" title="${refreshTitle}" aria-label="${refreshTitle}" ${modeSwitchBusy || modelListBusy ? 'disabled' : ''}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg></button></div>`;
  }
  function wireQuickModelSelect(select) {
    if (!select) return;
    const currentValue = select.value;
    select.onchange = e => {
      if (!e.isTrusted) return;
      const next = e.target.value;
      if (next && next !== currentChatModelName()) {
        e.target.value = currentValue;
        return switchChatModel(next);
      }
    };
  }
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const canFallbackToChat = message => !!message && available && preferences.useModel && provider === 'mjai' && modeStatus?.chat?.ready === true;
  function failureHtml(message, scope) {
    if (!message) return '';
    const diagnostic = modelFailures[scope];
    const inspectable = diagnostic?.error === message;
    const expanded = inspectable && modelFailureExpanded[scope];
    const fallbackBtn = canFallbackToChat(message) ? ` <button type="button" id="model-fallback-chat-${scope}" class="analysis-inline-action" ${modeSwitchBusy ? 'disabled' : ''}>切回纯 LLM</button>` : '';
    return `<p class="warn" role="status">${escape(message)}${inspectable ? ` <button id="model-failure-${scope}" aria-expanded="${!!expanded}" aria-controls="model-raw-${scope}">${expanded ? '收起' : '查看'}</button>` : ''}${fallbackBtn}</p>${expanded ? `<div id="model-raw-${scope}"><p class="analysis-meta muted">${escape(diagnostic.model)} · ${escape(diagnostic.capturedAt)}${diagnostic.validation ? ` · ${escape(diagnostic.validation.path)} · ${escape(diagnostic.validation.code)}` : ''}${diagnostic.finishReason ? ` · ${escape(diagnostic.finishReason)}` : ''}</p>${diagnostic.truncated ? '<p class="muted">仅保留原文前 32000 字符。</p>' : ''}<pre tabindex="0" aria-label="模型失败原始结果">${escape(diagnostic.content)}</pre></div>` : ''}`;
  }
  const tileBase = available ? ext.runtime.getURL('tiles/') : new URL('tiles/', document.currentScript?.src || new URL('../extension/analysis-panel.js', location.href)).href;
  const styleUrl = available ? ext.runtime.getURL('analysis-panel.css') : new URL('analysis-panel.css', document.currentScript?.src || new URL('../extension/analysis-panel.js', location.href)).href;
  const rendered = new WeakMap();
  const face = t => /^(?:[0-9][mps]|[1-7]z)$/.test(t) ? `<img class="analysis-tile" src="${escape(tileBase + t + '.svg')}" alt="${escape(MJSnapshotContract.label(t))}" title="${escape(MJSnapshotContract.label(t))}">` : escape(t);
  const joinReasons = values => (values || []).map(value => String(value ?? '').trim().replace(/[；;]+$/u, '')).filter(Boolean)
    .reduce((text, value) => text ? text + (/[。！？!?.…][”’」』）)]?$/u.test(text) ? ' ' : '；') + value : value, '');
  const reasons = values => escape(joinReasons(values)).replace(/\r\n?|\n/g, '<br>');
  function normalizeReasonItems(values) {
    const items = [];
    for (const raw of values || []) {
      const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim().replace(/[；;]+$/u, '');
      if (!text) continue;
      for (const block of text.split(/\n{2,}/).map(part => part.trim()).filter(Boolean)) {
        if (!block.includes('\n') && block.length > 100) {
          const sentences = block.match(/[^。！？]+[。！？][”’」』）)]?|[^。！？]+$/gu)?.map(s => s.trim()).filter(Boolean) || [block];
          if (sentences.length > 1) {
            items.push(...sentences);
            continue;
          }
        }
        items.push(block);
      }
    }
    return items;
  }
  const stripLeadingBullet = text => text.replace(/^[-•·▪◦*]\s+/u, '');
  const formatLines = text => escape(String(text ?? '').replace(/\r\n?/g, '\n').trim()).replace(/\n/g, '<br>');
  const isBoilerplateLimitation = text => {
    const s = String(text ?? '').trim();
    if (!s) return true;
    return /(?:未见枚数上界|并非牌山剩余枚数|后续可达性|现物仅表示当前快照|筋仅参考两面|壁仅限制部分顺子|风险依据只覆盖现物|不代表绝对安全|未出现这些依据不等于安全|不核验役种|不等于已确认可以和牌|宝牌不能单独成役|未授权对手暗牌|推断对手手牌|引擎策略分值不是放铳概率|此结果仅供参考|不会自动执行动作|荣和\/自摸需同一步)/.test(s);
  };
  const filterActionableLimitations = values => normalizeReasonItems(values).filter(item => !isBoilerplateLimitation(item));
  function reasonsBlockHtml(values, fallback = '', listOnly = false) {
    const items = normalizeReasonItems(values);
    if (!items.length) return fallback ? `<div class="analysis-reasons"><p class="analysis-reason-lead">${formatLines(fallback)}</p></div>` : '';
    if (listOnly) return `<ul class="analysis-reason-list">${items.map(item => `<li>${formatLines(stripLeadingBullet(item))}</li>`).join('')}</ul>`;
    const [lead, ...rest] = items;
    return `<div class="analysis-reasons"><p class="analysis-reason-lead">${formatLines(lead)}</p>${rest.length ? `<ul class="analysis-reason-list">${rest.map(item => `<li>${formatLines(stripLeadingBullet(item))}</li>`).join('')}</ul>` : ''}</div>`;
  }
  const actionNames = { attack: '进攻', defend: '防守', fold: '弃和', unknown: '暂无法判断' };
  const riskNames = { safe: '对该家现物', low: '较低', medium: '中等', high: '较高', unknown: '未知' };
  const decisionLabel = response => response?.actualProvider === 'local' ? '本地分析' : response?.engine?.action?.type === 'hora' ? (response.engine.action.actor === response.engine.action.target ? '自摸' : '荣和') : ({ dahai: '弃牌', reach: '立直意向', none: '跳过响应', chi: '吃', pon: '碰', daiminkan: '大明杠', ankan: '暗杠', kakan: '加杠', nukidora: '拔北' })[response?.engine?.action?.type] || actionNames[response?.result?.decision?.action] || '暂无法判断';
  const decisionHeading = response => escape(decisionLabel(response)) + (response?.result?.decision?.tile ? ' · 建议打' : '');
  function engineActionHtml(response) {
    const e = response?.engine, a = e?.action;
    if (!a) return '';
    const tile = value => face((/^5[mps]r$/.test(value) ? '0' + value[1] : ({ E: '1z', S: '2z', W: '3z', N: '4z', P: '5z', F: '6z', C: '7z' })[value]) || value);
    const seat = value => escape(response.seatLabels?.[value] || ('座位 ' + value));
    const phase = { draw: '摸牌后决策', response: '他家弃牌响应', 'post-call-discard': '鸣牌后弃牌', 'reach-discard': '立直宣言弃牌', 'kan-response': '抢杠/抢北响应' }[e.phase];
    const details = [];
    if (phase) details.push(escape(phase));
    if (['chi', 'pon', 'daiminkan'].includes(a.type)) details.push(`鸣牌来源：${seat(a.target)}；鸣牌：${tile(a.pai)}`);
    if (a.type === 'kakan') details.push(`加杠牌：${tile(a.pai)}`);
    if (a.consumed?.length) details.push(`手牌用牌：${a.consumed.map(tile).join(' ')}`);
    if (a.type === 'hora') details.push(`${a.actor === a.target ? '自摸和牌' : '荣和来源：' + seat(a.target)}；和牌张：${tile(a.pai)}`);
    if (a.type === 'nukidora') details.push('拔北后等待岭上补牌；此动作不是弃牌建议。');
    if (['daiminkan', 'ankan', 'kakan'].includes(a.type)) details.push('杠后等待补牌；此动作不是弃牌建议。');
    if (a.type === 'reach') details.push(e.followUp?.type === 'dahai' ? `已验证立直配套弃牌：${tile(e.followUp.pai)}` : '尚无已验证的立直配套弃牌，请勿据此选择弃牌。');
    return details.length ? `<div class="analysis-engine-action" aria-label="专业引擎动作详情">${details.map(detail => `<p class="muted">${detail}</p>`).join('')}</div>` : '';
  }
  function extractCandidates(response) {
    const r = response?.result;
    if (!r) return { candidates: [], keyCandidates: [], hiddenCount: 0, hasFilteredOpponents: false };
    const shortSeat = seat => String(response.seatLabels?.[seat] || ('座位 ' + seat)).replace(/\s*·\s*座位\s*\d+$/, '').trim();
    const isNegativeRef = text => /(?:无|没有|暂无|未见|无法)[^。；;]*(?:筋|壁|现物|依据)/.test(text);
    const classifyOpponent = o => {
      const seat = shortSeat(o.seat);
      const joined = joinReasons(o.reasons);
      if (o.level === 'high') return { kind: 'high', priority: 5, tag: `⚠ ${seat}高危`, detail: joined ? `${seat}高危：${joined}` : '' };
      if (o.level === 'medium') return { kind: 'medium', priority: 4, tag: `⚠ ${seat}中危`, detail: joined ? `${seat}中危：${joined}` : '' };
      if (o.level === 'safe') return { kind: 'safe', priority: 3, tag: `✓ ${seat}现物`, detail: joined ? `${seat}现物：${joined}` : '' };
      if (o.level === 'low') return { kind: 'safe', priority: 2, tag: `${seat}低危`, detail: joined ? `${seat}低危：${joined}` : '' };
      if (joined && !isNegativeRef(joined)) {
        if (/筋/.test(joined)) return { kind: 'hint', priority: 1, tag: `${seat}筋参考`, detail: `${seat}：${joined}` };
        if (/壁/.test(joined)) return { kind: 'hint', priority: 1, tag: `${seat}壁参考`, detail: `${seat}：${joined}` };
      }
      return null;
    };
    const effByTile = new Map();
    for (const entry of r.efficiency || []) {
      if (!entry?.tile) continue;
      effByTile.set(entry.tile, [...(effByTile.get(entry.tile) || []), ...(entry.reasons || [])]);
    }
    const dangerByTile = new Map();
    for (const entry of r.danger || []) {
      if (entry?.tile && !dangerByTile.has(entry.tile)) dangerByTile.set(entry.tile, entry);
    }
    const orderedTiles = [...new Set([r.decision?.tile, ...(r.efficiency || []).map(e => e.tile), ...(r.danger || []).map(d => d.tile)].filter(Boolean))];
    const candidates = orderedTiles.map((tile, order) => {
      const isRecommended = tile === r.decision?.tile;
      const effReasons = effByTile.get(tile) || [];
      const dangerEntry = dangerByTile.get(tile);
      const signals = (dangerEntry?.opponents || []).map(classifyOpponent).filter(Boolean).sort((a, b) => b.priority - a.priority);
      const hasHigh = signals.some(s => s.kind === 'high' || s.kind === 'medium');
      const hasSafe = signals.some(s => s.kind === 'safe');
      const score = (isRecommended ? 1000 : 0) + (hasHigh ? 40 : 0) + (effReasons.length ? 30 : 0) + (hasSafe ? 25 : 0) + (signals.length ? 10 : 0);
      return { tile, order, isRecommended, effReasons, dangerEntry, signals, score, meaningful: isRecommended || effReasons.length > 0 || signals.length > 0 };
    }).sort((a, b) => b.score - a.score || a.order - b.order);
    const keyCandidates = candidates.filter(item => item.meaningful).slice(0, 3);
    const hiddenCount = Math.max(0, candidates.length - keyCandidates.length);
    const hasFilteredOpponents = candidates.some(item => (item.dangerEntry?.opponents?.length || 0) > item.signals.length);
    return { candidates, keyCandidates, hiddenCount, hasFilteredOpponents };
  }
  function alternativeReasonHtml(response, alt) {
    const label = MJSnapshotContract.label(alt.tile);
    const badges = alt.signals.length
      ? alt.signals.map(s => `<span class="analysis-risk-pill is-${s.kind}">${escape(s.tag)}</span>`).join('')
      : (alt.dangerEntry ? '<span class="analysis-risk-pill is-neutral">无现物/高危依据</span>' : '');
    const items = [];
    const pushUnique = text => {
      const clean = String(text ?? '').trim();
      if (clean && !items.includes(clean)) items.push(clean);
    };
    for (const text of alt.effReasons) pushUnique(text);
    const decisionMention = (response.result?.decision?.reasons || []).filter(text => {
      const s = String(text || '');
      return s.includes(alt.tile) || (label && label.length > 1 && s.includes(label));
    });
    for (const text of decisionMention) pushUnique(text);
    for (const s of alt.signals) {
      if ((s.kind === 'high' || s.kind === 'medium') && s.detail) pushUnique(s.detail);
    }
    if (!items.length) {
      for (const s of alt.signals) {
        if (s.detail) pushUnique(s.detail);
      }
    }
    return `<div class="analysis-reasons analysis-alt-reasons"><div class="analysis-alt-head"><span class="analysis-evidence-role">备选 · 打${escape(label)}</span><div class="analysis-evidence-tags">${badges}</div></div>${reasonsBlockHtml(items, '暂无该备选牌的额外说明。', false)}</div>`;
  }
  function resultHtml(response, { includeDecision = true, includeExplanation = true, rawSnapshot = null } = {}) {
    const r = response.result;
    if (!r) return '';
    const { candidates, keyCandidates, hiddenCount, hasFilteredOpponents } = extractCandidates(response);
    const candidateCardHtml = item => {
      const roleTag = `<span class="analysis-evidence-role${item.isRecommended ? ' is-recommended' : ''}">${item.isRecommended ? '推荐' : '备选'}</span>`;
      const badges = item.signals.length
        ? item.signals.map(s => `<span class="analysis-risk-pill is-${s.kind}">${escape(s.tag)}</span>`).join('')
        : (item.dangerEntry ? '<span class="analysis-risk-pill is-neutral">无现物/高危依据</span>' : '');
      const notes = [
        ...item.effReasons.map(text => `<p class="analysis-evidence-text">${reasons([text])}</p>`),
        ...item.signals.filter(s => (s.kind === 'high' || s.kind === 'medium') && s.detail).map(s => `<p class="analysis-evidence-text is-risk">${escape(s.detail)}</p>`)
      ].join('');
      return `<div class="analysis-evidence-card${item.isRecommended ? ' is-recommended' : ''}"><div class="analysis-evidence-head">${face(item.tile)}${roleTag}<div class="analysis-evidence-tags">${badges}</div></div>${notes}</div>`;
    };
    const keySectionHtml = keyCandidates.length
      ? `<div class="analysis-evidence-list" aria-label="关键候选依据">${keyCandidates.map(candidateCardHtml).join('')}</div>`
      : '';
    const fullDangerHtml = (r.danger || []).length
      ? `<h4>全部逐对手明细</h4>${r.danger.map(d => `<div class="analysis-card">${face(d.tile)}${d.opponents.map(o => `<p>${escape(response.seatLabels?.[o.seat] || ('座位 ' + o.seat))} · ${escape(riskNames[o.level])}：${reasons(o.reasons)}</p>`).join('')}</div>`).join('')}`
      : '';
    const fullEffHtml = hiddenCount && (r.efficiency || []).length
      ? `<h4>全部牌效率说明</h4>${r.efficiency.map(e => `<div class="analysis-card">${face(e.tile)} ${reasons(e.reasons)}</div>`).join('')}`
      : '';
    const traceHtml = response.trace
      ? `<details data-section="trace"><summary>Agent 运行记录</summary><ol>${response.trace.events.map(event => `<li>${escape(event.tool)} · ${escape(event.status)} · ${escape(event.elapsedMs)} ms</li>`).join('')}</ol>${response.runtime ? `<p>${escape(response.runtime.name)} · ${escape(response.runtime.turns)} 次模型请求 · ${escape(response.runtime.toolCalls)} 次工具调用</p>` : ''}</details>`
      : '';
    const rawJsonHtml = rawSnapshot
      ? `<details class="discussion-raw-snapshot"><summary>原始局面 JSON</summary><pre>${escape(JSON.stringify(rawSnapshot, null, 2))}</pre></details>`
      : '';
    const extraBlocks = `${hiddenCount || hasFilteredOpponents ? `${fullDangerHtml}${fullEffHtml}` : ''}${traceHtml}${rawJsonHtml}`;
    const moreLabel = hiddenCount
      ? `查看全部 ${candidates.length} 张候选与调试信息`
      : '查看完整明细与调试信息';
    const moreHtml = extraBlocks
      ? `<details class="analysis-evidence-more"><summary>${moreLabel}</summary>${extraBlocks}</details>`
      : '';
    const decisionBlock = includeDecision
      ? `<h4>建议</h4><div class="analysis-result-decision"><div class="analysis-result-decision-head"><strong>${decisionHeading(response)}</strong>${r.decision.tile ? face(r.decision.tile) : ''}</div>${reasonsBlockHtml(r.decision.reasons)}</div>${engineActionHtml(response)}`
      : '';
    const actionableLimitations = filterActionableLimitations(r.limitations);
    return `${includeExplanation ? explanationHtml(response) : ''}${keySectionHtml}${decisionBlock}
      ${actionableLimitations.length ? `<p class="warn analysis-evidence-limit">${reasons(actionableLimitations)}</p>` : ''}
      ${response.usage ? usageHtml(response) : ''}${moreHtml}`;
  }
  function usageHtml(response) {
    const u = response.usage, show = v => Number.isFinite(v) ? escape(v) : '未知';
    const hitRate = Number.isFinite(u.inputTokens) && u.inputTokens > 0 && Number.isFinite(u.cacheReadTokens)
      ? Math.min(100, Math.round((u.cacheReadTokens / u.inputTokens) * 1000) / 10)
      : null;
    const costUnit = formatCurrencyUnit(response.cost?.currency);
    const costText = Number.isFinite(response.cost?.totalCost)
      ? (costUnit === '元' ? `${escape(response.cost.totalCost.toFixed(6))} 元` : `${escape(costUnit)} ${escape(response.cost.totalCost.toFixed(6))}`)
      : Number.isFinite(response.cost?.approxTotalCost)
        ? (costUnit === '元' ? `≤ ${escape(response.cost.approxTotalCost.toFixed(6))} 元（按输入价估算）` : `≤ ${escape(costUnit)} ${escape(response.cost.approxTotalCost.toFixed(6))}（按输入价估算）`)
        : '未知（需接口返回用量并配置价格）';
    return `<details data-section="usage"><summary>用量与费用</summary><p class="muted">${response.contextMode === 'round' ? '小局上下文' : '当前快照'} · ${show(response.calls)} 次请求 · ${show(response.elapsedMs)} ms</p><p>输入 ${show(u.inputTokens)} · 缓存读取 ${show(u.cacheReadTokens)}${hitRate !== null ? `（命中 ${escape(hitRate)}%）` : ''} · 缓存写入 ${show(u.cacheWriteTokens)} · 输出 ${show(u.outputTokens)} · 思考 ${show(u.reasoningTokens)}</p><p>估算费用：${costText}</p></details>`;
  }
  function usageRingHtml(currentModeValue) {
    const totalTokens = sessionUsage.inputTokens + sessionUsage.outputTokens;
    const roundTokens = roundUsage.inputTokens + roundUsage.outputTokens;
    const cacheHit = sessionUsage.inputTokens > 0
      ? Math.min(100, Math.round((sessionUsage.cacheReadTokens / sessionUsage.inputTokens) * 1000) / 10)
      : null;
    const sessionCost = formatBucketCost(sessionUsage);
    const bal = balanceState.data;
    const dailyCostLimit = Number.isFinite(budgetStatus?.dailyCost) && budgetStatus.dailyCost > 0 ? budgetStatus.dailyCost : null;
    const dailyTokensLimit = Number.isFinite(budgetStatus?.dailyTokens) && budgetStatus.dailyTokens > 0 ? budgetStatus.dailyTokens : null;
    const lowBalanceThreshold = Number.isFinite(budgetStatus?.lowBalanceAlert) && budgetStatus.lowBalanceAlert > 0 ? budgetStatus.lowBalanceAlert : null;
    const todayCost = Number.isFinite(budgetStatus?.todayCost) ? budgetStatus.todayCost : 0;
    const todayTokens = Number.isFinite(budgetStatus?.todayTokens) ? budgetStatus.todayTokens : 0;
    const dailyCostRatio = dailyCostLimit !== null ? Math.min(100, Math.max(0, Math.round((todayCost / dailyCostLimit) * 100))) : null;
    const dailyTokenRatio = dailyTokensLimit !== null ? Math.min(100, Math.max(0, Math.round((todayTokens / dailyTokensLimit) * 100))) : null;
    const dailyBudgetRatio = dailyCostRatio !== null && dailyTokenRatio !== null
      ? Math.max(dailyCostRatio, dailyTokenRatio)
      : (dailyCostRatio !== null ? dailyCostRatio : dailyTokenRatio);
    const dailyBudgetExceeded = (dailyCostLimit !== null && todayCost >= dailyCostLimit) || (dailyTokensLimit !== null && todayTokens >= dailyTokensLimit);
    const isLowBalance = balanceState.status === 'ready' && !!bal && (
      bal.available === false ||
      (lowBalanceThreshold !== null && Number.isFinite(bal.totalBalance) && bal.totalBalance <= lowBalanceThreshold)
    );
    const openRouterRatio = bal?.provider === 'openrouter' && Number.isFinite(bal.limit) && bal.limit > 0 && Number.isFinite(bal.used)
      ? Math.min(100, Math.max(0, Math.round((bal.used / bal.limit) * 100)))
      : null;
    const autoLimitRatio = preferences.useModel && !isLocalEngineOnly() && preferences.automatic && Number.isFinite(preferences.limit) && preferences.limit > 0
      ? Math.min(100, Math.max(0, Math.round((autoCalls / preferences.limit) * 100)))
      : null;
    const tokenRatio = totalTokens > 0 ? Math.min(100, Math.max(4, Math.round((totalTokens / 128000) * 100))) : 0;
    const pct = dailyBudgetRatio !== null ? dailyBudgetRatio : openRouterRatio !== null ? openRouterRatio : autoLimitRatio !== null ? autoLimitRatio : tokenRatio;
    const isWarn = pct >= 80 || dailyBudgetExceeded || isLowBalance;
    const hasAlertBadge = dailyBudgetExceeded || isLowBalance;
    const radius = 8.5;
    const circumference = +(2 * Math.PI * radius).toFixed(2);
    const offset = +(circumference * (1 - pct / 100)).toFixed(2);
    const modeLabel = currentModeValue === 'local' ? '纯规则' : currentModeValue === 'mjai-engine' ? '本地 Mortal' : currentModeValue === 'mjai-explain' ? 'Mortal + LLM' : '纯 LLM';
    const headerModel = sessionUsage.lastModel || activeModelName || modeLabel;
    const headline = dailyBudgetExceeded
      ? '今日预算已达上限（自动分析已暂停）'
      : dailyBudgetRatio !== null
        ? `今日预算：${dailyBudgetRatio}% 已用（剩余 ${100 - dailyBudgetRatio}%）`
        : openRouterRatio !== null
          ? `${openRouterRatio}% 已用（剩余 ${100 - openRouterRatio}%）`
          : autoLimitRatio !== null && autoCalls > 0
            ? `本局自动 ${autoCalls}/${preferences.limit} 次（${autoLimitRatio}%）`
            : totalTokens > 0
              ? `本会话已用 ${formatCompactTokens(totalTokens)} tokens`
              : '本会话尚无模型调用';
    const budgetCur = formatCurrencyUnit(budgetStatus?.currency || '');
    const formatWan = n => (Math.round((n / 10000) * 100) / 100) + '万';
    const usageLines = [
      dailyCostLimit !== null ? `今日费用：${budgetCur === '元' ? `${todayCost.toFixed(4)} 元 / ${dailyCostLimit} 元` : `${budgetCur ? budgetCur + ' ' : ''}${todayCost.toFixed(4)} / ${dailyCostLimit}`}` : '',
      dailyTokensLimit !== null ? `今日 Token：${formatWan(todayTokens)} / ${formatWan(dailyTokensLimit)}` : '',
      totalTokens > 0
        ? `本会话：输入 ${formatCompactTokens(sessionUsage.inputTokens)} · 输出 ${formatCompactTokens(sessionUsage.outputTokens)}${cacheHit !== null ? ` · 缓存 ${cacheHit}%` : ''}`
        : (dailyBudgetRatio === null ? '触发一次模型分析后将自动累计 token 与费用' : ''),
      roundUsage.requests > 0
        ? `本小局：${roundUsage.requests} 次请求 · ${formatCompactTokens(roundTokens)} tokens`
        : (preferences.useModel && !isLocalEngineOnly() && preferences.automatic ? `本小局自动上限：${autoCalls} / ${preferences.limit} 次` : ''),
      sessionUsage.requests > 0 ? `本会话估算费用：${sessionCost || '未配置模型单价'}` : ''
    ].filter(Boolean);
    let balanceHtml = '';
    if (!available) {
      balanceHtml = '<p class="analysis-usage-note">离线预览不查询远程余额。</p>';
    } else if (!balanceProvider) {
      balanceHtml = '<p class="analysis-usage-note">当前供应商不支持通过普通 API Key 查余额，仅展示本地用量统计。</p>';
    } else if (balanceState.loading && !bal) {
      balanceHtml = `<p class="analysis-usage-note">正在查询 ${escape(balanceProvider.label)} 剩余额度…</p>`;
    } else if (balanceState.status === 'error' && !bal) {
      balanceHtml = `<p class="analysis-usage-warn">${escape(balanceState.error || '查询余额失败。')}</p>`;
    } else if (bal) {
      const balCurrency = bal.currency || (bal.provider === 'openrouter' ? 'USD' : 'CNY');
      if (bal.provider === 'openrouter') {
        const primary = Number.isFinite(bal.totalBalance)
          ? `${formatMoney(balCurrency, bal.totalBalance)}${Number.isFinite(bal.limit) ? ` / ${formatMoney(balCurrency, bal.limit)}` : ''}`
          : (Number.isFinite(bal.used) ? `已用 ${formatMoney(balCurrency, bal.used)}（未设上限）` : '未知');
        balanceHtml = `<div class="analysis-usage-balance-main"><span>${escape(bal.label)} 剩余额度</span><strong${isLowBalance ? ' class="is-warn"' : ''}>${escape(primary)}</strong></div>`
          + (Number.isFinite(bal.used) && Number.isFinite(bal.totalBalance) ? `<p class="analysis-usage-sub">Key 累计已用 ${escape(formatMoney(balCurrency, bal.used))}</p>` : '');
      } else {
        const primary = Number.isFinite(bal.totalBalance) ? formatMoney(balCurrency, bal.totalBalance) : '未知';
        const extras = [];
        if (Number.isFinite(bal.toppedUpBalance)) extras.push(`充值 ${bal.toppedUpBalance.toFixed(2)}`);
        if (Number.isFinite(bal.grantedBalance)) extras.push(`赠金 ${bal.grantedBalance.toFixed(2)}`);
        const otherCurrencies = Array.isArray(bal.balances)
          ? bal.balances.filter(item => item.currency !== bal.currency && Number.isFinite(item.totalBalance))
          : [];
        if (otherCurrencies.length) extras.push(...otherCurrencies.map(item => formatMoney(item.currency, item.totalBalance)));
        balanceHtml = `<div class="analysis-usage-balance-main"><span>${escape(bal.label)} 剩余余额</span><strong${isLowBalance ? ' class="is-warn"' : ''}>${escape(primary)}${bal.available === false ? '（不可用）' : ''}</strong></div>`
          + (extras.length ? `<p class="analysis-usage-sub">${escape(extras.join(' · '))}</p>` : '');
      }
      if (isLowBalance) {
        const alertText = bal.available === false
          ? '余额预警：当前账户余额不可用，请及时充值。'
          : `余额预警：剩余余额已低于阈值 ${formatMoney(balCurrency, lowBalanceThreshold)}。`;
        balanceHtml += `<p class="analysis-usage-warn">${escape(alertText)}</p>`;
      } else if (lowBalanceThreshold !== null) {
        balanceHtml += `<p class="analysis-usage-note">已设预警阈值：${escape(formatMoney(balCurrency, lowBalanceThreshold))}</p>`;
      }
      if (balanceState.error) balanceHtml += `<p class="analysis-usage-warn">${escape(balanceState.error)}</p>`;
    } else {
      balanceHtml = `<p class="analysis-usage-note">悬停或点击刷新查询 ${escape(balanceProvider.label)} 剩余额度${lowBalanceThreshold !== null ? `（预警阈值 ${escape(lowBalanceThreshold)}）` : ''}</p>`;
    }
    const triggerLabel = `用量与剩余额度：${headline}${isLowBalance ? ' · 余额预警' : ''}`;
    return `<span class="analysis-usage-wrap" id="model-usage-wrap">
      <button type="button" id="model-usage-trigger" class="analysis-usage-trigger${isWarn ? ' is-warn' : ''}" aria-label="${escape(triggerLabel)}" aria-describedby="model-usage-popover">
        <svg class="analysis-usage-ring" width="18" height="18" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
          <circle class="analysis-usage-track" cx="11" cy="11" r="${radius}" fill="none" stroke-width="2.4"/>
          <circle class="analysis-usage-arc" cx="11" cy="11" r="${radius}" fill="none" stroke-width="2.4" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" stroke-linecap="round" transform="rotate(-90 11 11)"/>
        </svg>
        ${hasAlertBadge ? '<span class="analysis-usage-badge" aria-hidden="true"></span>' : ''}
      </button>
      <div class="analysis-usage-popover" id="model-usage-popover" role="tooltip">
        <div class="analysis-usage-head">
          <span class="analysis-usage-title">${escape(headerModel)}</span>
          ${available && balanceProvider ? `<button type="button" id="model-balance-refresh" class="analysis-usage-refresh" ${balanceState.loading ? 'disabled' : ''}>${balanceState.loading ? '查询中…' : '刷新余额'}</button>` : ''}
        </div>
        <div class="analysis-usage-section">
          <strong class="analysis-usage-headline${dailyBudgetExceeded ? ' is-warn' : ''}">${escape(headline)}</strong>
          ${usageLines.map(line => `<p class="analysis-usage-sub">${escape(line)}</p>`).join('')}
        </div>
        <div class="analysis-usage-section analysis-usage-balance">${balanceHtml}</div>
      </div>
    </span>`;
  }
  function localHtml(local, phase) {
    const e = local?.efficiency;
    if (!e) return '';
    if (e.status !== 'available') return `<h4>本地牌效率</h4><p class="muted">${reasons(e.reasons)}</p>`;
    const entry = c => `<tr><td>${c.tile ? face(c.tile) : '当前手牌'}</td><td>${escape(c.shanten)}</td><td>${c.effectiveTiles.map(t => `${face(t.tile)} ${t.unseenUpperBound === 0 ? '已见耗尽' : '≤' + escape(t.unseenUpperBound)}`).join(' ') || '无'}</td><td>≤${escape(c.totalUnseenUpperBound)}</td></tr>`;
    return `<h4>本地牌效率计算</h4><p>${phase !== 'playing' ? '结算或历史局面的数学比较，不是当前出牌建议' : e.canDiscard ? '各候选弃牌后的比较' : '当前不提供弃牌建议；等待摸牌或确认立直摸牌。'} · ${e.shanten === -1 ? '和牌型' : escape(e.shanten) + ' 向听'}</p>
      ${e.reasons?.length ? `<p>${reasons(e.reasons)}</p>` : ''}
      <table><thead><tr><th>弃牌</th><th>向听</th><th>有效牌 / 未见上界</th><th>合计上界</th></tr></thead><tbody>${e.candidates.map(entry).join('')}${e.current ? entry(e.current) : ''}</tbody></table><p class="muted">未见枚数为上界，不代表牌山剩余枚数。${e.visibleTiles.partial ? '已见牌范围不完整。' : ''}</p>`;
  }
  function snapshot() { return current.snapshot(selection); }
  function engineRequest(requestedTask = task) {
    if (!selection.game || selection.rivers !== 'all' || !selection.hand) throw new Error('专业引擎需要授权对局信息、全部公开牌河及自家手牌。');
    if (typeof current.engineRequest !== 'function') throw new Error('当前输入不支持专业引擎事件，请重新加载扩展。');
    if (requestedTask !== 'combined') throw new Error('本地 mjai 仅支持综合决策，请开启攻守建议。');
    return current.engineRequest(selection);
  }
  let preparationKey = '', preparation = null, preparationError = '', preparationBusy = false;
  function requestPreparation(data) {
    const generation = lifecycle, taskAtRequest = 'combined', external = preferences.useModel, extra = { provider: external ? provider : 'local', ...(external && provider === 'mjai' ? { engineRequest: engineRequest(taskAtRequest) } : {}) }, key = JSON.stringify([taskAtRequest, data, extra]);
    if (key === preparationKey) return;
    preparationKey = key; preparation = null; preparationError = ''; preparationBusy = true;
    const pending = available && external ? send({ type: 'model:prepare', task: taskAtRequest, snapshot: data, ...extra }) : new Promise(resolve => setTimeout(() => {
      try { resolve({ ok: true, data: MJAnalysis.prepare(data, taskAtRequest).data }); } catch (e) { resolve({ ok: false, error: e.message }); }
    }, 0));
    pending.then(response => { if (key !== preparationKey || generation !== lifecycle) return;
      if (!response?.ok) preparationError = response?.error || '无法整理局面数据。'; else preparation = response.data;
    }).catch(e => { if (key === preparationKey && generation === lifecycle) preparationError = e.message; }).finally(() => { if (key === preparationKey && generation === lifecycle) { preparationBusy = false; repaint?.(); } });
  }
  function fingerprint() { try { return JSON.stringify({ provider, preferences, task, context, round: current.round, phase: current.phase, hand: current.selfHand, drawnTile: current.drawnTile, snapshot: snapshot() }); } catch (_) { return ''; } }
  async function refresh() {
    if (!available) return;
    const generation = lifecycle, id = ++statusRequestId;
    try { const status = await send({ type: 'model:status' });
      if (generation !== lifecycle || id !== statusRequestId) return;
      workflow = status?.workflow || 'llm';
      activeModelName = typeof status?.model === 'string' ? status.model : '';
      const nextProvider = status?.provider === 'mjai' ? 'mjai' : 'chat';
      chatModelName = typeof status?.chatModel === 'string' ? status.chatModel : (nextProvider === 'chat' ? activeModelName : chatModelName);
      if (Array.isArray(status?.availableModels)) availableModels = status.availableModels;
      const nextBalanceProvider = status?.balanceProvider && typeof status.balanceProvider === 'object' ? status.balanceProvider : null;
      if (nextBalanceProvider?.provider !== balanceProvider?.provider) resetBalanceState();
      balanceProvider = nextBalanceProvider;
      budgetStatus = status?.budgetStatus && typeof status.budgetStatus === 'object' ? { ...status.budgetStatus } : null;
      if (!usageBudgetDirty) syncUsageBudgetDraft();
      if (enabled !== !!status?.enabled || provider !== nextProvider) { result = null; preparationKey = ''; preparation = null; }
      if (!preferencesLoaded) { preferences = { ...defaults(), ...status?.preferences }; preferencesLoaded = true; task = selectedTask(); }
      provider = nextProvider;
      enabled = !!status?.enabled;
      if (status?.modes && typeof status.modes === 'object') modeStatus = status.modes;
      if (enabled && balanceProvider && Number.isFinite(budgetStatus?.lowBalanceAlert) && budgetStatus.lowBalanceAlert > 0 && balanceState.status === 'idle') {
        requestBalance(false);
      }
      if (enabled) {
        markOnboardingSeen();
        if (!modelPromptMessage || (modelPromptTab && modeStatus?.[modelPromptTab]?.ready === true)) {
          modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null;
        }
      }
      settingsError = ''; connectionError = ''; }
    catch (error) { if (generation !== lifecycle || id !== statusRequestId) return; enabled = false; preferencesLoaded = true; if (isContextInvalidated(error)) connectionError = '扩展已重新加载，当前页面连接失效，请刷新游戏页面。'; }
    repaint?.();
  }
  function configChanged(message, sender) {
    if (message?.type === 'model:stage' && sender?.id === ext.runtime.id && !sender.tab) {
      const capture = pendingCapture;
      if (!capture || message.clientRunId !== String(capture.id) || capture.id !== requestId || capture.generation !== lifecycle || !enabled || !preferences.useModel) return;
      const completed = { ...message.analysis, actualProvider: capture.actualProvider, seatLabels: capture.seatLabels, positionPhase: capture.data.phase,
        fingerprint: capture.captured, time: new Date().toLocaleTimeString('zh-CN'), position: capture.capturedPosition, discussionRecord: message.record };
      capture.recordId = message.record.id;
      latestCommittedId = capture.id;
      mergeDiscussion({ ...message.record, analysis: completed }); currentDiscussionId = message.record.id;
      if (capture.automatic) result = completed; else globalResult = completed;
      repaint?.(); return;
    }
    if (message?.type === 'model:mode-switched' && sender?.id === ext.runtime.id && !sender.tab) {
      if (modeSwitchBusy || (lastSelfModeSwitchAt && Date.now() - lastSelfModeSwitchAt < 500)) return;
      cancelWork(); result = null; globalResult = null; failure = ''; globalFailure = '';
      modelFailures = {}; modelFailureExpanded = {};
      settingsError = ''; connectionError = ''; modeNotice = '';
      modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null;
      resetBalanceState();
      lastAutoKey = ''; preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
      hooks.onHints?.(null);
      refresh(); repaint?.(); return;
    }
    if (message?.type !== 'model:config-changed' || sender?.id !== ext.runtime.id || sender.tab) return;
    lifecycle++; cancelWork(); result = null; failure = ''; settingsError = ''; connectionError = ''; modeNotice = '';
    modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null; modeSwitchBusy = false; lastSelfModeSwitchAt = 0;
    lastAutoKey = ''; preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
    officialReport = null; officialError = '';
    hooks.onHints?.(null); globalResult = null; discussionRecords = []; currentDiscussionId = null; selectedDecisionId = null; discussionLoaded = false; cardFocusTiles.clear();
    activeModelName = ''; chatModelName = ''; availableModels = []; modelListBusy = false; balanceProvider = null; budgetStatus = null; usageBudgetDirty = false; usageBudgetError = ''; usageBudgetSavedNote = ''; resetBalanceState();
    // Block requests using the previous configuration while status is refreshed.
    enabled = false;
    refresh(); repaint?.();
  }
  function connect() {
    if (!available) { preferencesLoaded = true; return; }
    if (connected) return;
    connected = true;
    ext.runtime.onMessage.addListener(configChanged);
    window.addEventListener('focus', refresh);
    refresh(); loadDiscussions();
  }
  function destroy() {
    cancelWork(); preferences = defaults(); preferencesLoaded = false; lastPosition = ''; lastAutoKey = ''; roundKey = ''; previousDiscards = 0; autoCalls = 0; lastModelAt = 0;
    hooks.onHints?.(null); hooks = {}; detailsState = {}; focusTile = null;
    focusExpanded = false; focusResizeObserver?.disconnect(); focusResizeObserver = null;
    decisionReasonsCollapsed = false; globalReasonsCollapsed = false;
    lifecycle++; requestId++; officialReport = null; officialError = ''; officialShare = '';
    if (available && connected) {
      ext.runtime.onMessage.removeListener(configChanged);
      window.removeEventListener('focus', refresh);
      if (busy) send({ type: 'model:cancel' }).catch(() => {});
    }
    connected = false; enabled = false; busy = false; result = null; failure = ''; settingsError = ''; connectionError = ''; preview = false; provider = 'chat'; workflow = 'llm'; interruptedRound = null;
    onboardingSeen = readOnboardingSeen(); modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null;
    modeStatus = null; modeNotice = ''; modeSwitchBusy = false; lastSelfModeSwitchAt = 0;
    activeModelName = ''; chatModelName = ''; availableModels = []; modelListBusy = false; balanceProvider = null; budgetStatus = null; usageBudgetDirty = false; usageBudgetSaving = false; usageBudgetError = ''; usageBudgetSavedNote = ''; usageBudgetDraft = { dailyCost: '', dailyTokensW: '', lowBalanceAlert: '' }; sessionUsage = emptyUsageBucket(); roundUsage = emptyUsageBucket(); resetBalanceState();
    globalResult = null; globalFailure = ''; pendingAutomatic = false; questionDraft = '';
    discussionRecords = []; currentDiscussionId = null; latestCommittedId = 0; discussionLoaded = false; discussionBusy = null; discussionError = ''; discussionDrafts.clear(); cardFocusTiles.clear(); historyOpen = false; matchHistoryOpen = false; selectedDecisionId = null;
    reviewOpen = false; reviewKey = ''; reviewError = '';
    reviewLimits = {}; reviewPlan = null;
    reviewWasEnded = false;
    modelFailures = {}; modelFailureExpanded = {};
    current = null; context = null; repaint = null;
    preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
    selection.game = true; selection.rivers = 'all'; selection.hand = true; task = 'combined';
  }
  function mount(container, analysisView, position, render, nextHooks = {}) {
    let content = container.querySelector('[data-analysis-content]');
    if (!content) {
      container.innerHTML = `<link rel="stylesheet" href="${escape(styleUrl)}"><div data-analysis-content></div>`;
      content = container.querySelector('[data-analysis-content]');
    }
    container = content;
    const activeInput = container.getRootNode?.().activeElement || document.activeElement;
    const inputState = activeInput?.id?.startsWith('discussion-question-') ? { id: activeInput.id, start: activeInput.selectionStart, end: activeInput.selectionEnd } : null;
    const oldScroll = container.querySelector?.('.analysis')?.scrollTop || 0;
    for (const detail of container.querySelectorAll?.('details[data-section]') || []) detailsState[detail.dataset.section] = detail.open;
    if (hooks.onHints && hooks.onHints !== nextHooks.onHints) hooks.onHints(null);
    hooks = nextHooks;
    const sourceChanged = context && (context.mode !== position?.mode || context.replayRevision !== position?.replayRevision || JSON.stringify(context.historyView) !== JSON.stringify(position?.historyView));
    const cursorChanged = context && context.cursor !== position?.cursor;
    if (sourceChanged || cursorChanged) {
      if (!busy || pendingAutomatic) cancelWork();
      failure = ''; preparationKey = ''; preparation = null; preparationError = ''; preparationBusy = false;
      if (sourceChanged) { if (result) result.liveEligible = false; focusTile = null; focusExpanded = false; }
    }
    if (position?.mode === 'live') {
      if (reviewWasEnded && analysisView.matchEnded !== true) {
        reviewOpen = false; reviewKey = ''; reviewLimits = {}; reviewPlan = null;
        historyOpen = false; selectedDecisionId = null;
      }
      reviewWasEnded = analysisView.matchEnded === true;
    }
    const networkRound = JSON.stringify([position?.contextIdentity?.matchId, analysisView.round, analysisView.honba]);
    // Recovery rebuilds roundStartId and temporarily clears the round. Retain
    // the guidance until a ready position can be compared with the interrupted round.
    if (position?.mode !== 'live' || (position?.health?.state === 'ready' && interruptedRound !== null && interruptedRound !== networkRound)) interruptedRound = null;
    if (position?.mode === 'live' && position?.health?.state === 'uncertain') interruptedRound = networkRound;
    current = analysisView; context = { ...position }; repaint = render;
    connect();
    let selectedSnapshot = null;
    try { selectedSnapshot = snapshot(); } catch (_) {}
    const isOwnDiscardPosition = data => {
      if (!data || context?.mode !== 'live' || current.phase !== 'playing' || !Number.isInteger(data.selfSeat) || data.game?.recentActor !== data.selfSeat) return false;
      try { return MJAnalysis.prepare(data, 'combined').data.localAnalysis.efficiency?.canDiscard === true; } catch (_) { return false; }
    };
    const positionKey = fingerprint();
    const staleAutomaticSuperseded = !!(busy && pendingAutomatic && pendingFingerprint && pendingFingerprint !== positionKey && (
      isOwnDiscardPosition(selectedSnapshot) ||
      current.phase !== 'playing' ||
      JSON.stringify(pendingCapture?.capturedPosition?.round) !== JSON.stringify(current.round) ||
      (pendingCapture?.external && selectedSnapshot && !usesModel(selectedSnapshot))
    ));
    if (staleAutomaticSuperseded || (busy && (!liveAnalysisReady() ||
      (pendingCapture?.live && pendingCapture.healthRevision !== (context?.health?.revision || 0))))) cancelWork();
    if (lastPosition !== positionKey) { lastPosition = positionKey; if (autoTimer !== null) clearTimeout(autoTimer); autoTimer = null; }
    const stale = !!result && (result.fingerprint !== fingerprint() || !liveAnalysisReady());
    const live = context?.mode === 'live' && current.phase === 'playing';
    const hintHand = current.selfHand || selectedSnapshot?.selfHand;
    hooks.onHints?.(live && !selectedDecisionId && !stale && result?.liveEligible !== false && result?.result && Array.isArray(hintHand) && hintHand.length ? {
      hand: hintHand.slice(), drawnTile: current.drawnTile ?? selectedSnapshot?.selfDrawnTile ?? null, decision: result.result.decision,
      danger: result.result.danger, seatLabels: result.seatLabels.slice()
    } : null);
    let payload = '', error = '';
    try { const raw = snapshot(); if (preview) requestPreparation(raw); payload = preparation ? JSON.stringify(preparation, null, 2) : '正在整理当前局面数据…'; } catch (e) { error = e.message; }
    if (preview && preparationError) error = preparationError;
    const disclosure = (key, label, content) => `<details data-section="${key}" ${detailsState[key] ? 'open' : ''}><summary>${label}</summary>${content}</details>`;
    const activeDiscussion = activeDiscussionRecord();
    const savedAutomatic = !!result && discussionRecords.some(record => (result.savedRecordId && record.id === result.savedRecordId) || record.analysis.fingerprint === result.fingerprint);
    const savedGlobal = !!globalResult && discussionRecords.some(record => (globalResult.savedRecordId && record.id === globalResult.savedRecordId) || record.analysis.fingerprint === globalResult.fingerprint);
    const hasSavedCard = !!(activeDiscussion || savedAutomatic || savedGlobal);
    const r = savedAutomatic ? null : result?.result;
    const candidateTiles = [...new Set([...(r?.efficiency || []).map(e => e.tile), ...(r?.danger || []).map(d => d.tile)])].filter(t => t && t !== r?.decision?.tile).slice(0, 3);
    const hand = Array.isArray(current.selfHand) ? current.selfHand : [];
    const activeResult = live && !stale && !selectedDecisionId ? r : null;
    const kind = tile => String(tile).replace(/^0([mps])$/, '5$1');
    const drawnIndex = current.drawnTile ? hand.lastIndexOf(current.drawnTile) : -1;
    const handFace = (tile, index) => {
      const suggested = !!activeResult?.decision.tile && activeResult.decision.tile === tile;
      const dangerous = !!activeResult?.danger.some(d => kind(d.tile) === kind(tile) && d.opponents.some(o => o.level === 'high'));
      const label = [MJSnapshotContract.label(tile), index === drawnIndex ? '摸牌' : '', suggested ? '建议' : '', dangerous ? '高危' : ''].filter(Boolean).join(' · ');
      return `<span class="analysis-hand-tile${suggested ? ' is-suggested' : ''}${dangerous ? ' is-dangerous' : ''}" aria-label="${escape(label)}" title="${escape(label)}">${face(tile)}</span>`;
    };
    const handHtml = `<div class="analysis-hand-tiles" style="--hand-count:${Math.max(hand.length, 1)};--concealed-count:${Math.max(hand.length - (drawnIndex >= 0 ? 1 : 0), 1)}"><div class="analysis-hand-concealed">${hand.map((tile, i) => i !== drawnIndex ? handFace(tile, i) : '').join('')}</div>${drawnIndex >= 0 ? `<div class="analysis-hand-drawn">${handFace(hand[drawnIndex], drawnIndex)}</div>` : ''}</div>`;
    const handSection = hand.length ? `<div class="analysis-hand" aria-label="当前自家手牌"><small class="muted">当前自家手牌</small>${handHtml}</div>` : '';
    const focusTiles = [...new Set([r?.decision.tile, ...candidateTiles])].filter(Boolean);
    if (!focusTiles.includes(focusTile)) { focusTile = r?.decision.tile || focusTiles[0] || null; focusExpanded = false; }
    const focusedDanger = (r?.danger || []).filter(d => kind(d.tile) === kind(focusTile)).flatMap(d => d.opponents.map(o => `${result.seatLabels?.[o.seat] || ('座位 ' + o.seat)} · ${riskNames[o.level] || '未知'}：${joinReasons(o.reasons)}`));
    const focusedEfficiency = (r?.efficiency || []).filter(e => e.tile === focusTile).flatMap(e => e.reasons || []);
    const focusSummary = focusTile ? `<div class="analysis-focus${focusExpanded ? ' is-expanded' : ''}" aria-label="候选牌解释"><small>${escape(MJSnapshotContract.label(focusTile))} · ${focusTile === r?.decision.tile ? '首选建议' : '候选解释'}</small><p id="model-focus-text">${escape(joinReasons([...focusedDanger, ...focusedEfficiency]) || '暂无该牌的额外解释，请展开详细分析查看完整依据。')}</p><button id="model-focus-toggle" aria-expanded="${focusExpanded}" aria-controls="model-focus-text" ${focusExpanded ? '' : 'hidden'}>${focusExpanded ? '收起' : '展开'}</button></div>` : '';
    const candidateHtml = focusTiles.length ? `<div class="analysis-candidates"><span class="muted">比较</span>${focusTiles.map((tile, index) => `<button id="model-candidate-${index}" data-candidate-tile="${escape(tile)}" aria-pressed="${tile === focusTile}" aria-label="查看${escape(MJSnapshotContract.label(tile))}的风险和效率理由">${face(tile)}</button>`).join('')}</div>${focusSummary}` : '';
    const roundLabel = current.round ? `${['东', '南', '西', '北'][current.round.wind] || '东'}${Number(current.round.index) + 1}局` : '等待开局';
    const previousPosition = result?.position;
    const previousLabel = previousPosition ? [previousPosition.round ? `${['东', '南', '西', '北'][previousPosition.round.wind] || '未知'}${previousPosition.round.index + 1}局` : '',
      Number.isFinite(previousPosition.honba) ? `${previousPosition.honba}本场` : '', Number.isInteger(previousPosition.turn) ? `第${previousPosition.turn}巡` : '巡目未知'].filter(Boolean).join(' · ') : '';
    const selfLabel = Number.isInteger(current.selfSeat) ? current.seatLabels[current.selfSeat] : '';
    const replay = context?.mode === 'replay', recordCount = current.recordCount || 0, cursor = context?.cursor || 0;
    const inLiveMatch = context?.mode === 'live' && !!current.round && current.matchEnded !== true && current.phase !== 'waiting';
    const modeControls = typeof current.onMode === 'function' ? `<div class="analysis-mode-bar"><div class="analysis-modes" role="group" aria-label="切换模式"><button type="button" id="analysis-mode-live" aria-pressed="${context?.mode === 'live'}"><span class="analysis-mode-dot" aria-hidden="true"></span><span>实时对局</span></button><button type="button" id="analysis-mode-replay" aria-pressed="${replay}"><span class="analysis-mode-dot" aria-hidden="true"></span><span>牌谱复盘</span></button></div></div>` : '';
    const replayControls = replay ? `<div class="analysis-replay">
      ${recordCount ? `<div class="analysis-replay-heading"><label>复盘视角 <select id="analysis-replay-seat" aria-label="复盘视角"><option value="">请选择</option>${current.seatLabels.map((label, i) => `<option value="${i}">${escape(label)}</option>`).join('')}</select></label><span class="muted">进度 ${cursor} / ${recordCount}</span></div>
      <input id="analysis-replay-cursor" aria-label="复盘进度游标" type="range" min="0" max="${recordCount}" value="${cursor}">
      <div class="controls"><button id="analysis-replay-start">本局开局</button><button id="analysis-replay-prev" ${cursor <= 0 ? 'disabled' : ''}>上一步</button><button id="analysis-replay-next" ${cursor >= recordCount ? 'disabled' : ''}>下一步</button></div>
      <p class="muted">按所选进度分析，游标需手动与游戏画面对齐。</p>` : '<p class="muted">请在雀魂中打开牌谱，载入后可选择视角和分析位置。</p>'}
      </div>` : '';

    const showModelPrompt = modelPromptNeeded && (!available || !enabled || !!modelPromptMessage);
    const showOnboarding = available && preferencesLoaded && !enabled && !onboardingSeen && !showModelPrompt;
    const modelPromptHtml = showModelPrompt ? `<div class="analysis-model-callout" role="status"><span>${escape(modelPromptMessage || '请先点这里配置模型')}</span><button type="button" id="model-use-dismiss" class="analysis-onboarding-close" aria-label="关闭提示" title="关闭">×</button></div>` : '';
    const llmOn = preferences.useModel && (provider === 'chat' || workflow === 'mortal-explain');
    const mortalOn = preferences.useModel && provider === 'mjai';
    const currentModeValue = !preferences.useModel
      ? 'local'
      : provider === 'mjai'
        ? (workflow === 'mortal-explain' ? 'mjai-explain' : 'mjai-engine')
        : 'chat';
    const threePlayerMjaiWarning = preferences.useModel && provider === 'mjai' && (selectedSnapshot?.playerCount === 3 || current.seatLabels?.length === 3);
    const modeNoticesHtml = `${threePlayerMjaiWarning ? `<p class="warn analysis-mode-notice" role="status">本地 Mortal 仅支持四麻半庄，当前为三麻对局。${modeStatus?.chat?.ready ? ` <button type="button" id="model-fallback-chat-sanma" class="analysis-inline-action" ${modeSwitchBusy ? 'disabled' : ''}>切回纯 LLM</button>` : ''}</p>` : ''}${modeNotice ? `<p class="muted analysis-mode-notice" role="status">${escape(modeNotice)}</p>` : ''}`;
    const coachHtml = showOnboarding ? `<div class="analysis-coachmark is-point-up-right" role="dialog" aria-labelledby="analysis-onboarding-title">
      <div class="analysis-coachmark-head"><div><span class="analysis-onboarding-badge">首次使用</span><strong id="analysis-onboarding-title">点击上方「模型配置」开始使用</strong></div><button type="button" id="analysis-onboarding-close" class="analysis-onboarding-close" aria-label="关闭提示" title="关闭">×</button></div>
      <p class="analysis-coachmark-desc">支持接入你自己的 API，或一键配置本地模型。保存后开启「调用模型」或「本地模型(mortal)」即可开始分析（同时开启为本地定牌 + 大模型讲解）。</p>
      <div class="analysis-coachmark-actions"><button type="button" id="analysis-onboarding-settings" class="analysis-onboarding-primary">立即配置</button><button type="button" id="analysis-onboarding-skip" class="analysis-onboarding-skip">跳过</button></div>
    </div>` : '';
    const previewOutputHtml = preview
      ? (error ? `<p class="${current.round ? 'warn' : 'muted'}">${escape(error)}</p>` : `<pre>${escape(payload)}</pre>`)
      : (error && current.round ? `<p class="warn">${escape(error)}</p>` : '');
    const settings = `<div class="analysis-settings-panel">${inLiveMatch ? modeControls : ''}
      <div class="analysis-feature-head"><span>分析维度</span><button type="button" id="model-preset" ${preferences.danger && preferences.efficiency && preferences.strategy ? 'disabled' : ''}>全开</button></div>
      <div class="analysis-feature-group" role="group" aria-label="分析维度">
      ${[['danger', '危险牌提示'], ['efficiency', '手牌建议'], ['strategy', '攻守建议']].map(([key, label]) => `<label><input id="feature-${key}" type="checkbox" ${preferences[key] ? 'checked' : ''}><span>${label}</span></label>`).join('')}
      </div>
      ${preferences.useModel && provider === 'mjai' ? '<p class="muted analysis-settings-note">本地 mjai：使用公开牌局、自家手牌和动作记录；仅接受四麻中可验证的局面与动作；不会自动打牌。</p>' : ''}
      <div class="analysis-tools-row"><div class="analysis-calibration"><button type="button" title="${current.hintsReady ? '首次使用需校准手牌位置，可随时重校。' : '进入游戏牌桌后可校准手牌提示。'}" id="analysis-calibrate" ${current.hintsReady ? '' : 'disabled'}>${current.hintsCalibrated ? '重新校准手牌提示' : '校准手牌提示'}</button></div></div>
      ${settingsError ? `<p class="warn analysis-settings-error" role="status">${escape(settingsError)}</p>` : ''}
      <details data-section="debug" class="analysis-settings-debug" ${detailsState.debug || preview ? 'open' : ''}><summary>调试与数据预览</summary><div class="analysis-settings-debug-body"><button type="button" id="model-preview">${preview ? '收起' : '查看'}分析数据</button>${previewOutputHtml}</div></details></div>`;
    const globalBusy = busy && !pendingAutomatic && !discussionBusy;
    const savedRound = globalResult?.position.round;
    const savedPosition = globalResult ? [globalResult.position.source === 'replay' ? '牌谱' : globalResult.position.source === 'live' ? '实时' : '历史',
      savedRound ? `${['东', '南', '西', '北'][savedRound.wind] || '东'}${savedRound.index + 1}局` : '',
      globalResult.seatLabels[globalResult.position.selfSeat] || '',
      globalResult.time].filter(Boolean).join(' · ') : '';
    const busyStaleAutomatic = !!(busy && pendingAutomatic && pendingFingerprint && pendingFingerprint !== positionKey);
    const canManualRun = !((busy && !busyStaleAutomatic) || !!error || !preferencesLoaded || !liveAnalysisReady());
    const globalHtml = `<section class="analysis-global" aria-label="全局分析">
      ${provider === 'chat' && preferences.useModel ? `<label for="model-question">追问</label><div class="analysis-question-box"><textarea id="model-question" maxlength="4000" rows="2" placeholder="例如：为什么刚才建议打这张牌？">${escape(questionDraft)}</textarea><button type="button" id="model-question-send" ${!canManualRun || !questionDraft.trim() ? 'disabled' : ''}>发送</button></div>` : ''}
      <div class="analysis-actions"><button id="model-run" ${!canManualRun ? 'disabled' : ''}>${replay ? '分析所选局面' : '分析当前局面'}</button>${globalBusy ? '<button id="model-cancel">取消</button>' : ''}</div>
      ${globalResult && !savedGlobal ? `<p class="analysis-meta muted">${escape(savedPosition)} · ${escape(globalResult.model)}</p><div class="analysis-global-result">
        <div class="analysis-decision${globalReasonsCollapsed ? ' is-reasons-collapsed' : ''}"><div class="analysis-decision-head"><span class="analysis-decision-label">${decisionHeading(globalResult)}</span>${globalResult.result.decision.tile ? face(globalResult.result.decision.tile) : ''}<span class="analysis-decision-head-end"><button type="button" id="global-reasons-toggle" class="decision-reasons-toggle" aria-expanded="${!globalReasonsCollapsed}" title="${globalReasonsCollapsed ? '展开解释' : '折叠解释'}" aria-label="${globalReasonsCollapsed ? '展开解释' : '折叠解释'}"><svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2 3.2L5 7.2L8 3.2Z"/></svg></button></span></div>${!globalReasonsCollapsed || (globalResult.engine?.action?.type && globalResult.engine.action.type !== 'dahai') ? engineActionHtml(globalResult) : ''}${globalReasonsCollapsed ? '' : reasonsBlockHtml(globalResult.result.decision.reasons, '请展开分析依据。')}</div>
        ${disclosure('global-details', '分析依据', `${resultHtml(globalResult, { includeDecision: false, includeExplanation: false })}${globalResult.position.hand.length ? `<div class="analysis-global-hand" aria-label="分析时手牌">${globalResult.position.hand.map(face).join('')}</div>` : ''}${localHtml(globalResult.localAnalysis, globalResult.positionPhase)}`)}</div>` : ''}
      ${failureHtml(globalFailure, 'global')}
      </section>`;
    const showLiveWarning = context?.mode === 'live' && !liveAnalysisReady() && (Boolean(current.round) || ['uncertain', 'recovering'].includes(context?.health?.state));
    const liveHealthState = context?.mode === 'live' ? context?.health?.state : null;
    const isRecovering = liveHealthState === 'recovering';
    const liveWarningTitle = isRecovering ? '正在同步局面' : '当前局面待确认';
    const liveWarningDetail = isRecovering
      ? '请等待游戏同步完成，核对通过后自动恢复分析。'
      : liveHealthState === 'uncertain'
        ? '分析已暂停，请先等待游戏自动重连；若持续失败，请使用游戏内重连或刷新页面。'
        : '自动分析已暂停，已有建议仅供回看。';
    const emptyWillShowWarning = !r && !busy && !hasSavedCard && showLiveWarning;
    const headingText = result?.position?.round ? `${['东','南','西','北'][result.position.round.wind]}${result.position.round.index + 1}局` : current.round ? roundLabel : '';
    const showHeading = !!(headingText && (!hasSavedCard || r));
    const riichiList = (current.riichiLabels || []).filter(Boolean);
    const riichiHtml = riichiList.length
      ? `<span class="analysis-riichi-group" role="status" aria-label="立直提示">${riichiList.map(label => `<span class="analysis-riichi"><span class="analysis-riichi-dot" aria-hidden="true"></span>${escape(label)}立直</span>`).join('')}</span>`
      : '';
    const busyHtml = busy ? `<div class="analysis-busy-banner${live ? ' is-live' : ''}" role="status" aria-live="polite"><span class="analysis-busy-dot" aria-hidden="true"></span><span>${discussionBusy ? '正在回答该决策的追问，可继续对局。' : live ? '正在分析，可继续对局。' : '正在分析中…'}</span></div>` : '';
    const emptyTitle = showLiveWarning ? liveWarningTitle : !current.round ? '等待开局数据' : preferences.automatic ? '等待轮到你出牌' : '点击下方按钮开始分析';
    const emptyDesc = showLiveWarning ? liveWarningDetail : !current.round ? '进入对局或打开牌谱后自动采集局面。' : !hasFeatures() ? '请在分析设置中开启至少一项维度。' : preferences.useModel && !enabled ? '请在模型设置中接入并开启模型。' : '';
    const lowBalanceAlert = getLowBalanceAlert();
    const balanceAlertHtml = lowBalanceAlert && balanceAlertDismissedKey !== lowBalanceAlert.key
      ? `<div class="analysis-balance-alert" id="model-balance-alert" role="alert"><span>${escape(lowBalanceAlert.text)}</span><button type="button" id="balance-alert-dismiss" class="analysis-balance-alert-btn" aria-label="解除余额预警">解除</button></div>`
      : '';
    const markup = `<section class="analysis" aria-label="模型分析">
      <div class="analysis-main-only">
      ${inLiveMatch ? '' : modeControls}
      ${connectionError ? `<p class="warn analysis-settings-error analysis-connection-error" role="alert">${escape(connectionError)}</p>` : ''}
      ${balanceAlertHtml}
      ${showLiveWarning && !emptyWillShowWarning ? `<div class="analysis-sync-banner" role="status"><strong class="warn">${liveWarningTitle}</strong><p class="analysis-meta muted">${liveWarningDetail}</p></div>` : ''}
      ${context?.mode === 'live' && interruptedRound !== null && liveAnalysisReady() ? '<p class="analysis-meta muted" role="status">局面已重新确认。若游戏仍显示连接错误，请按游戏提示重连或刷新页面；插件无法关闭游戏弹窗。</p>' : ''}
      ${busyHtml || (!showHeading && riichiHtml) ? `<div class="analysis-top-status">${busyHtml}${!showHeading ? riichiHtml : ''}</div>` : ''}
      ${replayControls}${discussionHtml()}
      ${showHeading ? `<header class="analysis-heading"><strong>${escape(headingText)}${selfLabel ? ` · ${escape(selfLabel)}${replay ? '视角' : ''}` : ''}</strong>${riichiHtml}</header>` : ''}
      <div class="analysis-main" role="status" aria-live="polite">
      ${stale && r ? `<p class="analysis-meta muted">上一份已完成建议 · ${escape(previousLabel)} · 旧结果，仅供回看；暂无当前可用建议。</p>` : ''}
      ${stale && !r && !activeDiscussion ? '<p class="warn analysis-stale">暂无当前可用建议</p>' : ''}
      ${r ? `<div class="analysis-decision${decisionReasonsCollapsed ? ' is-reasons-collapsed' : ''}"><div class="analysis-decision-head"><span class="analysis-decision-label">${decisionHeading(result)}</span>${r.decision.tile ? face(r.decision.tile) : ''}<span class="analysis-decision-head-end"><button type="button" id="decision-reasons-toggle" class="decision-reasons-toggle" aria-expanded="${!decisionReasonsCollapsed}" title="${decisionReasonsCollapsed ? '展开解释' : '折叠解释'}" aria-label="${decisionReasonsCollapsed ? '展开解释' : '折叠解释'}"><svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true" focusable="false"><path d="M2 3.2L5 7.2L8 3.2Z"/></svg></button></span></div>${!decisionReasonsCollapsed || (result.engine?.action?.type && result.engine.action.type !== 'dahai') ? engineActionHtml(result) : ''}${decisionReasonsCollapsed ? '' : reasonsBlockHtml(r.decision.reasons, '请结合当前局面判断。')}</div>${!decisionReasonsCollapsed || (result.explanation && result.explanation.status !== 'completed') ? explanationHtml(result) : ''}${candidateHtml}` : busy || hasSavedCard ? '' : `<div class="analysis-empty${showLiveWarning ? ' is-warning' : ''}"><div class="analysis-empty-head"><strong${showLiveWarning ? ' class="warn"' : ''}>${emptyTitle}</strong></div>${emptyDesc ? `<p class="muted">${emptyDesc}</p>` : ''}</div>`}
      ${!replay && (current.phase === 'ended' || context?.mode === 'history') ? '<p class="muted">历史或结算局面 · 仅作复盘</p>' : ''}
      ${failureHtml(failure, 'automatic')}
      </div>
      ${hasSavedCard && !r ? '' : disclosure('reasons', '详细分析', `${handSection}${r ? `${resultHtml(result, { includeDecision: false, includeExplanation: false })}${localHtml(result.localAnalysis, result.positionPhase)}<p class="analysis-meta muted">${escape(result.model)} · ${escape(result.time)}${stale ? ' · 旧结果' : ' · 对应分析时快照'}</p>` : '<p class="muted">尚未生成分析结果。</p>'}`)}
      ${globalHtml}
      <div class="analysis-switches" role="group" aria-label="快捷控制">
      <div class="analysis-engine-switches">
      <label class="analysis-toggle-switch analysis-auto-toggle" title="轮到你出牌时自动分析"><input id="model-auto" type="checkbox" ${preferences.automatic ? 'checked' : ''}><span class="analysis-switch-track" aria-hidden="true"></span><span>自动</span></label>
      <label class="analysis-toggle-switch${modeSwitchBusy ? ' is-disabled' : ''}" title="开启大模型分析；同时开启「本地模型」时为本地定牌 + 大模型讲解；都关闭时默认纯规则"><input id="model-use-llm" type="checkbox" ${llmOn ? 'checked' : ''} ${modeSwitchBusy ? 'disabled' : ''}><span class="analysis-switch-track" aria-hidden="true"></span><span>调用模型</span></label>
      <label class="analysis-toggle-switch${modeSwitchBusy ? ' is-disabled' : ''}" title="开启本地麻将模型定牌（免费，仅四麻）；同时开启「调用模型」时附带大模型讲解；都关闭时默认纯规则"><input id="model-use-mortal" type="checkbox" ${mortalOn ? 'checked' : ''} ${modeSwitchBusy ? 'disabled' : ''}><span class="analysis-switch-track" aria-hidden="true"></span><span>本地模型(mortal)</span></label>
      </div>
      <div class="analysis-control-row">
      ${modelBarHtml()}
      <span class="analysis-control-end">${usageRingHtml(currentModeValue)}<span class="analysis-model-config-wrap">${modelPromptHtml}<button type="button" id="model-settings" class="analysis-model-config${showOnboarding || showModelPrompt ? ' is-highlighted' : ''}" title="模型配置" aria-label="模型配置" ${!available ? 'disabled' : ''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button></span></span>
      </div>
      </div>
      ${modeNoticesHtml}
      ${coachHtml}
      <section class="analysis-rate-card${!preferences.useModel || isLocalEngineOnly() ? ' is-inactive' : ''}" id="analysis-rate-budget-card" aria-label="限制模型调用与预算预警">
      <div class="analysis-rate-head"><strong>限制模型调用</strong>${!preferences.useModel ? '<span class="muted">未开启调用模型</span>' : isLocalEngineOnly() ? '<span class="muted">本地模型不限流</span>' : ''}</div>
      <div class="analysis-settings-grid">
      <label title="按自家出牌次数计巡，补牌不加巡；复盘仅手动分析。"><span>调用时机</span><select id="model-from-turn" ${!preferences.useModel || isLocalEngineOnly() ? 'disabled' : ''}><option value="1">每巡</option><option value="7">第 N 巡起</option></select></label>
      ${preferences.modelFromTurn > 1 ? `<label><span>开始巡数</span><input id="model-turn-number" type="number" min="2" max="18" value="${preferences.modelFromTurn}" ${!preferences.useModel || isLocalEngineOnly() ? 'disabled' : ''}></label>` : ''}
      <label title="默认不限（内置防抖与去重）；留空或填 0 表示不限制。"><span>调用间隔（秒）</span><input id="model-interval" type="number" min="0" max="60" placeholder="不限" value="${preferences.interval > 0 ? preferences.interval : ''}" ${!preferences.useModel || isLocalEngineOnly() ? 'disabled' : ''}></label>
      <label class="${preferences.modelFromTurn > 1 ? '' : 'is-wide'}" title="仅限制自动调用，手动分析不受限。"><span>每局调用上限</span><span class="limit-row"><input id="model-limit" type="number" min="1" max="100" value="${preferences.limit}" ${!preferences.useModel || isLocalEngineOnly() ? 'disabled' : ''}><span class="muted">已用 ${autoCalls} 次</span></span></label>
      </div>
      ${preferences.modelFromTurn > 1 && !isLocalEngineOnly() ? '<p class="muted analysis-rate-note">未达指定巡数或巡目未知时，仅本地分析。</p>' : ''}
      ${available ? `<div class="analysis-rate-divider"><strong>预算限制与余额预警</strong><button type="button" id="usage-budget-save" class="analysis-budget-save" ${usageBudgetSaving ? 'disabled' : ''}>${usageBudgetSaving ? '保存中…' : '保存'}</button></div>
      <div class="analysis-settings-grid">
      <label><span>每日费用上限${budgetStatus?.currency ? ` (${escape(formatCurrencyUnit(budgetStatus.currency))})` : ''}</span><input type="number" id="usage-budget-cost" min="0" step="any" placeholder="${budgetStatus?.pricingReady === false && budgetStatus?.hasReferencePricing !== true ? '需先配单价' : '不限'}" value="${escape(usageBudgetDraft.dailyCost)}" ${usageBudgetSaving ? 'disabled' : ''}></label>
      <label><span>每日 Token（万）</span><input type="number" id="usage-budget-tokens" min="0" step="any" placeholder="不限" value="${escape(usageBudgetDraft.dailyTokensW)}" ${usageBudgetSaving ? 'disabled' : ''}></label>
      <label class="is-wide"><span>余额预警阈值${balanceProvider ? ` (${escape(balanceProvider.label)})` : '（仅白名单供应商）'}</span><input type="number" id="usage-budget-alert" min="0" step="any" placeholder="不预警，如 5" value="${escape(usageBudgetDraft.lowBalanceAlert)}" ${usageBudgetSaving ? 'disabled' : ''}></label>
      </div>
      ${usageBudgetError ? `<p class="warn analysis-rate-note" role="status">${escape(usageBudgetError)}</p>` : ''}
      ${usageBudgetSavedNote ? `<p class="analysis-budget-ok" role="status">${escape(usageBudgetSavedNote)}</p>` : ''}` : ''}
      </section>
      ${disclosure('controls', '分析设置', settings)}
      <footer class="analysis-footer"><button id="analysis-collector">牌局获取器</button><button type="button" id="analysis-open-tools" class="analysis-tools-jump">工具与历史 →</button></footer>
      </div>
      <div class="analysis-tools-only">
      ${officialHtml()}${toolsHistoryHtml()}
      </div>
      </section>`;
    // Native disclosure toggles already update the DOM; do not rebuild the form
    // on the next status update just to reflect the same open attribute.
    const renderKey = markup.replace(/(<details\b[^>]*\bdata-section="[^"]+"[^>]*?)\s+\bopen\b([^>]*>)/g, '$1$2');
    if (rendered.get(container) !== renderKey) { container.innerHTML = markup; rendered.set(container, renderKey); }
    const $ = id => container.querySelector('#' + id);
    wireOfficial($, render);
    wireDiscussions($, render);
    if ($('decision-reasons-toggle')) $('decision-reasons-toggle').onclick = () => { decisionReasonsCollapsed = !decisionReasonsCollapsed; render(); };
    if ($('global-reasons-toggle')) $('global-reasons-toggle').onclick = () => { globalReasonsCollapsed = !globalReasonsCollapsed; render(); };
    wireQuickModelSelect($('model-quick-select'));
    if ($('model-list-refresh')) $('model-list-refresh').onclick = e => { if (e?.isTrusted !== false) return fetchAvailableModels(); };
    if (inputState) { const input = $(inputState.id); input?.focus?.({ preventScroll: true }); input?.setSelectionRange?.(inputState.start, inputState.end); }
    for (const [scope, message] of [['automatic', failure], ['global', globalFailure]]) {
      if (message && modelFailures[scope]?.error === message) $('model-failure-' + scope).onclick = () => {
        modelFailureExpanded[scope] = !modelFailureExpanded[scope]; render();
      };
      if (canFallbackToChat(message)) $('model-fallback-chat-' + scope).onclick = event => {
        if (event?.isTrusted) return switchModelMode('chat');
      };
    }
    if (modeControls) {
      $('analysis-mode-live').onclick = () => current.onMode('live');
      $('analysis-mode-replay').onclick = () => current.onMode('replay');
    }
    if (replay && recordCount) {
      $('analysis-replay-seat').value = Number.isInteger(current.selfSeat) ? String(current.selfSeat) : '';
      $('analysis-replay-seat').onchange = e => current.onSelfSeat?.(e.target.value === '' ? null : Number(e.target.value));
      $('analysis-replay-cursor').onchange = e => current.onCursor?.(Number(e.target.value));
      $('analysis-replay-start').onclick = () => current.onRoundStart?.();
      $('analysis-replay-prev').onclick = () => { if (cursor > 0) current.onCursor?.(cursor - 1); };
      $('analysis-replay-next').onclick = () => { if (cursor < recordCount) current.onCursor?.(cursor + 1); };
    }
    const section = container.querySelector('.analysis'); if (section) section.scrollTop = oldScroll;
    for (const detail of container.querySelectorAll?.('details[data-section]') || []) { if (detailsState[detail.dataset.section] !== undefined) detail.open = !!detailsState[detail.dataset.section]; detail.ontoggle = () => { detailsState[detail.dataset.section] = detail.open; }; }
    focusTiles.forEach((tile, index) => { $('model-candidate-' + index).onclick = () => { focusTile = tile; focusExpanded = false; render(); }; });
    focusResizeObserver?.disconnect(); focusResizeObserver = null;
    if (focusTile) {
      const text = $('model-focus-text'), toggle = $('model-focus-toggle');
      const updateOverflow = () => { toggle.hidden = !focusExpanded && !(text.scrollHeight > text.clientHeight + 1); };
      toggle.onclick = () => { focusExpanded = !focusExpanded; render(); };
      updateOverflow();
      if (typeof ResizeObserver === 'function') { focusResizeObserver = new ResizeObserver(updateOverflow); focusResizeObserver.observe(text); }
    }
    $('analysis-calibrate').onclick = () => { if (current?.hintsReady) current.onCalibrateHints?.(); };
    $('analysis-collector').onclick = e => { e?.currentTarget?.blur?.(); current?.onCollector?.(); };
    $('analysis-history').onclick = e => {
      e?.currentTarget?.blur?.();
      if (current?.matchHistory) {
        matchHistoryOpen = !matchHistoryOpen;
        if (matchHistoryOpen) { historyOpen = false; reviewOpen = false; }
        render();
        return;
      }
      current?.onHistory?.();
    };
    if ($('analysis-open-tools')) $('analysis-open-tools').onclick = e => { e?.currentTarget?.blur?.(); switchPanelPage($('analysis-open-tools'), 'tools'); };
    if ($('analysis-onboarding-settings')) $('analysis-onboarding-settings').onclick = event => {
      if (!event?.isTrusted && event !== undefined && 'isTrusted' in event) return;
      event?.currentTarget?.blur?.();
      markOnboardingSeen();
      openModelSettings();
      render();
    };
    if ($('analysis-onboarding-skip')) $('analysis-onboarding-skip').onclick = () => { markOnboardingSeen(); render(); };
    if ($('analysis-onboarding-close')) $('analysis-onboarding-close').onclick = () => { markOnboardingSeen(); render(); };
    if ($('model-use-dismiss')) $('model-use-dismiss').onclick = () => { modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null; render(); };
    $('model-settings').onclick = event => { if (event.isTrusted) { event.currentTarget?.blur?.(); $('model-settings')?.blur?.(); const targetTab = modelPromptTab; const hadHint = showOnboarding || modelPromptNeeded || !!connectionError; modelPromptNeeded = false; modelPromptMessage = ''; modelPromptTab = null; if (showOnboarding) markOnboardingSeen(); openModelSettings(targetTab); if (hadHint) render(); } };
    const usageWrap = $('model-usage-wrap');
    if (usageWrap) {
      const triggerBalanceFetch = () => {
        if (available && balanceProvider && !balanceState.loading && (balanceState.status === 'idle' || Date.now() - balanceState.fetchedAt >= BALANCE_CLIENT_TTL_MS)) {
          requestBalance(false);
        }
      };
      usageWrap.onmouseenter = triggerBalanceFetch;
      usageWrap.onfocusin = triggerBalanceFetch;
    }
    if ($('model-balance-refresh')) $('model-balance-refresh').onclick = event => { event?.stopPropagation?.(); requestBalance(true); };
    if ($('balance-alert-dismiss')) $('balance-alert-dismiss').onclick = event => {
      event?.stopPropagation?.();
      const alertInfo = getLowBalanceAlert();
      if (alertInfo) balanceAlertDismissedKey = alertInfo.key;
      render();
    };
    if ($('usage-budget-cost')) $('usage-budget-cost').oninput = e => { usageBudgetDraft.dailyCost = e.target.value; usageBudgetDirty = true; usageBudgetError = ''; usageBudgetSavedNote = ''; };
    if ($('usage-budget-tokens')) $('usage-budget-tokens').oninput = e => { usageBudgetDraft.dailyTokensW = e.target.value; usageBudgetDirty = true; usageBudgetError = ''; usageBudgetSavedNote = ''; };
    if ($('usage-budget-alert')) $('usage-budget-alert').oninput = e => { usageBudgetDraft.lowBalanceAlert = e.target.value; usageBudgetDirty = true; usageBudgetError = ''; usageBudgetSavedNote = ''; };
    if ($('usage-budget-save')) $('usage-budget-save').onclick = event => { event?.stopPropagation?.(); return saveInlineBudget(); };
    if (available) hooks.settingsActions?.($('analysis-calibrate'), error => { settingsError = error; render(); });
    for (const key of ['danger', 'efficiency', 'strategy']) $('feature-' + key).onchange = e => { if (e.isTrusted) { modeNotice = ''; changePreferences({ [key]: e.target.checked }); } };
    $('model-auto').onchange = e => { if (e.isTrusted) changePreferences({ automatic: e.target.checked }); };
    const applyToggleMode = (nextLlm, nextMortal, inputEl, previousChecked) => {
      if (!nextLlm && !nextMortal) {
        modelPromptNeeded = false;
        modelPromptMessage = '';
        modelPromptTab = null;
        if (preferences.useModel) changePreferences({ useModel: false });
        else render();
        return;
      }
      const targetProvider = nextMortal ? 'mjai' : 'chat';
      const targetWorkflow = nextMortal ? (nextLlm ? 'mortal-explain' : 'engine') : null;
      if (!available) {
        inputEl.checked = previousChecked;
        modelPromptNeeded = true;
        modelPromptMessage = '';
        modelPromptTab = null;
        render();
        return;
      }
      const currentMjaiWorkflow = workflow === 'mortal-explain' ? 'mortal-explain' : 'engine';
      const sameProviderAndWorkflow = targetProvider === provider && (!targetWorkflow || targetWorkflow === currentMjaiWorkflow);
      if (sameProviderAndWorkflow) {
        if (!enabled) {
          inputEl.checked = previousChecked;
          modelPromptNeeded = true;
          modelPromptMessage = '';
          modelPromptTab = targetProvider;
          render();
          return;
        }
        modelPromptNeeded = false;
        modelPromptMessage = '';
        modelPromptTab = null;
        if (!preferences.useModel) changePreferences({ useModel: true });
        return;
      }
      inputEl.checked = previousChecked;
      return switchModelMode(targetProvider, { workflow: targetWorkflow, enableUseModel: !preferences.useModel });
    };
    const llmToggle = $('model-use-llm');
    llmToggle.checked = llmOn;
    llmToggle.onchange = e => {
      if (!e.isTrusted) return;
      return applyToggleMode(!!e.target.checked, mortalOn, e.target, llmOn);
    };
    const mortalToggle = $('model-use-mortal');
    mortalToggle.checked = mortalOn;
    mortalToggle.onchange = e => {
      if (!e.isTrusted) return;
      return applyToggleMode(llmOn, !!e.target.checked, e.target, mortalOn);
    };
    if (preferences.useModel && threePlayerMjaiWarning && modeStatus?.chat?.ready) {
      $('model-fallback-chat-sanma').onclick = event => { if (event?.isTrusted) return switchModelMode('chat'); };
    }
    $('model-preset').onclick = e => { if (e.isTrusted) changePreferences({ danger: true, efficiency: true, strategy: true }); };
    $('model-from-turn').value = preferences.modelFromTurn === 1 ? '1' : '7';
    $('model-from-turn').onchange = e => { if (e.isTrusted) changePreferences({ modelFromTurn: Number(e.target.value) === 1 ? 1 : 7 }); };
    for (const [id, key, min, max] of [['model-turn-number', 'modelFromTurn', 2, 18], ['model-interval', 'interval', 0, 60], ['model-limit', 'limit', 1, 100]]) {
      if (key === 'modelFromTurn' && preferences.modelFromTurn === 1) continue;
      $(id).onchange = e => {
        if (!e.isTrusted) return;
        const raw = String(e.target.value ?? '').trim();
        const parsed = raw === '' ? min : Math.trunc(Number(raw));
        changePreferences({ [key]: Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : min });
      };
    }
    $('model-preview').onclick = () => { preview = !preview; render(); };
    if (provider === 'chat' && preferences.useModel) {
      const sendBtn = $('model-question-send');
      const syncQuestionSend = () => { if (sendBtn) sendBtn.disabled = !canManualRun || !questionDraft.trim(); };
      $('model-question').oninput = event => { questionDraft = String(event.target.value || '').slice(0, 4000); syncQuestionSend(); };
      $('model-question').onkeydown = event => { if (isEnterSubmit(event) && canManualRun && questionDraft.trim()) { event.preventDefault?.(); return runAnalysis(); } };
      if (sendBtn) sendBtn.onclick = event => { if (event.isTrusted && canManualRun && questionDraft.trim()) return runAnalysis(); };
    }
    if (globalBusy) $('model-cancel').onclick = event => { if (event.isTrusted) { cancelWork(); globalFailure = '已取消分析。'; render(); } };
    $('model-run').onclick = event => { if (event.isTrusted && preferencesLoaded) return runAnalysis(); };
    if (selectedSnapshot && context?.mode === 'live') {
      const nextRound = JSON.stringify([context?.contextIdentity, selectedSnapshot.game?.round, selectedSnapshot.game?.honba]);
      if (nextRound !== roundKey || (selectedSnapshot.rivers?.find(r => r.seat === selectedSnapshot.selfSeat)?.discards.length || 0) < previousDiscards) { roundKey = nextRound; autoCalls = 0; lastAutoKey = ''; roundUsage = emptyUsageBucket(); }
      previousDiscards = selectedSnapshot.rivers?.find(r => r.seat === selectedSnapshot.selfSeat)?.discards.length || 0;
    }
    try { scheduleAnalysis(selectedSnapshot); } catch (_) { /* Missing or invalid hands wait for a valid decision. */ }
  }
  globalThis.MJAnalysisPanel = { mount, destroy, reportConnectionError };
})();
