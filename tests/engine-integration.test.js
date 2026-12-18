'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const State = require('../extension/state.js');
const Snapshot = require('../extension/collector/snapshot-adapter.js');
const Mjai = require('../extension/adapters/mjai.js');
const { startEngineServer } = require('../agent/engine-server.cjs');

function input() {
  const hand = ['1m','2m','3m','1p','2p','3p','1s','2s','3s','1z','1z','1z','2z'];
  const events = [
    { kind: 'NewRound', source: 'live', step: 0, wind: 0, round: 0, honba: 0, sticks: 0,
      scores: [25000,25000,25000,25000], remaining: 70, doras: ['4p'], hand },
    { kind: 'DealTile', source: 'live', step: 1, seat: 0, tile: '9p', remaining: 69 }
  ];
  const state = events.reduce((s,e) => State.apply(s,e), State.initial('live',0));
  const snapshot = Snapshot.snapshot(state, { game: true, rivers: 'all', hand: true });
  const request = Mjai.fromObservation({ format: 'mj-observer-v1', mode: 'live', state, events }, { hand: true });
  return { snapshot, engineRequest: request, task: 'combined', type: 'model:analyze', provider: 'mjai' };
}
function worker(config, fetcher = fetch, permission = true, schedule = {}) {
  const listeners = [], requests = []; let changed;
  const context = vm.createContext({ URL, TextEncoder, TextDecoder, Uint8Array, AbortController, DOMException, structuredClone, performance, setTimeout, clearTimeout,
    chrome: { storage: { local: { setAccessLevel() {}, get: schedule.get || (async () => ({ modelConfig: config })) }, onChanged: { addListener(fn) { changed = fn; } } },
      permissions: { contains: schedule.contains || (async () => permission) }, runtime: { id: 'fixture', onMessage: { addListener(fn) { listeners.push(fn); } } } },
    fetch: async (...args) => { requests.push(args); return fetcher(...args); }
  });
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension',file),'utf8'),context));
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/background.js'),'utf8'),context);
  const sender = { id: 'fixture', tab: { id: 7 }, frameId: 0, url: 'https://game.maj-soul.com/1/' };
  const call = (message, from = sender) => new Promise(resolve => { if (listeners.at(-1)(message,from,value => resolve(structuredClone(value))) !== true) resolve(undefined); });
  return { call, requests, changed: (...args) => changed(...args), sender };
}
const configured = endpoint => ({ enabled: true, provider: 'mjai', model: 'mjai', endpoint, apiKey: 'test-engine-token' });

const v4Identities = {
  'mortal-s42-onnx': { model: 'xzhe121-Mortal-S42-onnx', checkpoint: '30381bf21389e2d25d3edf48fed11bf772336ef3daeee67d1bdae7fb9dd30cb4', modelRevision: '2f7ad48bc29dadd9805b1897f3c5b97b76c0d41a' },
  'mortal-s42': { model: 'haor-Mortal-S42', checkpoint: 'e5f6955b6f19007fd65315e53291b36994493046bc118b991b959e9dc596d660', modelRevision: '524981f21a929e3c3b269f65af79b84163bd02ca' },
  'yuchen-582500': { model: 'Yuchen1457-mortal-v4-582500', checkpoint: '738e0d6e3c0ce9671629554ad39abd147d2ffbac676e80b194c83f2acc0fea20', modelRevision: '7386c9f5c751a3ea75efea99737cef5a5ef950f1' }
};
test('both v4 profiles accept manual and live analysis without a per-request declaration', async () => {
  for (const engineProfile of Object.keys(v4Identities)) for (const lane of ['manual-review', 'live']) {
    const w = worker({ ...configured('http://127.0.0.1:17342/analyze'), engineProfile }, async () => new Response(JSON.stringify({
      action: { type: 'dahai', actor: 0, pai: '9p', tsumogiri: true },
      identity: { ...v4Identities[engineProfile], sourceCommit: '0cff2b52982be5b1163aa9a62fb01f03ce91e0d2', runtime: 'test-v4' }
    })));
    const message = { ...input(), lane };
    assert.equal('hanchanConfirmation' in message, false);
    const response = await w.call(message);
    assert.equal(response.ok, true, response.error); assert.equal(w.requests.length, 1);
    assert.equal(response.result.decision.tile, '9p');
  }
});
test('both v4 profiles still reject three-player, discontinuous, mismatched and unauthorized input before network', async () => {
  for (const engineProfile of [...Object.keys(v4Identities), 'akagi-v3-native']) for (const lane of ['manual-review', 'live']) for (const options of [
    { change: m => { m.snapshot.playerCount = 3; } },
    { change: m => { m.engineRequest.events[2].actor = 1; m.engineRequest.events[2].pai = '?'; } },
    { change: m => { m.snapshot.game.honba++; } },
    { change: m => { m.snapshot.selfHand[0] = '9m'; } },
    { change: m => { delete m.snapshot.selfHand; } },
    { change: m => { m.engineRequest.events[1].tehais[1][0] = '9m'; } },
    { config: { enabled: false } }, { config: { apiKey: '' } }, { permission: false }
  ]) {
    const w = worker({ ...configured('http://127.0.0.1:17342/analyze'), engineProfile, ...options.config }, () => { throw new Error('must not fetch'); }, options.permission);
    const message = { ...input(), lane }; options.change?.(message);
    const response = await w.call(message);
    assert.equal(response.ok, false); assert.equal(w.requests.length, 0);
  }
});

