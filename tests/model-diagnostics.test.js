const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../extension/model-diagnostics.js');
const config = { endpoint: 'http://127.0.0.1:3425/prefix/v1', model: 'provider/model', apiKey: 'PRIVATE_KEY', maxTokens: 8192 };
const response = value => new Response(JSON.stringify(value));
const tool = (change = {}) => ({ choices: [{ message: { tool_calls: [{ type: 'function', id: 'echo-1', function: { name: 'diagnostic_echo', arguments: '{"value":"ping"}', ...change } }], reasoning_content: 'PRIVATE_REASONING' } }] });
const final = value => ({ choices: [{ message: { content: JSON.stringify(value) } }] });
const message = (type = 'model:diagnose', extra = {}) => ({ type, requestId: 'test-1', config, ...extra });
function fixture(results, options = {}) {
  const calls = [], grants = [];
  const worker = D.create({ permissions: { contains: async value => { grants.push(value); return options.permission !== false; } },
    fetchModel: async (url, init) => { calls.push({ url, init }); const result = results.shift(); if (result instanceof Error) throw result; return response(result); }, ...options });
  return { ...worker, calls, grants };
}
test('diagnostic reuses transport for exactly two artificial tool/final turns without history', async () => {
  const w = fixture([tool(), final({ ok: true, echo: 'pong' })]);
  const result = await w.run(message('model:diagnose', { snapshot: 'PRIVATE_HAND', history: 'PRIVATE_HISTORY' }));
  assert.equal(result.ok, true); assert.deepEqual(result.checks, { connection: true, tools: true, json: true });
  assert.equal(w.calls.length, 2);
  assert.deepEqual(w.grants, [{ origins: ['http://127.0.0.1/*'] }]);
  for (const { url, init } of w.calls) {
    assert.equal(url, 'http://127.0.0.1:3425/prefix/v1/chat/completions');
    assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit');
    const body = JSON.parse(init.body); assert.equal(body.stream, false); assert.equal(body.max_tokens, 1024);
    assert.equal(body.model, config.model); assert.doesNotMatch(init.body, /PRIVATE_HAND|PRIVATE_HISTORY/);
  }
  const second = JSON.parse(w.calls[1].init.body);
  assert.equal(second.tools, undefined); assert.equal(second.messages[2].reasoning_content, 'PRIVATE_REASONING');
  assert.deepEqual(second.messages[3], { role: 'tool', tool_call_id: 'echo-1', content: '{"value":"pong"}' });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});
test('the resolved protocol owns both request and response encoding for a gateway', () => {
  const endpoint = require('../extension/adapters/model-endpoint.js');
  const transport = require('../extension/model-session-transport.js');
  const selected = Object.freeze({ endpoint: 'https://gateway.invalid/v1/messages', model: 'fixture', apiProtocol: 'openai-responses' });
  const resolved = endpoint.resolveConfig(selected);
  const body = transport.body({ messages: [] }, resolved, endpoint.outputOptions(resolved));
  assert.deepEqual(body.input, []);
  const otherResponse = { type: 'message', content: [{ type: 'text', text: 'other protocol' }] };
  assert.throws(() => transport.result(otherResponse, false, resolved));
  assert.equal(transport.rawPreview(otherResponse, resolved).content, null);
  assert.equal(transport.result(otherResponse).text, 'other protocol');
});

