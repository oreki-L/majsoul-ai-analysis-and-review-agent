const { test } = require('node:test');
const assert = require('node:assert/strict');
const U = require('../extension/model-usage.js');

test('OpenAI chat, Responses and DeepSeek normalize cache hits and reasoning without retaining response content', () => {
  const chat = U.normalizeUsage({ choices: [{ message: { content: 'PRIVATE' } }], usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 800 }, completion_tokens_details: { reasoning_tokens: 150 } } });
  assert.deepEqual(chat, { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: 150, uncachedInputTokens: 200 });
  assert.deepEqual(U.normalizeUsage({ input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 800 }, output_tokens_details: { reasoning_tokens: 150 } }), chat);
  assert.deepEqual(U.normalizeUsage({ prompt_tokens: 1000, completion_tokens: 200, prompt_cache_hit_tokens: 800, completion_tokens_details: { reasoning_tokens: 150 } }), chat);
  assert.equal(JSON.stringify(chat).includes('PRIVATE'), false);
});

test('Anthropic and Pi add cached reads and writes to their uncached input count', () => {
  const expected = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 700, cacheWriteTokens: 100, reasoningTokens: null, uncachedInputTokens: 200 };
  assert.deepEqual(U.normalizeUsage({ input_tokens: 200, output_tokens: 200, cache_read_input_tokens: 700, cache_creation_input_tokens: 100 }, { format: 'anthropic' }), expected);
  assert.deepEqual(U.normalizeUsage({ input: 200, output: 200, cacheRead: 700, cacheWrite: 100, cost: { total: 99 }, totalTokens: 1200 }, { format: 'pi' }), expected);
});

test('unknown and malformed token values remain unknown, while explicit zeros stay zero', () => {
  const missing = U.normalizeUsage(null);
  assert.ok(Object.values(missing).every(value => value === null));
  const malformed = U.normalizeUsage({ prompt_tokens: '1000', completion_tokens: -1, prompt_tokens_details: { cached_tokens: Infinity } });
  assert.equal(malformed.inputTokens, null); assert.equal(malformed.outputTokens, null);
  assert.equal(malformed.cacheReadTokens, null);
  assert.equal(U.normalizeUsage({ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: '80' } }).cacheReadTokens, null);
  assert.equal(U.normalizeUsage({ input_tokens: 20, cache_read_input_tokens: null }, { format: 'anthropic' }).cacheReadTokens, null);
  assert.deepEqual(U.normalizeUsage('not usage'), missing);
  assert.equal(U.normalizeUsage({ prompt_tokens: 100 }).cacheReadTokens, null);
  assert.equal(U.normalizeUsage({ prompt_tokens: 100 }).uncachedInputTokens, null);
  const zero = U.normalizeUsage({ prompt_tokens: 0, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 0 } });
  assert.equal(zero.inputTokens, 0); assert.equal(zero.uncachedInputTokens, 0);
  const contradiction = U.normalizeUsage({ prompt_tokens: 10, completion_tokens: 1, prompt_cache_hit_tokens: 11 });
  assert.equal(contradiction.uncachedInputTokens, null);
  assert.equal(contradiction.cacheReadTokens, null);
});

test('per-million pricing separates uncached/cache costs and counts reasoning only in output', () => {
  const usage = U.normalizeUsage({ input: 200000, output: 200000, cacheRead: 700000, cacheWrite: 100000, reasoningTokens: 150000 }, { format: 'pi' });
  const cost = U.estimateCost(usage, { currency: 'USD', input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 });
  assert.deepEqual(cost, { currency: 'USD', inputCost: 0.4, outputCost: 2, cacheReadCost: 0.14, cacheWriteCost: 0.25, totalCost: 2.79 });
  assert.equal(U.estimateCost(usage, { currency: 'USD', input: 2, output: 10 }).totalCost, null);
  assert.equal(U.estimateCost(usage, { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }).totalCost, null);
  assert.equal(U.estimateCost(U.normalizeUsage(null), { currency: 'USD', input: 0, output: 0 }).totalCost, null);
  assert.equal(U.estimateCost(U.normalizeUsage({ prompt_tokens: 100, completion_tokens: 50 }), { currency: 'USD', input: 0, output: 0 }).totalCost, null);
  assert.equal(U.estimateCost(U.normalizeUsage({ prompt_tokens: 100, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 0 } }), { currency: 'USD', input: 0, output: 0 }).totalCost, 0);
});

test('summaries retain unknown usage and separate currencies without assuming exchange rates', () => {
  const usage = U.normalizeUsage({ prompt_tokens: 100, completion_tokens: 50 });
  const summary = U.summarize([
    { usage, cost: { currency: 'USD', totalCost: 1 } },
    { usage, cost: { currency: 'CNY', totalCost: 2 } },
    { usage: U.normalizeUsage(null), cost: { currency: 'USD', totalCost: null } }
  ]);
  assert.equal(summary.requests, 3); assert.equal(summary.usage.inputTokens, null);
  assert.deepEqual(summary.cost, { byCurrency: { USD: 1, CNY: 2 }, unknownRequests: 1 });
  assert.equal(U.summarize([{ usage }, { usage }]).usage.inputTokens, 200);
});