test('verified native runtime accepts manual and live analysis with its fixed binary identity', async () => {
  const identity = { model: 'akagi-v3-native', checkpoint: '33c20aaba3f349ef689df73b726224804dc4aaff99922093d8f30cc38d709a1d', sourceCommit: '1fb16453ae0b7b0a820510ea1d3dbd01b6939082', runtime: 'akagi-native-win64-cpu-jsonl-v1-p1-b91639e5b6154ce9' };
  for (const lane of ['manual-review', 'live']) {
    const w = worker({ ...configured('http://127.0.0.1:17345/analyze'), engineProfile: 'akagi-v3-native' }, async () => Response.json({
      action: { type: 'dahai', actor: 0, pai: '9p', tsumogiri: true }, identity
    }));
    const response = await w.call({ ...input(), lane });
    assert.equal(response.ok, true, response.error);
    assert.equal(response.result.decision.tile, '9p');
    assert.deepEqual(response.engine.identity, identity);
    assert.equal(w.requests.length, 1);
  }
});

test('native runtime cannot masquerade as Mortal or publish an unverified action before explanation', async () => {
  for (const lane of ['manual-review', 'live']) for (const identity of [
    undefined,
    { ...v4Identities['mortal-s42'], sourceCommit: '0cff2b52982be5b1163aa9a62fb01f03ce91e0d2', runtime: 'test-v4' },
    { model: 'akagi-v3-native', checkpoint: '33c20aaba3f349ef689df73b726224804dc4aaff99922093d8f30cc38d709a1d', sourceCommit: '1fb16453ae0b7b0a820510ea1d3dbd01b6939082', runtime: 'unverified-native-binary' }
  ]) {
    const w = worker({ ...configured('http://127.0.0.1:17345/analyze'), engineProfile: 'akagi-v3-native', workflow: 'mortal-explain' }, async () => Response.json({
      action: { type: 'dahai', actor: 0, pai: '9p', tsumogiri: true }, identity
    }));
    const response = await w.call({ ...input(), lane });
    assert.equal(response.ok, false); assert.match(response.error, /身份/);
    assert.equal(response.result, undefined); assert.equal(response.discussionRecord, undefined);
    assert.equal(w.requests.length, 1); assert.match(w.requests[0][0], /17345/);
  }
});
test('both v4 profiles still reject identity mismatches and illegal returned actions', async () => {
  for (const engineProfile of Object.keys(v4Identities)) for (const lane of ['manual-review', 'live']) for (const invalid of ['identity', 'action']) {
    const identity = { ...v4Identities[engineProfile], sourceCommit: '0cff2b52982be5b1163aa9a62fb01f03ce91e0d2', runtime: 'test-v4' };
    const w = worker({ ...configured('http://127.0.0.1:17342/analyze'), engineProfile }, async () => new Response(JSON.stringify({
      action: { type: 'dahai', actor: 0, pai: invalid === 'action' ? '9m' : '9p', tsumogiri: true },
      identity: invalid === 'identity' ? { model: 'v2' } : identity
    })));
    const response = await w.call({ ...input(), lane });
    assert.equal(response.ok, false); assert.equal(w.requests.length, 1);
    if (invalid === 'identity') assert.match(response.error, /身份/);
    assert.equal(response.result, undefined); assert.equal(response.engine, undefined);
  }
});

test('extension worker -> authenticated loopback bridge -> actual child process -> validated engine advice', async t => {
  const { server } = await startEngineServer({ port: 0, token: 'test-engine-token', config: {
    command: process.execPath, args: [path.join(__dirname,'fixtures/mjai-bot.cjs')], timeoutMs: 3000
  } });
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const endpoint = `http://127.0.0.1:${server.address().port}/analyze`, w = worker(configured(endpoint));
  const status = await w.call({ type: 'model:status' });
  assert.equal(status.provider, 'mjai'); assert.equal('apiKey' in status, false);
  const response = await w.call(input());
  assert.equal(response.ok, true, response.error);
  assert.equal(response.result.decision.tile, '9p'); assert.equal(response.engine.action.type, 'dahai');
  assert.deepEqual(Array.from(response.result.danger), []);
  assert.equal(response.trace.events.filter(e => e.status === 'completed').length, 3);
  assert.equal(JSON.stringify(response).includes('test-engine-token'), false);
  const [, options] = w.requests[0];
  assert.equal(options.headers.Authorization, 'Bearer test-engine-token');
  assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
  const sent = JSON.parse(options.body);
  assert.equal(sent.format, 'majsoul-mjai-v1'); assert.equal('snapshot' in sent, false);
  assert.equal('messages' in sent, false); assert.equal('apiKey' in sent, false);
  assert.ok(sent.events[1].tehais[1].every(t => t === '?'));
});