test('permission denial and invalid config prevent any network access', async () => {
  const w = fixture([], { permission: false }); assert.equal((await w.run(message())).code, 'PERMISSION'); assert.equal(w.calls.length, 0);
  for (const invalid of [{ endpoint: 'http://remote.invalid' }, { endpoint: config.endpoint, apiKey: {} }]) {
    assert.equal((await w.run(message('model:diagnose', { config: invalid }))).code, 'INVALID');
  }
  assert.equal((await w.run(message('model:diagnose', { requestId: '<bad>' }))).code, 'INVALID');
});
test('strict function arguments and final minimal JSON are required', async () => {
  for (const bad of [tool({ name: 'delete_files' }), tool({ arguments: '{"value":"ping","extra":true}' }), final({ ok: true, echo: 'pong' })]) {
    const w = fixture([bad]); assert.equal((await w.run(message())).code, 'TOOLS'); assert.equal(w.calls.length, 1);
  }
  for (const value of [{ ok: true }, { ok: true, echo: 'pong', extra: 'PRIVATE' }, { ok: false, echo: 'pong' }]) {
    const w = fixture([tool(), final(value)]); assert.equal((await w.run(message())).code, 'JSON');
  }
});
test('upstream response bodies, network errors and malformed output never leak', async () => {
  for (const options of [
    { fetchModel: async () => { throw new Error('PRIVATE_KEY upstream URL'); } },
    { fetchModel: async () => new Response('PRIVATE_KEY', { status: 401 }) },
    { fetchModel: async () => new Response('PRIVATE_KEY') },
    { fetchModel: async () => new Response('a'.repeat(256 * 1024 + 1)) }
  ]) {
    const w = fixture([], options), result = await w.run(message());
    assert.equal(result.ok, false); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_KEY|upstream URL/);
  }
});
test('discovery preserves base/port, sanitizes and caps returned fields', async () => {
  const w = fixture([{ name: 'Magpie', version: '0.1.2183', secret: 'PRIVATE' }, { data: [{ id: 'a', apiKey: 'PRIVATE' }, { id: 'a' }, { id: '\ninvalid' }, ...Array.from({ length: 250 }, (_, i) => ({ id: 'model/' + i }))] }]);
  assert.deepEqual((await w.run(message('model:discover', { action: 'hello' }))).hello, { service: 'magpie', version: '0.1.2183' });
  assert.equal(w.calls[0].url, 'http://127.0.0.1:3425/api/hello');
  const result = await w.run(message('model:discover', { action: 'models' }));
  assert.equal(w.calls[1].url, 'http://127.0.0.1:3425/prefix/v1/models');
  assert.equal(result.models.length, 200); assert.deepEqual(result.models[0], { id: 'a' }); assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  const unknown = fixture([{ name: 'other' }, { models: ['cc-switch'] }]);
  assert.equal((await unknown.run(message('model:discover', { action: 'hello' }))).code, 'IDENTITY');
  assert.equal((await unknown.run(message('model:discover', { action: 'models' }))).code, 'RESPONSE');
});
test('cancellation covers preflight, prevents stale continuation and enforces single request', async () => {
  let grant;
  const w = fixture([], { permissions: { contains: () => new Promise(resolve => { grant = resolve; }) } });
  const running = w.run(message());
  assert.equal((await w.run(message('model:diagnose', { requestId: 'other' }))).code, 'BUSY');
  assert.equal(w.cancel('other'), false); assert.equal(w.cancel('test-1'), true);
  assert.equal((await running).code, 'CANCELLED'); grant(true); await Promise.resolve(); assert.equal(w.calls.length, 0);
});
test('timeout completes even when transport ignores abort', async () => {
  const w = fixture([], { timeoutMs: 5, fetchModel: () => new Promise(() => {}) });
  assert.equal((await w.run(message())).code, 'TIMEOUT'); assert.equal(w.cancel(), false);
});


test('HTTP errors distinguish authentication and model problems without returning server content', async () => {
  for (const [status, code] of [[401, 'AUTH'], [403, 'AUTH'], [404, 'MODEL'], [422, 'MODEL'], [503, 'HTTP']]) {
    const w = fixture([], { fetchModel: async () => new Response('PRIVATE_KEY upstream secret', { status }) });
    const result = await w.run(message()); assert.equal(result.code, code); assert.doesNotMatch(JSON.stringify(result), /PRIVATE|upstream/);
  }
});

