(function (root) {
  'use strict';
  // Persist numeric accounting and fixed metadata only. Never retain prompts or credentials.
  const MAX_DAILY_DAYS = 90;
  const MAX_MATCHES = 30;
  const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  function localDateKey(ts = Date.now()) {
    const d = new Date(numeric(ts) ?? Date.now());
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function emptyBucket() {
    return {
      requests: 0, calls: 0, engineCalls: 0, elapsedMs: 0,
      inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, cacheInputTokens: 0,
      costByCurrency: {}, approxByCurrency: {}
    };
  }
  function cleanCurrencyMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const code = typeof k === 'string' ? k.trim().slice(0, 12) : '';
      const val = numeric(v);
      if (code && val !== null && val > 0) out[code] = val;
    }
    return out;
  }
  function cleanBucket(raw) {
    const b = emptyBucket();
    if (!raw || typeof raw !== 'object') return b;
    for (const k of ['requests', 'calls', 'engineCalls', 'elapsedMs', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'cacheInputTokens']) {
      b[k] = numeric(raw[k]) ?? 0;
    }
    b.costByCurrency = cleanCurrencyMap(raw.costByCurrency);
    b.approxByCurrency = cleanCurrencyMap(raw.approxByCurrency);
    return b;
  }
  function applyEntry(bucket, entry, sign = 1) {
    if (!bucket || !entry) return;
    const add = (field, val) => {
      const n = numeric(val);
      if (n !== null) bucket[field] = Math.max(0, (bucket[field] || 0) + sign * n);
    };
    if (entry.stage !== 'engine') add('requests', 1);
    add('calls', entry.calls);
    add('engineCalls', entry.engineCalls);
    add('elapsedMs', entry.elapsedMs);
    add('inputTokens', entry.usage?.inputTokens);
    add('outputTokens', entry.usage?.outputTokens);
    add('cacheReadTokens', entry.usage?.cacheReadTokens);
    add('cacheWriteTokens', entry.usage?.cacheWriteTokens);
    add('reasoningTokens', entry.usage?.reasoningTokens);
    if (numeric(entry.usage?.inputTokens) !== null && numeric(entry.usage?.cacheReadTokens) !== null) {
      add('cacheInputTokens', entry.usage.inputTokens);
    }
    const cur = typeof entry.cost?.currency === 'string' ? entry.cost.currency.trim().slice(0, 12) : '';
    if (cur) {
      const exact = numeric(entry.cost?.totalCost);
      const approx = exact === null ? numeric(entry.cost?.approxTotalCost) : null;
      if (exact !== null) {
        const next = Math.max(0, (bucket.costByCurrency[cur] || 0) + sign * exact);
        if (next > 0) bucket.costByCurrency[cur] = next; else delete bucket.costByCurrency[cur];
      } else if (approx !== null) {
        const next = Math.max(0, (bucket.approxByCurrency[cur] || 0) + sign * approx);
        if (next > 0) bucket.approxByCurrency[cur] = next; else delete bucket.approxByCurrency[cur];
      }
    }
  }
  function cleanDailyMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const keys = Object.keys(raw).filter(k => DATE_KEY_RE.test(k)).sort().slice(-MAX_DAILY_DAYS);
    for (const k of keys) out[k] = cleanBucket(raw[k]);
    return out;
  }
  function seedDailyFromRuns(runs) {
    const daily = {};
    if (!Array.isArray(runs)) return daily;
    for (const entry of runs) {
      if (!entry || typeof entry !== 'object') continue;
      const day = localDateKey(entry.at);
      if (!daily[day]) daily[day] = emptyBucket();
      applyEntry(daily[day], entry, 1);
    }
    return cleanDailyMap(daily);
  }
  function summarizeBucket(bucket) {
    const b = cleanBucket(bucket);
    const cacheHitRate = b.cacheInputTokens > 0
      ? Math.min(100, Math.round((b.cacheReadTokens / b.cacheInputTokens) * 1000) / 10)
      : null;
    return { ...b, cacheHitRate };
  }
  function cleanMatchMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const entries = Object.entries(raw)
      .filter(([k, v]) => typeof k === 'string' && k.trim() && v && typeof v === 'object')
      .sort((a, b) => (numeric(a[1].updatedAt) ?? 0) - (numeric(b[1].updatedAt) ?? 0))
      .slice(-MAX_MATCHES);
    for (const [k, v] of entries) {
      const key = k.trim().slice(0, 64);
      const b = cleanBucket(v);
      b.startedAt = numeric(v.startedAt) ?? numeric(v.updatedAt) ?? Date.now();
      b.updatedAt = numeric(v.updatedAt) ?? b.startedAt;
      b.maxWind = Number.isInteger(v.maxWind) && v.maxWind >= 0 && v.maxWind <= 3 ? v.maxWind : 0;
      out[key] = b;
    }
    return out;
  }
  function create({ storage, key = 'agentRunsV1', dailyKey = 'agentDailyUsageV1', matchKeyStore = 'agentMatchUsageV1' }) {
    let queue = Promise.resolve(), generation = 0;
    const serial = work => { const next = queue.then(work); queue = next.catch(() => {}); return next; };
    function append(record, epoch = generation) { return serial(async () => {
      if (epoch !== generation || !storage?.set) return;
      const stored = await storage.get([key, dailyKey, matchKeyStore]);
      if (epoch !== generation) return;
      const saved = stored?.[key];
      const savedDaily = stored?.[dailyKey];
      const savedMatches = stored?.[matchKeyStore];
      const id = typeof record.id === 'string' ? record.id.slice(0, 128) : null;
      const existing = id && Array.isArray(saved) ? saved.find(item => item.id === id) || null : null;
      const runs = Array.isArray(saved) ? saved.filter(item => !id || item.id !== id).slice(-99) : [];
      const fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'uncachedInputTokens'];
      const usage = Object.fromEntries(fields.map(k => [k, numeric(record.usage?.[k])]));
      const costs = ['inputCost', 'outputCost', 'cacheReadCost', 'cacheWriteCost', 'totalCost'];
      const approxTotalCost = numeric(record.cost?.approxTotalCost);
      const matchId = typeof record.matchKey === 'string' && record.matchKey.trim() ? record.matchKey.trim().slice(0, 64) : null;
      const roundWind = Number.isInteger(record.roundWind) && record.roundWind >= 0 && record.roundWind <= 3 ? record.roundWind : null;
      const entry = { id, at: numeric(record.at) ?? Date.now(), status: ['completed', 'failed', 'cancelled'].includes(record.status) ? record.status : 'failed',
        mode: record.mode === 'round' ? 'round' : 'snapshot', lane: record.lane === 'live' ? 'live' : 'manual-review',
        workflow: ['mortal-explain','official-mortal-review','engine'].includes(record.workflow) ? record.workflow : 'llm', stage: ['engine','explanation'].includes(record.stage) ? record.stage : 'llm', engineCalls: numeric(record.engineCalls), engineMs: numeric(record.engineMs), toolCalls: numeric(record.toolCalls),
        elapsedMs: numeric(record.elapsedMs), calls: numeric(record.calls), usage,
        ...(matchId ? { matchKey: matchId } : {}), ...(roundWind !== null ? { roundWind } : {}),
        cost: { currency: typeof record.cost?.currency === 'string' ? record.cost.currency.slice(0, 12) : null, ...Object.fromEntries(costs.map(k => [k, numeric(record.cost?.[k])])), ...(approxTotalCost !== null ? { approxTotalCost } : {}) } };
      runs.push(entry);
      const daily = savedDaily && typeof savedDaily === 'object' && !Array.isArray(savedDaily) ? cleanDailyMap(savedDaily) : seedDailyFromRuns(saved);
      if (existing) {
        const oldDay = localDateKey(existing.at);
        if (daily[oldDay]) applyEntry(daily[oldDay], existing, -1);
      }
      const day = localDateKey(entry.at);
      if (!daily[day]) daily[day] = emptyBucket();
      applyEntry(daily[day], entry, 1);
      const matches = cleanMatchMap(savedMatches);
      if (existing?.matchKey && matches[existing.matchKey]) {
        applyEntry(matches[existing.matchKey], existing, -1);
      }
      if (matchId && entry.stage !== 'engine') {
        if (!matches[matchId]) {
          matches[matchId] = Object.assign(emptyBucket(), { startedAt: entry.at, updatedAt: entry.at, maxWind: roundWind ?? 0 });
        }
        applyEntry(matches[matchId], entry, 1);
        matches[matchId].updatedAt = Math.max(matches[matchId].updatedAt || 0, entry.at);
        if (roundWind !== null && roundWind > (matches[matchId].maxWind || 0)) matches[matchId].maxWind = roundWind;
      }
      await storage.set({ [key]: runs, [dailyKey]: cleanDailyMap(daily), [matchKeyStore]: cleanMatchMap(matches) });
    }); }
    function clear() { generation++; return serial(async () => { if (storage?.set) await storage.set({ [key]: [], [dailyKey]: {}, [matchKeyStore]: {} }); }); }
    function list() { return serial(async () => {
      const saved = (await storage.get(key))?.[key];
      return (Array.isArray(saved) ? saved.slice(-100) : []).map(record => {
        const usage = Object.fromEntries(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'uncachedInputTokens'].map(k => [k, numeric(record.usage?.[k])]));
        const cost = Object.fromEntries(['inputCost', 'outputCost', 'cacheReadCost', 'cacheWriteCost', 'totalCost'].map(k => [k, numeric(record.cost?.[k])]));
        const approxTotalCost = numeric(record.cost?.approxTotalCost);
        return { at: numeric(record.at), status: ['completed', 'failed', 'cancelled'].includes(record.status) ? record.status : 'failed',
          mode: record.mode === 'round' ? 'round' : 'snapshot', lane: record.lane === 'live' ? 'live' : 'manual-review',
          workflow: ['mortal-explain','official-mortal-review','engine'].includes(record.workflow) ? record.workflow : 'llm', stage: ['engine','explanation'].includes(record.stage) ? record.stage : 'llm', engineCalls: numeric(record.engineCalls), engineMs: numeric(record.engineMs), toolCalls: numeric(record.toolCalls),
          elapsedMs: numeric(record.elapsedMs), calls: numeric(record.calls), usage,
          cost: { ...cost, ...(approxTotalCost !== null ? { approxTotalCost } : {}), currency: typeof record.cost?.currency === 'string' ? record.cost.currency.slice(0, 12) : null } };
      });
    }); }
    function summary() { return serial(async () => {
      const stored = await storage.get([key, dailyKey, matchKeyStore]);
      const savedDaily = stored?.[dailyKey];
      const daily = savedDaily && typeof savedDaily === 'object' && !Array.isArray(savedDaily) && Object.keys(savedDaily).length
        ? cleanDailyMap(savedDaily)
        : seedDailyFromRuns(stored?.[key]);
      const matches = cleanMatchMap(stored?.[matchKeyStore]);
      const recentMatches = Object.entries(matches)
        .sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0))
        .slice(-12)
        .map(([, m]) => {
          const s = summarizeBucket(m);
          const d = new Date(m.startedAt || m.updatedAt || Date.now());
          const mmdd = localDateKey(d.getTime()).slice(5);
          const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          return {
            startedAt: m.startedAt,
            updatedAt: m.updatedAt,
            date: mmdd,
            time: hhmm,
            matchType: m.maxWind >= 1 ? '南风场' : '东风场',
            requests: s.requests,
            inputTokens: s.inputTokens,
            outputTokens: s.outputTokens,
            cacheReadTokens: s.cacheReadTokens,
            cacheHitRate: s.cacheHitRate,
            costByCurrency: s.costByCurrency,
            approxByCurrency: s.approxByCurrency
          };
        });
      const now = Date.now();
      const todayKey = localDateKey(now);
      const today = summarizeBucket(daily[todayKey]);
      const buildRecentDays = count => {
        const list = [];
        for (let offset = count - 1; offset >= 0; offset--) {
          const dk = localDateKey(now - offset * 86400000);
          const b = summarizeBucket(daily[dk]);
          list.push({
            date: dk,
            requests: b.requests,
            inputTokens: b.inputTokens,
            outputTokens: b.outputTokens,
            cacheReadTokens: b.cacheReadTokens,
            cacheHitRate: b.cacheHitRate,
            costByCurrency: b.costByCurrency,
            approxByCurrency: b.approxByCurrency
          });
        }
        return list;
      };
      const recentDays = buildRecentDays(7);
      const recent30Days = buildRecentDays(30);
      const hourBucketStart = ts => {
        const d = new Date(ts);
        d.setMinutes(0, 0, 0);
        return d.getTime();
      };
      const currentHourStart = hourBucketStart(now);
      const hourMap = new Map();
      const runsList = Array.isArray(stored?.[key]) ? stored[key] : [];
      for (let i = 23; i >= 0; i--) {
        const hStart = currentHourStart - i * 3600000;
        hourMap.set(hStart, emptyBucket());
      }
      for (const entry of runsList) {
        if (!entry || typeof entry !== 'object') continue;
        const ts = numeric(entry.at);
        if (ts === null) continue;
        const hStart = hourBucketStart(ts);
        if (hourMap.has(hStart)) applyEntry(hourMap.get(hStart), entry, 1);
      }
      const recent24Hours = [...hourMap.entries()].map(([hStart, rawBucket]) => {
        const d = new Date(hStart);
        const hh = String(d.getHours()).padStart(2, '0');
        const label = `${localDateKey(hStart).slice(5)} ${hh}:00`;
        const b = summarizeBucket(rawBucket);
        return {
          hour: `${hh}:00`,
          label,
          requests: b.requests,
          inputTokens: b.inputTokens,
          outputTokens: b.outputTokens,
          cacheReadTokens: b.cacheReadTokens,
          cacheHitRate: b.cacheHitRate,
          costByCurrency: b.costByCurrency,
          approxByCurrency: b.approxByCurrency
        };
      });
      const recentRuns = runsList
        .filter(item => item && typeof item === 'object' && item.stage !== 'engine')
        .slice(-12)
        .map(item => {
          const b = emptyBucket();
          applyEntry(b, item, 1);
          const s = summarizeBucket(b);
          const d = new Date(numeric(item.at) ?? now);
          const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          return {
            at: numeric(item.at),
            time,
            mode: item.mode === 'round' ? '小局' : '快照',
            requests: s.requests,
            inputTokens: s.inputTokens,
            outputTokens: s.outputTokens,
            cacheReadTokens: s.cacheReadTokens,
            cacheHitRate: s.cacheHitRate,
            costByCurrency: s.costByCurrency,
            approxByCurrency: s.approxByCurrency
          };
        });
      const totalRaw = emptyBucket();
      const dayKeys = Object.keys(daily);
      for (const dk of dayKeys) {
        const b = daily[dk];
        for (const k of ['requests', 'calls', 'engineCalls', 'elapsedMs', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'cacheInputTokens']) {
          totalRaw[k] += b[k] || 0;
        }
        for (const [cur, val] of Object.entries(b.costByCurrency || {})) totalRaw.costByCurrency[cur] = (totalRaw.costByCurrency[cur] || 0) + val;
        for (const [cur, val] of Object.entries(b.approxByCurrency || {})) totalRaw.approxByCurrency[cur] = (totalRaw.approxByCurrency[cur] || 0) + val;
      }
      return { todayKey, today, total: summarizeBucket(totalRaw), days: dayKeys.length, recentDays, recent30Days, recent24Hours, recentRuns, recentMatches };
    }); }
    return { append, clear, list, summary, epoch: () => generation };
  }
  const api = { create, localDateKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MJRunStore = api;
})(globalThis);