test('mjai stays opt-in and validates identity, permission, consent, context and local endpoint before network', async () => {
  for (const options of [
    { config: { enabled: false } }, { permission: false }, { config: { apiKey: '' } },
    { config: { endpoint: 'https://other.test/analyze' } }, { change: m => { delete m.snapshot.selfHand; } },
    { change: m => { m.task = 'danger'; } }, { change: m => { m.snapshot.game.round.index++; } },
    { change: m => { m.engineRequest.events[1].tehais[1][0] = '9m'; } }
  ]) {
    const w = worker({ ...configured('http://127.0.0.1:17341/analyze'), ...options.config }, () => { throw new Error('Unexpected network'); }, options.permission);
    const message = input(); options.change?.(message);
    const result = await w.call(message); assert.equal(result.ok, false); assert.equal(w.requests.length, 0);
  }
  const w = worker(configured('http://127.0.0.1:17341/analyze'));
  assert.equal(await w.call(input(), { ...w.sender, frameId: 1 }), undefined);
  assert.equal(w.requests.length, 0);
});

test('engine preview is the actual scrubbed request and performs no inference; cancellation drops the request', async () => {
  const w = worker(configured('http://127.0.0.1:17341/analyze'), async (_url, options) => new Promise((resolve,reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('cancelled','AbortError')), { once: true });
  }));
  const preview = await w.call({ ...input(), type: 'model:prepare', provider: 'mjai' });
  assert.equal(preview.ok, true); assert.equal(preview.data.format, 'majsoul-mjai-v1'); assert.equal(w.requests.length, 0);
  const pending = w.call(input()); await new Promise(resolve => setImmediate(resolve));
  assert.equal(w.requests.length, 1);
  await w.call({ type: 'model:cancel' }); assert.match((await pending).error, /取消/);
});