test('price multiplier scales rates, approxTotalCost provides upper bound when cache rates are missing, and cacheHitRate formats ratio', () => {
  const usage = U.normalizeUsage({ input: 200000, output: 200000, cacheRead: 700000, cacheWrite: 100000 }, { format: 'pi' });
  const half = U.estimateCost(usage, { currency: 'USD', input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5, multiplier: 0.5 });
  assert.equal(half.totalCost, 1.395);
  assert.equal(half.approxTotalCost, undefined);

  const partial = U.estimateCost(usage, { currency: 'CNY', input: 2, output: 3, multiplier: 0.5 });
  assert.equal(partial.totalCost, null);
  assert.equal(partial.approxTotalCost, 1.3);

  const noCacheBreakdown = U.estimateCost(U.normalizeUsage({ prompt_tokens: 1000000, completion_tokens: 500000 }), { currency: 'CNY', input: 2, output: 3 });
  assert.equal(noCacheBreakdown.totalCost, null);
  assert.equal(noCacheBreakdown.approxTotalCost, 3.5);

  assert.equal(U.cacheHitRate(usage), 70);
  assert.equal(U.cacheHitRate(U.normalizeUsage({ prompt_tokens: 1000, prompt_tokens_details: { cached_tokens: 0 } })), 0);
  assert.equal(U.cacheHitRate(U.normalizeUsage({ prompt_tokens: 1000 })), null);
});

test('run store maintains 90-day daily usage rollup without double-counting idempotent updates and clears cleanly', async () => {
  const RunStore = require('../extension/agent-run-store.js');
  const data = {};
  const storage = {
    get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => k in data).map(k => [k, structuredClone(data[k])])),
    set: async value => { Object.assign(data, structuredClone(value)); }
  };
  const store = RunStore.create({ storage });
  const now = Date.now();
  await store.append({ id: 'r1', at: now, status: 'completed', stage: 'llm', calls: 1, elapsedMs: 500,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: 50, uncachedInputTokens: 200 },
    cost: { currency: 'CNY', totalCost: 0.002 } });
  // Updating same id replaces its daily contribution instead of double-counting.
  await store.append({ id: 'r1', at: now, status: 'failed', stage: 'llm', calls: 1, elapsedMs: 600,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: 50, uncachedInputTokens: 200 },
    cost: { currency: 'CNY', totalCost: 0.002 } });
  // Engine stage increments engineCalls without inflating LLM requests.
  await store.append({ id: 'e1', at: now, status: 'completed', workflow: 'mortal-explain', stage: 'engine', engineCalls: 1, calls: 0, elapsedMs: 120, usage: {}, cost: {} });
  // Approximate cost goes into approxByCurrency.
  await store.append({ id: 'r2', at: now - 86400000, status: 'completed', stage: 'llm', calls: 1, elapsedMs: 400,
    usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null, uncachedInputTokens: null },
    cost: { currency: 'CNY', totalCost: null, approxTotalCost: 0.0055 } });

  const sum = await store.summary();
  assert.equal(sum.days, 2);
  assert.equal(sum.today.requests, 1);
  assert.equal(sum.today.engineCalls, 1);
  assert.equal(sum.today.inputTokens, 1000);
  assert.equal(sum.today.outputTokens, 200);
  assert.equal(sum.today.cacheHitRate, 80);
  assert.equal(sum.today.costByCurrency.CNY, 0.002);
  assert.equal(sum.total.requests, 2);
  assert.equal(sum.total.inputTokens, 3000);
  assert.equal(sum.total.cacheHitRate, 80);
  assert.equal(sum.total.approxByCurrency.CNY, 0.0055);

  await store.clear();
  const afterClear = await store.summary();
  assert.equal(afterClear.total.requests, 0);
  assert.equal(afterClear.days, 0);
  assert.deepEqual(afterClear.recentMatches, []);
});

test('run store aggregates per-match usage and distinguishes East vs South matches', async () => {
  const RunStore = require('../extension/agent-run-store.js');
  const db = {};
  const storage = {
    async get(keys) {
      const out = {};
      for (const k of Array.isArray(keys) ? keys : [keys]) if (k in db) out[k] = JSON.parse(JSON.stringify(db[k]));
      return out;
    },
    async set(patch) {
      for (const [k, v] of Object.entries(patch)) db[k] = JSON.parse(JSON.stringify(v));
    }
  };
  const store = RunStore.create({ storage });
  const t0 = Date.now() - 3600000;
  // Match A: East-only game
  await store.append({ id: 'a1', at: t0, status: 'completed', matchKey: 'match-east', roundWind: 0, calls: 1,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 400 }, cost: { currency: 'CNY', totalCost: 0.002 } });
  // Match B: Hanchan (East -> South)
  await store.append({ id: 'b1', at: t0 + 600000, status: 'completed', matchKey: 'match-south', roundWind: 0, calls: 1,
    usage: { inputTokens: 1500, outputTokens: 300, cacheReadTokens: 600 }, cost: { currency: 'CNY', totalCost: 0.003 } });
  await store.append({ id: 'b2', at: t0 + 1200000, status: 'completed', matchKey: 'match-south', roundWind: 1, calls: 1,
    usage: { inputTokens: 2500, outputTokens: 500, cacheReadTokens: 1400 }, cost: { currency: 'CNY', totalCost: 0.005 } });

  const sum = await store.summary();
  assert.equal(sum.recentMatches.length, 2);
  assert.equal(sum.recentMatches[0].matchType, '东风场');
  assert.equal(sum.recentMatches[0].requests, 1);
  assert.equal(sum.recentMatches[0].inputTokens, 1000);
  assert.equal(sum.recentMatches[1].matchType, '南风场');
  assert.equal(sum.recentMatches[1].requests, 2);
  assert.equal(sum.recentMatches[1].inputTokens, 4000);
  assert.equal(sum.recentMatches[1].outputTokens, 800);
  assert.equal(sum.recentMatches[1].cacheHitRate, 50);
});