test('model display names remain bounded optional labels and IDs remain exact', async () => {
  const w = fixture([{ data: [{ id: 'provider/model', display_name: 'Fixed model' }, { id: ' route group ', display_name: 'bad\nname' }] }]);
  const result = await w.run(message('model:discover', { action: 'models' }));
  assert.deepEqual(result.models, [{ id: 'provider/model', name: 'Fixed model' }, { id: ' route group ' }]);
});

test('CC Switch Codex discovery is explicit and preserves slug IDs without inferring standard schemas', async () => {
  const payload = { models: [{ slug: 'ccs-mock/vendor/model', display_name: 'Mock', private: 'PRIVATE' }, { slug: 'ccs-mock/vendor/model' }, { slug: 'bad\nmodel' }] };
  const w = fixture([payload, payload, { data: [{ id: 'standard' }] }, { models: [] }, { models: [{ id: 'wrong-schema' }] }]);
  const cc = () => message('model:discover', { action: 'cc-switch-models' });
  const result = await w.run(cc()); assert.deepEqual(result.models, [{ id: 'ccs-mock/vendor/model', name: 'Mock' }]);
  assert.equal(w.calls[0].url, 'http://127.0.0.1:3425/prefix/v1/models');
  assert.equal(w.calls[0].init.headers.Authorization, 'Bearer PRIVATE_KEY');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.equal((await w.run(message('model:discover', { action: 'models' }))).code, 'RESPONSE');
  assert.equal((await w.run(cc())).code, 'RESPONSE');
  assert.deepEqual((await w.run(cc())).models, []);
  assert.equal((await w.run(cc())).code, 'RESPONSE');
});

test('CC Switch directory bounds, errors and aborts use the common discovery limits', async () => {
  const cc = () => message('model:discover', { action: 'cc-switch-models', config: { ...config, apiKey: '' } });
  const w = fixture([{ models: Array.from({ length: 1100 }, (_, i) => ({ slug: 'ccs-mock/model-' + i })) }, { models: [{ slug: 'x'.repeat(201) }] }, { models: [], data: [] }]);
  assert.equal((await w.run(cc())).models.length, 200); assert.equal(w.calls[0].init.headers.Authorization, undefined);
  assert.equal((await w.run(cc())).code, 'RESPONSE'); assert.equal((await w.run(cc())).code, 'RESPONSE');
  for (const [status, code] of [[401, 'AUTH'], [404, 'MODEL']]) {
    assert.equal((await fixture([], { fetchModel: async () => new Response('PRIVATE', { status }) }).run(cc())).code, code);
  }
  assert.equal((await fixture([], { fetchModel: async () => new Response('x'.repeat(256 * 1024 + 1)) }).run(cc())).code, 'RESPONSE');
  const slow = fixture([], { fetchModel: () => new Promise(() => {}) });
  const running = slow.run(cc()); await Promise.resolve(); slow.cancel('test-1'); assert.equal((await running).code, 'CANCELLED');
});

