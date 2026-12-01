(function (root) {
  'use strict';
  function create({ storage, permissions, fetchModel, busy, runtime, readJson }) {
    const store = root.MJUserMemory.create({ storage });
    let active = null, pumping = false, requested = false;
    const cancel = () => active?.abort();
    async function pump() {
      if (pumping) { requested = true; return; }
      if (busy()) return;
      pumping = true;
      try {
        const settings = await storage.get(['modelConfig', 'analysisProviders']);
        const source = settings.modelConfig;
        const selected = source?.workflow === 'mortal-explain' ? { ...settings.analysisProviders?.chat, enabled: source.enabled } : source;
        if (busy() || !selected?.enabled || selected.provider === 'mjai') return;
        const config = root.MJModelEndpoint.resolveConfig(selected);
        const protocol = config.apiProtocol;
        const url = root.MJModelEndpoint.requestUrl ? root.MJModelEndpoint.requestUrl(config) : root.MJModelEndpoint.endpoint(config.endpoint, protocol);
        if (!await permissions.contains({ origins: [root.MJModelEndpoint.permissionOrigin(url.href, protocol)] }) || busy()) return;
        const controller = new AbortController(); active = controller;
        const claimed = await store.claim();
        if (!claimed) return;
        let usage = root.MJModelUsage.normalizeUsage(null), status = 'failed', candidates = null, calls = 0;
        const started = Date.now();
        try {
          const result = await root.MJUserMemoryAgent.run({ match: claimed.match, runtime, signal: controller.signal,
            transport: async request => {
              if (busy() || controller.signal.aborted || calls) throw new Error('Memory request preempted');
              const { modelConfig: current } = await storage.get('modelConfig');
              if (controller.signal.aborted || busy() || JSON.stringify(current) !== JSON.stringify(source)) throw new Error('Memory configuration changed');
              calls++;
              const memOpts = root.MJModelEndpoint.outputOptions({ ...config, maxTokens: 2048, thinking: false });
              const body = root.MJModelSessionTransport.body(request, config, memOpts);
              const headers = root.MJModelEndpoint.headers
                ? root.MJModelEndpoint.headers(config)
                : { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {}) };
              const response = await fetchModel(url.href, { method: 'POST', signal: request.signal, credentials: 'omit', redirect: 'error',
                headers, body: JSON.stringify(body) });
              if (!response.ok) throw new Error('Memory model HTTP failure');
              const data = await readJson(response, '记忆');
              const usageFmt = protocol === 'anthropic' ? { format: 'anthropic' } : protocol === 'gemini' ? { format: 'gemini' } : undefined;
              usage = root.MJModelUsage.normalizeUsage(data, usageFmt);
              if (controller.signal.aborted || !await permissions.contains({ origins: [root.MJModelEndpoint.permissionOrigin(url.href, protocol)] })) throw new Error('Memory permission changed');
              return { ...root.MJModelSessionTransport.result(data, false, config), usage: {
                input: usage.uncachedInputTokens ?? usage.inputTokens ?? 0, output: usage.outputTokens ?? 0,
                cacheRead: usage.uncachedInputTokens === null ? 0 : usage.cacheReadTokens ?? 0,
                cacheWrite: usage.cacheWriteTokens ?? 0,
                totalTokens: (usage.inputTokens || 0) + (usage.outputTokens || 0)
              } };
            } });
          candidates = result.candidates; status = 'completed';
        } catch (error) { if (controller.signal.aborted) status = 'cancelled'; else if (error.code === 'MEMORY_INPUT_BUDGET') status = 'budget-exceeded'; }
        await store.finish(claimed, candidates, { lane: 'memory', usage, cost: root.MJModelUsage.estimateCost(usage, config.pricing), calls, elapsedMs: Date.now() - started }, status);
      } catch (_) { /* No automatic retry of a potentially billed request. */ }
      finally {
        active = null; pumping = false;
        if (requested) { requested = false; Promise.resolve().then(pump); }
      }
    }
    return { store, pump, cancel };
  }
  root.MJUserMemoryWorker = { create };
})(globalThis);