test('worker refuses provider changes before preflight, including stale local-engine UI against remote chat settings', async () => {
  const chat = { enabled: true, provider: 'chat', model: 'chat-model', endpoint: 'https://provider.example/v1/chat/completions', apiKey: 'chat-key' };
  for (const [config, provider] of [[chat, 'mjai'], [configured('http://127.0.0.1:17341/analyze'), 'chat'], [configured('http://127.0.0.1:17341/analyze'), undefined]]) {
    const w = worker(config, () => { throw new Error('Unexpected provider request'); });
    const message = input(); message.provider = provider;
    const response = await w.call(message);
    assert.equal(response.ok, false); assert.match(response.error, /服务已变化/); assert.equal(w.requests.length, 0);
  }
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('cancel during deferred storage or permissions prevents all network and releases the reserved tab slot', async () => {
  for (const stage of ['storage', 'permission']) {
    const config = configured('http://127.0.0.1:17341/analyze'), entered = deferred(), release = deferred();
    let blocked = false;
    const schedule = stage === 'storage' ? { get: async () => {
      if (!blocked) { blocked = true; entered.resolve(); await release.promise; }
      return { modelConfig: config };
    } } : { contains: async () => {
      if (!blocked) { blocked = true; entered.resolve(); await release.promise; }
      return true;
    } };
    const w = worker(config, async () => new Response(JSON.stringify({ action: { type: 'dahai', actor: 0, pai: '9p', tsumogiri: true } })), true, schedule);
    const pending = w.call(input()); await entered.promise;
    assert.match((await w.call(input())).error, /正在进行/);
    assert.equal(w.requests.length, 0);
    await w.call({ type: 'model:cancel' }); release.resolve();
    const cancelled = await pending;
    assert.equal(cancelled.ok, false); assert.match(cancelled.error, /取消/); assert.equal(w.requests.length, 0);
    const next = await w.call(input());
    assert.equal(next.ok, true, next.error); assert.equal(w.requests.length, 1);
  }
});

test('configuration changes during storage preflight cancel before permissions or network', async () => {
  const config = configured('http://127.0.0.1:17341/analyze'), entered = deferred(), release = deferred();
  let permissionChecks = 0;
  const w = worker(config, () => { throw new Error('Unexpected network'); }, true, {
    get: async () => { entered.resolve(); await release.promise; return { modelConfig: config }; },
    contains: async () => { permissionChecks++; return true; }
  });
  const pending = w.call(input()); await entered.promise;
  w.changed({ modelConfig: { newValue: undefined } }, 'local'); release.resolve();
  assert.match((await pending).error, /取消/); assert.equal(permissionChecks, 0); assert.equal(w.requests.length, 0);
});

test('worker routes 3p analysis to enabled akagi-v3-native-3p profile and rejects 3p when only 4p profile is enabled', async () => {
  const sanmaIdentity = require('../agent/akagi-native-local.cjs').identity('akagi-v3-native-3p');
  const sanmaInput = {
    type: 'model:analyze', provider: 'mjai', task: 'combined',
    snapshot: {
      format: 'mj-analysis-v1', playerCount: 3, source: 'live', complete: true, phase: 'playing', selfSeat: 0,
      selfHand: ['1m', '9m', '2p', '3p', '4p', '5p', '6p', '7p', '2s', '3s', '4s', '5s', '4z', '7z'], selfDrawnTile: '7z',
      game: { round: { wind: 0, index: 0 }, honba: 0, sticks: 0, remaining: 54, scores: [35000, 35000, 35000], doras: ['1m'], players: [0, 1, 2].map(seat => ({ seat, riichi: false, melds: [], norths: 0 })) },
      rivers: [0, 1, 2].map(seat => ({ seat, discards: [] }))
    },
    engineRequest: {
      format: 'majsoul-mjai-3p-v1', seat: 0,
      events: [
        { type: 'start_game', id: 0, names: ['Player 0', 'Player 1', 'Player 2'] },
        { type: 'start_kyoku', bakaze: 'E', dora_marker: '1m', kyoku: 1, honba: 0, kyotaku: 0, oya: 0, scores: [35000, 35000, 35000],
          tehais: [['1m', '9m', '2p', '3p', '4p', '5p', '6p', '7p', '2s', '3s', '4s', '5s', 'N'], Array(13).fill('?'), Array(13).fill('?')] },
        { type: 'tsumo', actor: 0, pai: 'C' }
      ]
    }
  };
  const fourPConfig = { ...configured('http://127.0.0.1:17346/analyze'), engineProfile: 'mortal-s42-onnx' };
  const wBlocked = worker(fourPConfig, () => { throw new Error('Should not call 4p endpoint for 3p'); });
  const blocked = await wBlocked.call(sanmaInput);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /三麻/);
  assert.equal(wBlocked.requests.length, 0);

  const wRouted = worker(fourPConfig, async () => new Response(JSON.stringify({ action: { type: 'nukidora', actor: 0, pai: 'N' }, identity: sanmaIdentity })), true, {
    get: async () => ({
      modelConfig: fourPConfig,
      mjaiEngineProfilesV1: {
        version: 1, activeId: 'mortal-s42-onnx',
        profiles: [{ id: 'akagi-v3-native-3p', config: { provider: 'mjai', enabled: true, endpoint: 'http://127.0.0.1:17347/analyze', model: 'mjai', apiKey: 'SANMA_TOKEN', engineProfile: 'akagi-v3-native-3p' } }]
      }
    })
  });
  const routed = await wRouted.call(sanmaInput);
  assert.equal(routed.ok, true, routed.error);
  assert.equal(routed.engine.action.type, 'nukidora');
  assert.equal(wRouted.requests.length, 1);
  assert.equal(wRouted.requests[0][0], 'http://127.0.0.1:17347/analyze');

  // Fair-Play Hard Gate: hakugin-v8-3p-replay must strictly refuse live matches and accept replay matches.
  const hakuginIdentity = require('../agent/hakugin-local.cjs').identity();
  const hakuginConfig = { ...configured('http://127.0.0.1:17348/analyze'), engineProfile: 'hakugin-v8-3p-replay' };
  const wHakuginLive = worker(hakuginConfig, () => { throw new Error('Should never call Hakugin for live match'); });
  const liveBlocked = await wHakuginLive.call(sanmaInput);
  assert.equal(liveBlocked.ok, false);
  assert.match(liveBlocked.error, /Fair-Play|牌谱复盘/);
  assert.equal(wHakuginLive.requests.length, 0);

  const replaySanmaInput = structuredClone(sanmaInput);
  replaySanmaInput.snapshot.source = 'replay';
  replaySanmaInput.engineRequest.mode = 'replay';
  const wHakuginReplay = worker(hakuginConfig, async () => new Response(JSON.stringify({ action: { type: 'nukidora', actor: 0, pai: 'N' }, identity: hakuginIdentity })));
  const replayOk = await wHakuginReplay.call(replaySanmaInput);
  assert.equal(replayOk.ok, true, replayOk.error);
  assert.equal(replayOk.engine.action.type, 'nukidora');
  assert.equal(wHakuginReplay.requests.length, 1);
});
