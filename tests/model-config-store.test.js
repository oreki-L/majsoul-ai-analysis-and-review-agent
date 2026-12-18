'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Store = require('../extension/model-config-store.js');
const Profiles = require('../extension/model-profiles.js');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function setup(initial = {}, beforeSet) {
  const data = structuredClone(initial), writes = [];
  const store = Store.create({ storage: {
    async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(k => k in data).map(k => [k, structuredClone(data[k])])); },
    async set(value) { writes.push(value); if (beforeSet) await beforeSet(value); Object.assign(data, structuredClone(value)); },
    async remove(keys) { keys.forEach(k => delete data[k]); }
  } });
  return { store, data, writes };
}
test('store migrates divergent legacy slots without writing and preserves provider extensions on save', async () => {
  const current = { model: 'direct', endpoint: 'https://direct.example', apiKey: 'fixture', enabled: true, custom: { a: 1 } };
  const compatibility = { model: 'magpie', endpoint: 'http://127.0.0.1:3425/v1', apiKey: 'local-app' };
  const engine = { provider: 'mjai', apiKey: 'engine-fixture', extension: 7 };
  const { store, data, writes } = setup({ modelConfig: current, analysisProviders: { chat: compatibility, mjai: engine }, unrelated: 'keep' });
  const loaded = await store.load();
  assert.equal(writes.length, 0); assert.equal(loaded.profiles.profiles.length, 2);
  assert.deepEqual(loaded.profiles.profiles.map(p => p.config.model).sort(), ['direct', 'magpie']);
  await store.save({ ...loaded, config: { ...loaded.drafts.chat, provider: 'chat' } });
  assert.equal(writes.length, 1); assert.equal(data.analysisProviders.mjai.apiKey, engine.apiKey); assert.equal(data.analysisProviders.mjai.extension, 7);
  assert.deepEqual(data.modelConfig.custom, { a: 1 }); assert.equal(data.unrelated, 'keep');
});
test('store destructive operations cancel queued saves and overwrite writes already started', async () => {
  for (const action of ['disable', 'clear']) {
    const gate = deferred(), started = deferred();
    const { store, data } = setup({ unrelated: 'keep', roundHistoryV1: [1], userMemoryV1: { fixture: true } }, async value => {
      if (value.modelConfig?.enabled) { started.resolve(); await gate.promise; }
    });
    const config = { provider: 'chat', enabled: true, model: 'fixture' }, profiles = Profiles.migrate({ modelConfig: config }), drafts = { chat: config };
    const saving = store.save({ config, profiles, drafts }); await started.promise;
    const queued = store.save({ config, profiles, drafts });
    const destructive = action === 'clear' ? store.clear() : store.disable({ profiles, drafts });
    gate.resolve(); await Promise.all([saving, queued, destructive]);
    assert.equal(action === 'clear' ? data.modelConfig : data.modelConfig.enabled, action === 'clear' ? undefined : false);
    assert.equal(data.unrelated, 'keep'); assert.deepEqual(data.roundHistoryV1, [1]); assert.deepEqual(data.userMemoryV1, { fixture: true });
    if (action === 'disable') { assert.equal(data.analysisProviders.chat.enabled, false); assert.equal(data.llmProfilesV1.profiles[0].config.enabled, false); }
    else assert.equal(data.llmProfilesV1, undefined);
  }
});


test('preset catalog migrates saved profiles, retires akagi-v2/voidshine-298k safely, and preserves active credentials', async () => {
  const saved = { version: 1, activeId: 'my-local', profiles: [
    { id: 'my-local', name: 'Local', config: { provider: 'mjai', enabled: true, endpoint: 'http://localhost:9000/analyze', apiKey: 'LOCAL', engineProfile: 'custom', extra: 9 } },
    { id: 'akagi-v2', config: { apiKey: 'V2', endpoint: 'http://localhost:9001/analyze' } },
    { id: 'voidshine-298k', config: { apiKey: 'VOID' } }, { id: 'yuchen-582500', config: { apiKey: 'YUCHEN' } }
  ] };
  const initial = { modelConfig: saved.profiles[0].config, mjaiEngineProfilesV1: saved,
    analysisProviders: { chat: { provider: 'chat', apiKey: 'CHAT' } }, decisionDiscussionsV1: { identity: { model: 'old-native', runtime: 'original-build' } } };
  const { store, data, writes } = setup(initial), state = await store.load();
  assert.equal(writes.length, 0); assert.equal(state.engineProfiles.activeId, 'my-local');
  assert.equal(state.engineProfiles.profiles.some(p => p.id === 'akagi-v2' || p.id === 'voidshine-298k'), false);
  assert.equal(state.engineProfiles.profiles.find(p => p.id === 'my-local').config.apiKey, 'LOCAL');
  assert.equal(state.engineProfiles.profiles.find(p => p.id === 'yuchen-582500').config.apiKey, 'YUCHEN');
  const s42Onnx = state.engineProfiles.profiles.find(p => p.id === 'mortal-s42-onnx');
  assert.equal(s42Onnx.config.endpoint, 'http://127.0.0.1:17346/analyze'); assert.equal(s42Onnx.config.enabled, false);
  const s42 = state.engineProfiles.profiles.find(p => p.id === 'mortal-s42');
  assert.equal(s42.config.endpoint, 'http://127.0.0.1:17342/analyze'); assert.equal(s42.config.enabled, false);
  const v3 = state.engineProfiles.profiles.find(p => p.id === 'akagi-v3-native');
  assert.equal(v3.config.endpoint, 'http://127.0.0.1:17345/analyze'); assert.equal(v3.config.enabled, false); assert.equal(v3.config.apiKey, '');
  const again = Store.engineProfiles({ mjaiEngineProfilesV1: state.engineProfiles });
  assert.equal(again.profiles.filter(p => p.id === v3.id).length, 1);
  assert.deepEqual(data, initial);

  // Retired active profile with credentials falls back to legacy; without credentials falls back to default.
  const retiredWithKey = Store.engineProfiles({ mjaiEngineProfilesV1: { version: 1, activeId: 'voidshine-298k', profiles: [{ id: 'voidshine-298k', config: { provider: 'mjai', apiKey: 'KEEP_OLD', endpoint: 'http://127.0.0.1:17342/analyze', enabled: true } }] } });
  assert.equal(retiredWithKey.activeId, 'legacy');
  assert.equal(retiredWithKey.profiles.find(p => p.id === 'legacy').config.apiKey, 'KEEP_OLD');
  const retiredEmpty = Store.engineProfiles({ mjaiEngineProfilesV1: { version: 1, activeId: 'akagi-v2', profiles: [{ id: 'akagi-v2', config: { provider: 'mjai', apiKey: '', endpoint: 'http://127.0.0.1:17341/analyze', enabled: false } }] } });
  assert.equal(retiredEmpty.activeId, 'mortal-s42-onnx');
});
