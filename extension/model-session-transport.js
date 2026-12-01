(function (root) {
  'use strict';
  const text = content => typeof content === 'string' ? content : (content || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
  function protocolOf(config) {
    if (['anthropic', 'openai-responses', 'gemini', 'openai-chat'].includes(config?.apiProtocol)) return config.apiProtocol;
    if (typeof config?.endpoint === 'string') {
      try {
        const u = new URL(config.endpoint.trim());
        const path = u.pathname.replace(/\/+$/, '').toLowerCase();
        if (path.endsWith('/chat/completions')) return 'openai-chat';
        if (path.endsWith('/responses')) return 'openai-responses';
        if (path.endsWith('/messages') || path.endsWith('/anthropic') || path.endsWith('/anthropic/v1')) return 'anthropic';
        if (u.hostname === 'api.anthropic.com') return 'anthropic';
        if (/:generatecontent$/i.test(path)) return 'gemini';
        if (u.hostname === 'generativelanguage.googleapis.com' && !path.includes('/openai')) return 'gemini';
      } catch (_) {}
    }
    return 'openai-chat';
  }
  function sanitizeGeminiSchema(schema) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
    const out = {};
    for (const [k, v] of Object.entries(schema)) {
      if (k === 'additionalProperties' || k === '$schema') continue;
      if (k === 'properties' && v && typeof v === 'object') {
        out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, sanitizeGeminiSchema(pv)]));
      } else if (k === 'items' && v && typeof v === 'object') {
        out.items = sanitizeGeminiSchema(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }
  function responsesInput(request) {
    const out = [];
    for (const item of request.messages || []) {
      if (item.role === 'user') {
        out.push({ role: 'user', content: text(item.content) });
      } else if (item.role === 'assistant') {
        const calls = (Array.isArray(item.content) ? item.content : []).filter(x => x.type === 'toolCall');
        if (calls.length && Array.isArray(item.reasoningItems)) {
          for (const ri of item.reasoningItems) if (ri && typeof ri === 'object') out.push(ri);
        }
        const assistantText = text(item.content);
        if (assistantText) out.push({ role: 'assistant', content: assistantText });
        for (const c of calls) {
          out.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.arguments && typeof c.arguments === 'object' ? c.arguments : {}) });
        }
      } else if (item.role === 'toolResult') {
        out.push({ type: 'function_call_output', call_id: item.toolCallId, output: text(item.content) });
      }
    }
    return out;
  }
  function geminiContents(request) {
    const out = [];
    const callNames = new Map();
    let pendingResponses = [];
    const flushResponses = () => {
      if (!pendingResponses.length) return;
      out.push({ role: 'user', parts: pendingResponses });
      pendingResponses = [];
    };
    for (const item of request.messages || []) {
      if (item.role === 'toolResult') {
        const rawText = text(item.content);
        let parsed = rawText;
        try { parsed = JSON.parse(rawText); } catch (_) {}
        pendingResponses.push({
          functionResponse: {
            name: callNames.get(item.toolCallId) || item.toolName || 'tool',
            response: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { result: parsed }
          }
        });
        continue;
      }
      flushResponses();
      if (item.role === 'user') {
        out.push({ role: 'user', parts: [{ text: text(item.content) }] });
      } else if (item.role === 'assistant') {
        const calls = (Array.isArray(item.content) ? item.content : []).filter(x => x.type === 'toolCall');
        for (const c of calls) if (c.id && c.name) callNames.set(c.id, c.name);
        if (calls.length && Array.isArray(item.geminiParts) && item.geminiParts.length) {
          out.push({ role: 'model', parts: item.geminiParts });
          continue;
        }
        const parts = [];
        const assistantText = text(item.content);
        if (assistantText) parts.push({ text: assistantText });
        for (const c of calls) {
          parts.push({ functionCall: { name: c.name, args: c.arguments && typeof c.arguments === 'object' ? c.arguments : {} } });
        }
        if (parts.length) out.push({ role: 'model', parts });
      }
    }
    flushResponses();
    return out;
  }
  function messages(request) {
    const out = [{ role: 'system', content: request.systemPrompt }];
    for (const item of request.messages || []) {
      if (item.role === 'user') out.push({ role: 'user', content: text(item.content) });
      if (item.role === 'assistant') {
        const calls = (Array.isArray(item.content) ? item.content : []).filter(x => x.type === 'toolCall');
        // Empty string (never null) satisfies strict OpenAI-compatible gateways such as DashScope/Qwen.
        out.push({ role: 'assistant', content: text(item.content) || '',
          // DeepSeek/Kimi/Zhipu thinking + tools requires replaying reasoning for tool turns.
          // These messages exist only inside the current Pi run, not round history.
          ...(calls.length && typeof item.reasoning_content === 'string' ? { reasoning_content: item.reasoning_content } : {}),
          ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) } : {}) });
      }
      if (item.role === 'toolResult') out.push({ role: 'tool', tool_call_id: item.toolCallId, content: text(item.content) });
    }
    return out;
  }
  function anthropicMessages(request) {
    const out = [];
    let pendingToolResults = [];
    const flushToolResults = () => {
      if (!pendingToolResults.length) return;
      out.push({ role: 'user', content: pendingToolResults });
      pendingToolResults = [];
    };
    for (const item of request.messages || []) {
      if (item.role === 'toolResult') {
        pendingToolResults.push({ type: 'tool_result', tool_use_id: item.toolCallId, content: text(item.content) });
        continue;
      }
      flushToolResults();
      if (item.role === 'user') {
        out.push({ role: 'user', content: text(item.content) });
      } else if (item.role === 'assistant') {
        const blocks = [];
        const calls = (Array.isArray(item.content) ? item.content : []).filter(x => x.type === 'toolCall');
        if (calls.length && Array.isArray(item.thinkingBlocks)) {
          for (const tb of item.thinkingBlocks) if (tb && typeof tb === 'object') blocks.push(tb);
        }
        const assistantText = text(item.content);
        if (assistantText) blocks.push({ type: 'text', text: assistantText });
        for (const c of calls) {
          blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments && typeof c.arguments === 'object' ? c.arguments : {} });
        }
        if (blocks.length) out.push({ role: 'assistant', content: blocks });
      }
    }
    flushToolResults();
    return out;
  }
  function body(request, config, outputOptions) {
    const options = { ...(outputOptions || {}) };
    for (const key of ['max_tokens', 'max_completion_tokens', 'max_output_tokens', 'maxOutputTokens']) {
      if (Number.isFinite(options[key]) && Number.isFinite(request.maxTokens)) options[key] = Math.min(options[key], request.maxTokens);
    }
    const proto = protocolOf(config);
    if (proto === 'anthropic') {
      const maxTokens = Number.isFinite(options.max_tokens) ? options.max_tokens : (Number.isFinite(request.maxTokens) ? request.maxTokens : 8192);
      const payload = {
        model: config.model,
        max_tokens: maxTokens,
        ...(request.systemPrompt ? { system: request.systemPrompt } : {}),
        messages: anthropicMessages(request),
        ...(request.tools?.length ? { tools: request.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) } : {})
      };
      if (options.thinking?.type === 'enabled' && Number.isInteger(options.thinking.budget_tokens) && maxTokens > options.thinking.budget_tokens) {
        payload.thinking = options.thinking;
      }
      return payload;
    }
    if (proto === 'openai-responses') {
      const maxOut = Number.isFinite(options.max_output_tokens) ? options.max_output_tokens : (Number.isFinite(request.maxTokens) ? request.maxTokens : 8192);
      return {
        model: config.model,
        store: false,
        max_output_tokens: maxOut,
        ...(options.reasoning ? { reasoning: options.reasoning } : {}),
        ...(request.systemPrompt ? { instructions: request.systemPrompt } : {}),
        input: responsesInput(request),
        ...(request.tools?.length ? { tools: request.tools.map(tool => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters })) } : {})
      };
    }
    if (proto === 'gemini') {
      const maxOut = Number.isFinite(options.maxOutputTokens) ? options.maxOutputTokens : (Number.isFinite(request.maxTokens) ? request.maxTokens : 8192);
      return {
        ...(request.systemPrompt ? { systemInstruction: { parts: [{ text: request.systemPrompt }] } } : {}),
        contents: geminiContents(request),
        ...(request.tools?.length ? { tools: [{ functionDeclarations: request.tools.map(tool => ({ name: tool.name, description: tool.description, parameters: sanitizeGeminiSchema(tool.parameters) })) }] } : {}),
        generationConfig: {
          maxOutputTokens: maxOut,
          ...(options.thinkingConfig ? { thinkingConfig: options.thinkingConfig } : {})
        }
      };
    }
    return { model: config.model, stream: false, ...options, messages: messages(request),
      ...(request.tools?.length ? { tools: request.tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })) } : {}) };
  }
  function parseResponsesResult(data, allowTools = false) {
    if (data?.error) throw new Error('模型接口返回错误，未提供有效分析，请检查服务状态与模型配置。');
    if (data?.status === 'incomplete') {
      const reason = data?.incomplete_details?.reason;
      if (reason === 'max_output_tokens') throw new Error('模型输出达到长度上限，未完成分析。');
      if (reason === 'content_filter') throw new Error('模型输出被服务过滤，未完成分析。');
    }
    const output = Array.isArray(data?.output) ? data.output : [];
    const reasoningItems = output.filter(item => item?.type === 'reasoning');
    const textParts = output.filter(item => item?.type === 'message')
      .flatMap(item => Array.isArray(item.content) ? item.content : [])
      .filter(part => (part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string')
      .map(part => part.text);
    const joinedText = textParts.length ? textParts.join('\n') : (typeof data?.output_text === 'string' ? data.output_text : '');
    const fnItems = output.filter(item => item?.type === 'function_call');
    if (fnItems.length) {
      if (!allowTools) throw new Error('当前请求未开启工具调用，或已到最终回答轮。');
      if (fnItems.length > 4) throw new Error('模型工具调用数量无效。');
      const ids = new Set();
      const calls = fnItems.map(item => {
        const callId = item.call_id || item.id;
        if (typeof callId !== 'string' || !callId || callId.length > 200 || ids.has(callId) ||
            typeof item.name !== 'string' || !/^[a-z_]{1,64}$/.test(item.name) ||
            typeof item.arguments !== 'string' || item.arguments.length > 8000) {
          throw new Error('模型工具调用格式无效。');
        }
        ids.add(callId);
        let args; try { args = JSON.parse(item.arguments); } catch (_) { throw new Error('模型工具参数不是有效 JSON。'); }
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('模型工具参数无效。');
        return { id: callId, name: item.name, arguments: args };
      });
      return { text: joinedText, toolCalls: calls, ...(reasoningItems.length ? { reasoningItems } : {}) };
    }
    if (!joinedText.trim()) {
      if (reasoningItems.length) throw new Error('模型仅返回思考内容，未生成最终分析。');
      throw new Error('模型响应正文为空或格式不兼容，未取得分析结果。');
    }
    if (joinedText.length > 32000) throw new Error('模型分析结果过长，请重试。');
    return { text: joinedText };
  }
  function parseGeminiResult(data, allowTools = false) {
    if (data?.error) throw new Error('模型接口返回错误，未提供有效分析，请检查服务状态与模型配置。');
    const cand = Array.isArray(data?.candidates) ? data.candidates[0] : null;
    const finish = cand?.finishReason;
    if (finish === 'MAX_TOKENS') throw new Error('模型输出达到长度上限，未完成分析。');
    if (['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(finish)) throw new Error('模型输出被服务过滤，未完成分析。');
    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    const thoughtParts = parts.filter(p => p?.thought === true);
    const textParts = parts.filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text);
    const joinedText = textParts.join('\n');
    const fnParts = parts.filter(p => p?.functionCall && typeof p.functionCall === 'object');
    if (fnParts.length) {
      if (!allowTools) throw new Error('当前请求未开启工具调用，或已到最终回答轮。');
      if (fnParts.length > 4) throw new Error('模型工具调用数量无效。');
      const calls = fnParts.map((part, idx) => {
        const fc = part.functionCall;
        const args = fc.args === undefined ? {} : fc.args;
        if (typeof fc.name !== 'string' || !/^[a-z_]{1,64}$/.test(fc.name) ||
            !args || typeof args !== 'object' || Array.isArray(args) || JSON.stringify(args).length > 8000) {
          throw new Error('模型工具调用格式无效。');
        }
        return { id: typeof fc.id === 'string' && fc.id ? fc.id : 'gemini-call-' + idx, name: fc.name, arguments: args };
      });
      return { text: joinedText, toolCalls: calls, geminiParts: parts };
    }
    if (!joinedText.trim()) {
      if (thoughtParts.length) throw new Error('模型仅返回思考内容，未生成最终分析。');
      throw new Error('模型响应正文为空或格式不兼容，未取得分析结果。');
    }
    if (joinedText.length > 32000) throw new Error('模型分析结果过长，请重试。');
    return { text: joinedText };
  }
  function parseAnthropicResult(data, allowTools = false) {
    if (data?.type === 'error' || data?.error) throw new Error('模型接口返回错误，未提供有效分析，请检查服务状态与模型配置。');
    const stop = data?.stop_reason;
    if (stop === 'max_tokens') throw new Error('模型输出达到长度上限，未完成分析。');
    if (stop === 'refusal') throw new Error('模型输出被服务过滤，未完成分析。');
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const thinkingBlocks = blocks.filter(b => b && (b.type === 'thinking' || b.type === 'redacted_thinking'));
    const textParts = blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text);
    const joinedText = textParts.join('\n');
    const toolBlocks = blocks.filter(b => b?.type === 'tool_use');
    if (toolBlocks.length) {
      if (!allowTools) throw new Error('当前请求未开启工具调用，或已到最终回答轮。');
      if (toolBlocks.length > 4) throw new Error('模型工具调用数量无效。');
      const ids = new Set();
      const calls = toolBlocks.map(block => {
        if (typeof block.id !== 'string' || !block.id || block.id.length > 200 || ids.has(block.id) ||
            typeof block.name !== 'string' || !/^[a-z_]{1,64}$/.test(block.name) ||
            !block.input || typeof block.input !== 'object' || Array.isArray(block.input)) {
          throw new Error('模型工具调用格式无效。');
        }
        const encoded = JSON.stringify(block.input);
        if (encoded.length > 8000) throw new Error('模型工具调用格式无效。');
        ids.add(block.id);
        return { id: block.id, name: block.name, arguments: block.input };
      });
      return { text: joinedText, toolCalls: calls, ...(thinkingBlocks.length ? { thinkingBlocks } : {}) };
    }
    if (!joinedText.trim()) {
      if (thinkingBlocks.length) throw new Error('模型仅返回思考内容，未生成最终分析。');
      throw new Error('模型响应正文为空或格式不兼容，未取得分析结果。');
    }
    if (joinedText.length > 32000) throw new Error('模型分析结果过长，请重试。');
    return { text: joinedText };
  }
  function result(data, allowTools = false, config = null) {
    const proto = protocolOf(config);
    if (proto === 'anthropic' || (data && (data.type === 'message' || (Array.isArray(data.content) && !Array.isArray(data.choices))))) {
      return parseAnthropicResult(data, allowTools);
    }
    if (proto === 'openai-responses' || (data && Array.isArray(data.output) && !Array.isArray(data.choices))) {
      return parseResponsesResult(data, allowTools);
    }
    if (proto === 'gemini' || (data && Array.isArray(data.candidates) && !Array.isArray(data.choices))) {
      return parseGeminiResult(data, allowTools);
    }
    const choice = data?.choices?.[0], message = choice?.message;
    const finish = choice?.finish_reason;
    if (finish === 'length') throw new Error('模型输出达到长度上限，未完成分析。');
    if (finish === 'content_filter') throw new Error('模型输出被服务过滤，未完成分析。');
    if (['insufficient_system_resource', 'aborted'].includes(finish)) throw new Error('模型服务中断了生成，请稍后重试。');
    if (message?.tool_calls?.length) {
      if (!allowTools) throw new Error('当前请求未开启工具调用，或已到最终回答轮。');
      if (!Array.isArray(message.tool_calls) || message.tool_calls.length > 4) throw new Error('模型工具调用数量无效。');
      const ids = new Set();
      const calls = message.tool_calls.map(call => {
        if (call.type !== 'function' || typeof call.id !== 'string' || !call.id || call.id.length > 200 || ids.has(call.id) ||
            typeof call.function?.name !== 'string' || !/^[a-z_]{1,64}$/.test(call.function.name) || typeof call.function.arguments !== 'string' || call.function.arguments.length > 8000) throw new Error('模型工具调用格式无效。');
        ids.add(call.id);
        let args; try { args = JSON.parse(call.function.arguments); } catch (_) { throw new Error('模型工具参数不是有效 JSON。'); }
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('模型工具参数无效。');
        return { id: call.id, name: call.function.name, arguments: args };
      });
      return { text: typeof message.content === 'string' ? message.content : '', toolCalls: calls,
        ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}) };
    }
    const content = message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      if (typeof message?.reasoning_content === 'string' && message.reasoning_content.trim()) throw new Error('模型仅返回思考内容，未生成最终分析。');
      if (data?.error) throw new Error('模型接口返回错误，未提供有效分析，请检查服务状态与模型配置。');
      throw new Error('模型响应正文为空或格式不兼容，未取得分析结果。');
    }
    if (content.length > 32000) throw new Error('模型分析结果过长，请重试。');
    return { text: content };
  }
  function rawPreview(data, config = null) {
    const proto = protocolOf(config);
    if (proto === 'anthropic' || (data && (data.type === 'message' || (Array.isArray(data.content) && !Array.isArray(data.choices))))) {
      const blocks = Array.isArray(data?.content) ? data.content : [];
      const content = blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
      return { content: content || null, finishReason: typeof data?.stop_reason === 'string' ? data.stop_reason : null };
    }
    if (proto === 'openai-responses' || (data && Array.isArray(data.output) && !Array.isArray(data.choices))) {
      const textParts = (Array.isArray(data?.output) ? data.output : [])
        .filter(item => item?.type === 'message')
        .flatMap(item => Array.isArray(item.content) ? item.content : [])
        .filter(part => (part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string')
        .map(part => part.text);
      const content = textParts.length ? textParts.join('\n') : (typeof data?.output_text === 'string' ? data.output_text : '');
      return { content: content || null, finishReason: typeof data?.status === 'string' ? data.status : null };
    }
    if (proto === 'gemini' || (data && Array.isArray(data.candidates) && !Array.isArray(data.choices))) {
      const cand = Array.isArray(data?.candidates) ? data.candidates[0] : null;
      const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
      const content = parts.filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text).join('\n');
      return { content: content || null, finishReason: typeof cand?.finishReason === 'string' ? cand.finishReason : null };
    }
    const choice = data?.choices?.[0];
    return { content: typeof choice?.message?.content === 'string' ? choice.message.content : null, finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null };
  }
  const api = { messages, anthropicMessages, responsesInput, geminiContents, body, result, rawPreview };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MJModelSessionTransport = api;
})(globalThis);
