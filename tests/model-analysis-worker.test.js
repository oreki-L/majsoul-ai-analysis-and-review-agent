'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function independentWorker() {
  const context = vm.createContext({ AbortController, setTimeout, clearTimeout, TextDecoder, Uint8Array,
    MJAnalysis: require('../extension/analysis.js') });
  vm.runInContext(fs.readFileSync(require.resolve('../extension/model-analysis-worker.js'), 'utf8'), context);
  return context.MJModelAnalysisWorker;
}
test('analysis service can be injected without Chrome, background listeners, DOM or networking', async () => {
  const api = independentWorker(), reads = [], calls = { cancel: 0, pump: 0, reset: 0, runs: 0, discussions: 0 }, writes = [];
  const service = api.create({ storage: { get: () => new Promise(resolve => reads.push(resolve)), set: async v => writes.push(v) },
    permissions: { contains() { throw Error('must not reach permissions'); } }, fetchModel() { throw Error('must not reach network'); }, runtime: {},
    roundContexts: { reset: async () => { calls.reset++; } }, runStore: { clear: async () => { calls.runs++; } },
    discussions: { clear: async () => { calls.discussions++; } }, discussionReady: Promise.resolve(),
    memoryWorker: { cancel: () => { calls.cancel++; }, pump: () => { calls.pump++; } } });
  const first = service.analyze({}, 1), second = service.analyze({}, 2);
  assert.equal(service.busy(), true); assert.equal(reads.length, 2);
  const duplicate = await service.analyze({}, 1); assert.match(duplicate.error, /已有分析/);
  service.cancel(1); reads[0]({ modelConfig: { enabled: true } });
  assert.match((await first).error, /取消/); assert.equal(service.busy(), true);
  reads[1]({}); assert.match((await second).error, /配置并保存模型/); assert.equal(service.busy(), false);
  assert.equal(calls.cancel, 2); assert.equal(calls.pump, 2);
  await service.invalidate(false); assert.equal(calls.reset, 1); assert.equal(calls.runs, 0); assert.equal(calls.discussions, 0);
  await service.invalidate(); assert.equal(calls.reset, 2); assert.equal(calls.runs, 1); assert.equal(calls.discussions, 1);
  assert.equal(writes.length, 2); assert.notEqual(writes[0].agentConfigRevision, writes[1].agentConfigRevision);
  assert.equal((await service.prepare({ snapshot: null })).ok, false);
});

test('daily budget cap pauses automatic live calls while allowing manual-review and follow-up questions', async () => {
  const context = vm.createContext({
    AbortController, setTimeout, clearTimeout, TextDecoder, Uint8Array, URL,
    MJAnalysis: require('../extension/analysis.js'),
    MJModelEndpoint: require('../extension/adapters/model-endpoint.js'),
    MJModelUsage: require('../extension/model-usage.js'),
    MJModelSessionTransport: require('../extension/model-session-transport.js'),
    MJAgent: { run: async () => ({ result: { danger: [], efficiency: [], decision: { action: 'attack', tile: '1m', reasons: ['ok'] }, limitations: [] }, runtime: { name: 'test', turns: 1, toolCalls: 0 } }) }
  });
  vm.runInContext(fs.readFileSync(require.resolve('../extension/model-analysis-worker.js'), 'utf8'), context);

  let agentCalls = 0, lastTimeoutMs = null;
  context.MJAgent.run = async opts => {
    agentCalls++;
    lastTimeoutMs = opts?.timeoutMs ?? null;
    return { result: { danger: [], efficiency: [], decision: { action: 'attack', tile: '1m', reasons: ['ok'] }, limitations: [] }, runtime: { name: 'test', turns: 1, toolCalls: 0 } };
  };
  let dailySummary = { today: { inputTokens: 80000, outputTokens: 30000, costByCurrency: { CNY: 1.5 }, approxByCurrency: {} } };
  const modelConfig = {
    provider: 'chat', enabled: true, endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash',
    apiKey: 'k', maxTokens: 4096, timeoutSec: 45, pricing: { currency: 'CNY', input: 2, output: 3 },
    budget: { dailyCost: 1.0, dailyTokens: 100000 }
  };
  const service = context.MJModelAnalysisWorker.create({
    storage: { get: async () => ({ modelConfig, agentConfigRevision: 'rev1' }), set: async () => {} },
    permissions: { contains: async () => true },
    fetchModel: async () => { throw new Error('unexpected fetch'); },
    runtime: {},
    roundContexts: { observe: async () => ({ id: 's1' }), getContext: async () => ({ checkpoint: { position: {} } }), isCurrent: async () => true, appendExchange: async () => true, removeExchange: async () => {}, reset: async () => {} },
    runStore: { epoch: () => 1, append: async () => {}, clear: async () => {}, summary: async () => dailySummary },
    discussions: { clear: async () => {} },
    discussionReady: Promise.resolve(),
    memoryWorker: { cancel() {}, pump() {}, store: { pin: async () => ({ version: 0, entries: [] }) } }
  });
  const baseMessage = { provider: 'chat', task: 'combined', snapshot: { format: 'mj-analysis-v1', source: 'live', selfSeat: 0 } };

  // Automatic live call hits daily cost cap before hitting LLM.
  const blockedCost = await service.analyze({ ...baseMessage, lane: 'live' }, 1);
  assert.equal(blockedCost.ok, false);
  assert.match(blockedCost.error, /费用上限/);
  assert.equal(agentCalls, 0);

  // Automatic live call hits daily token cap when cost is below limit.
  dailySummary = { today: { inputTokens: 80000, outputTokens: 30000, costByCurrency: { CNY: 0.2 }, approxByCurrency: {} } };
  const blockedTokens = await service.analyze({ ...baseMessage, lane: 'live' }, 1);
  assert.equal(blockedTokens.ok, false);
  assert.match(blockedTokens.error, /Token 上限/);
  assert.equal(agentCalls, 0);

  // Manual review is never blocked by automatic daily budget and honors custom timeoutSec.
  const manualOk = await service.analyze({ ...baseMessage, lane: 'manual-review' }, 1);
  assert.equal(manualOk.ok, true);
  assert.equal(agentCalls, 1);
  assert.equal(lastTimeoutMs, 45000);

  // Follow-up question on live lane is never blocked by automatic daily budget.
  const questionOk = await service.analyze({ ...baseMessage, lane: 'live', question: '为什么打 1m？' }, 1);
  assert.equal(questionOk.ok, true);
  assert.equal(agentCalls, 2);
});