test('multi-provider options handle Qwen empty content, OpenAI max_completion_tokens, Gemini, Zhipu, Kimi and Doubao', () => {
  const Endpoint = require('../extension/adapters/model-endpoint.js');
  const Transport = require('../extension/model-session-transport.js');

  // Qwen / DashScope: enable_thinking + non-null empty string content on assistant tool_calls
  const qwenOff = Endpoint.outputOptions({ endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', thinking: false });
  assert.deepEqual(qwenOff, { max_tokens: 8192, enable_thinking: false });
  const qwenOn = Endpoint.outputOptions({ endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-max', thinking: true });
  assert.deepEqual(qwenOn, { max_tokens: 32768, enable_thinking: true });
  const msgs = Transport.messages({
    systemPrompt: 'sys',
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'compare_discards', arguments: {} }] },
      { role: 'toolResult', toolCallId: 'c1', content: '{}' }
    ]
  });
  assert.equal(msgs[2].content, '');

  // OpenAI GPT-5 / o4-mini: max_completion_tokens instead of max_tokens + reasoning_effort when thinking enabled
  const oai = Endpoint.outputOptions({ endpoint: 'https://api.openai.com/v1', model: 'gpt-5.4', thinking: true });
  assert.deepEqual(oai, { max_completion_tokens: 32768, reasoning_effort: 'medium' });
  assert.equal('max_tokens' in oai, false);
  assert.equal(Endpoint.isThinkingEnabled(oai), true);

  // Gemini, Kimi, Zhipu, Doubao
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3-flash', thinking: true }), { max_tokens: 32768, reasoning_effort: 'medium' });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://api.moonshot.cn/v1', model: 'kimi-k3', thinking: true }), { max_tokens: 32768, reasoning_effort: 'medium' });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.3', thinking: false }), { max_tokens: 8192 });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.3', thinking: true }), { max_tokens: 32768, thinking: { type: 'enabled' } });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-1.8', thinking: true }), { max_tokens: 32768, thinking: { type: 'enabled' } });

  // Thinking effort (low / medium / high)
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://api.openai.com/v1', model: 'gpt-5.4', thinking: true, thinkingEffort: 'low' }), { max_completion_tokens: 32768, reasoning_effort: 'low' });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://api.openai.com/v1/responses', model: 'gpt-5.4', apiProtocol: 'openai-responses', thinking: true, thinkingEffort: 'high' }), { max_output_tokens: 32768, reasoning: { effort: 'high' } });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://api.anthropic.com', model: 'claude-sonnet-4-6', apiProtocol: 'anthropic', thinking: true, thinkingEffort: 'low' }), { max_tokens: 32768, thinking: { type: 'enabled', budget_tokens: 4096 } });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://api.anthropic.com', model: 'claude-sonnet-4-6', apiProtocol: 'anthropic', thinking: true, thinkingEffort: 'high' }), { max_tokens: 32768, thinking: { type: 'enabled', budget_tokens: 24576 } });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash', apiProtocol: 'gemini', thinking: true, thinkingEffort: 'low' }), { maxOutputTokens: 32768, thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } });
  assert.deepEqual(Endpoint.outputOptions({ endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-max', thinking: true, thinkingEffort: 'low' }), { max_tokens: 32768, enable_thinking: true, thinking_budget: 2048 });
});

test('Anthropic native /v1/messages protocol handles headers, model discovery, tool_use + thinkingBlocks replay and usage', async () => {
  const Usage = require('../extension/model-usage.js');
  const anthropicConfig = { endpoint: 'https://api.anthropic.com', model: 'claude-sonnet-4-6', apiKey: 'sk-ant-test', apiProtocol: 'anthropic', thinking: true };
  const thinkingBlock = { type: 'thinking', thinking: 'internal step', signature: 'sig-123' };
  const w = fixture([
    { data: [{ id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' }] },
    { type: 'message', stop_reason: 'tool_use', content: [thinkingBlock, { type: 'tool_use', id: 'toolu_1', name: 'diagnostic_echo', input: { value: 'ping' } }], usage: { input_tokens: 120, output_tokens: 40 } },
    { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true,"echo":"pong"}' }], usage: { input_tokens: 180, output_tokens: 20 } }
  ]);

  const discovered = await w.run(message('model:discover', { action: 'models', config: anthropicConfig }));
  assert.equal(discovered.ok, true);
  assert.equal(w.calls[0].url, 'https://api.anthropic.com/v1/models');
  assert.equal(w.calls[0].init.headers['x-api-key'], 'sk-ant-test');
  assert.equal(w.calls[0].init.headers['anthropic-version'], '2023-06-01');
  assert.equal(w.calls[0].init.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(w.calls[0].init.headers.Authorization, undefined);
  assert.deepEqual(discovered.models, [{ id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' }]);

  const diag = await w.run(message('model:diagnose', { config: anthropicConfig }));
  assert.equal(diag.ok, true);
  assert.equal(w.calls[1].url, 'https://api.anthropic.com/v1/messages');
  const turn1 = JSON.parse(w.calls[1].init.body);
  assert.equal(turn1.model, 'claude-sonnet-4-6');
  assert.equal(typeof turn1.system, 'string');
  assert.equal(turn1.max_tokens, 2048);
  assert.deepEqual(turn1.thinking, { type: 'enabled', budget_tokens: 1024 });
  assert.equal(turn1.tools[0].input_schema.type, 'object');
  const turn2 = JSON.parse(w.calls[2].init.body);
  assert.equal(turn2.max_tokens, 2048);
  assert.deepEqual(turn2.thinking, turn1.thinking);
  assert.equal(turn2.messages[1].role, 'assistant');
  assert.deepEqual(turn2.messages[1].content[0], thinkingBlock);
  assert.equal(turn2.messages[1].content[1].type, 'tool_use');
  assert.equal(turn2.messages[2].role, 'user');
  assert.equal(turn2.messages[2].content[0].type, 'tool_result');
  assert.equal(turn2.messages[2].content[0].tool_use_id, 'toolu_1');

  // Anthropic usage without cache_* keys normalizes inputTokens cleanly
  const normalized = Usage.normalizeUsage({ usage: { input_tokens: 180, output_tokens: 20 } }, { format: 'anthropic' });
  assert.deepEqual(normalized, { inputTokens: 180, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: null, uncachedInputTokens: 180 });
});

test('Anthropic preserves thinking while respecting the actual per-turn token cap', async () => {
  const Endpoint = require('../extension/adapters/model-endpoint.js');
  const Transport = require('../extension/model-session-transport.js');
  const config = { endpoint: 'https://api.anthropic.com', apiProtocol: 'anthropic', model: 'claude-sonnet-4-6', thinking: true, maxTokens: 32768 };
  const options = Endpoint.outputOptions(config);
  assert.deepEqual(options.thinking, { type: 'enabled', budget_tokens: 16384 });
  for (const [turnLimit, expectedMax, expectedBudget] of [[40000, 32768, 16384], [6000, 6000, 3000], [1025, 1025, 1024]]) {
    const payload = Transport.body({ maxTokens: turnLimit }, config, options);
    assert.equal(payload.max_tokens, expectedMax);
    assert.deepEqual(payload.thinking, { type: 'enabled', budget_tokens: expectedBudget });
  }
  assert.throws(() => Transport.body({ maxTokens: 1024 }, config, options), /本轮输出上限须大于 1024/);

  const diagnostic = fixture([]);
  const result = await diagnostic.run(message('model:diagnose', { config: { ...config, maxTokens: 1024 } }));
  assert.equal(result.code, 'THINKING_BUDGET');
  assert.match(result.error, /输出上限须大于 1024/);
  assert.equal(diagnostic.calls.length, 0);
});

test('OpenAI Responses protocol handles /v1/responses, reasoning replay, function_call_output and model discovery', async () => {
  const responsesConfig = { endpoint: 'https://api.openai.com/v1/responses', model: 'gpt-5.4', apiKey: 'sk-oai-test', thinking: true };
  const reasoningItem = { id: 'rs_1', type: 'reasoning', summary: [] };
  const w = fixture([
    { data: [{ id: 'gpt-5.4' }] },
    { status: 'completed', output: [reasoningItem, { type: 'function_call', call_id: 'call_resp_1', name: 'diagnostic_echo', arguments: '{"value":"ping"}' }] },
    { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"ok":true,"echo":"pong"}' }] }] }
  ]);

  const discovered = await w.run(message('model:discover', { action: 'models', config: responsesConfig }));
  assert.equal(discovered.ok, true);
  assert.equal(w.calls[0].url, 'https://api.openai.com/v1/models');
  assert.equal(w.calls[0].init.headers.Authorization, 'Bearer sk-oai-test');

  const diag = await w.run(message('model:diagnose', { config: responsesConfig }));
  assert.equal(diag.ok, true);
  assert.equal(w.calls[1].url, 'https://api.openai.com/v1/responses');
  const turn1 = JSON.parse(w.calls[1].init.body);
  assert.equal(turn1.store, false);
  assert.equal(turn1.max_output_tokens, 1024);
  assert.deepEqual(turn1.reasoning, { effort: 'medium' });
  assert.equal(typeof turn1.instructions, 'string');
  assert.equal(turn1.tools[0].name, 'diagnostic_echo');
  const turn2 = JSON.parse(w.calls[2].init.body);
  assert.deepEqual(turn2.input[1], reasoningItem);
  assert.equal(turn2.input[2].type, 'function_call');
  assert.equal(turn2.input[2].call_id, 'call_resp_1');
  assert.equal(turn2.input[3].type, 'function_call_output');
  assert.equal(turn2.input[3].call_id, 'call_resp_1');
});

test('Gemini native protocol handles x-goog-api-key, /v1beta/models, schema sanitization, thoughtSignature replay and usageMetadata', async () => {
  const Usage = require('../extension/model-usage.js');
  const geminiConfig = { endpoint: 'https://generativelanguage.googleapis.com', model: 'gemini-3-flash', apiKey: 'AIza-test-key', thinking: true };
  const fnPart = { functionCall: { name: 'diagnostic_echo', args: { value: 'ping' } }, thoughtSignature: 'sig-gemini-xyz' };
  const w = fixture([
    { models: [{ name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash' }, { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' }] },
    { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ thought: true, text: 'checking tool' }, fnPart] } }] },
    { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: '{"ok":true,"echo":"pong"}' }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 25, thoughtsTokenCount: 75, cachedContentTokenCount: 100 } }
  ]);

  const discovered = await w.run(message('model:discover', { action: 'models', config: geminiConfig }));
  assert.equal(discovered.ok, true);
  assert.equal(w.calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models');
  assert.equal(w.calls[0].init.headers['x-goog-api-key'], 'AIza-test-key');
  assert.equal(w.calls[0].init.headers.Authorization, undefined);
  assert.deepEqual(discovered.models, [{ id: 'gemini-3-flash', name: 'Gemini 3 Flash' }, { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }]);

  const diag = await w.run(message('model:diagnose', { config: geminiConfig }));
  assert.equal(diag.ok, true);
  assert.equal(w.calls[1].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash:generateContent');
  const turn1 = JSON.parse(w.calls[1].init.body);
  assert.equal(typeof turn1.systemInstruction.parts[0].text, 'string');
  assert.equal('additionalProperties' in turn1.tools[0].functionDeclarations[0].parameters, false);
  assert.deepEqual(turn1.generationConfig, { maxOutputTokens: 1024, thinkingConfig: { includeThoughts: true } });
  const turn2 = JSON.parse(w.calls[2].init.body);
  assert.equal(turn2.contents[1].role, 'model');
  assert.deepEqual(turn2.contents[1].parts[1], fnPart);
  assert.equal(turn2.contents[2].role, 'user');
  assert.equal(turn2.contents[2].parts[0].functionResponse.name, 'diagnostic_echo');
  assert.deepEqual(turn2.contents[2].parts[0].functionResponse.response, { value: 'pong' });

  const normalized = Usage.normalizeUsage({ usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 25, thoughtsTokenCount: 75, cachedContentTokenCount: 100 } }, { format: 'gemini' });
  assert.deepEqual(normalized, { inputTokens: 300, outputTokens: 100, cacheReadTokens: 100, cacheWriteTokens: 0, reasoningTokens: 75, uncachedInputTokens: 200 });
});
