const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fromObservation, validateRequest, tile } = require('../extension/adapters/mjai.js');
const hand = ['1m', '2m', '3m', '4m', '0m', '6m', '7m', '8m', '9m', '1p', '2p', '3p', '1z'];
const newRound = { kind: 'NewRound', source: 'live', step: 0, wind: 0, round: 0, honba: 0, sticks: 0, scores: [25000, 25000, 25000, 25000], doras: ['7z'], hand };
function live(events = [], seat = 1) {
  return { format: 'mj-observer-v1', mode: 'live', state: { selfSeat: seat, complete: true }, events: [structuredClone(newRound), ...events.map((e, i) => ({ source: 'live', step: i + 1, ...e }))] };
}
const convert = o => fromObservation(o, { hand: true });
test('converts red/honor tiles and anonymizes start game without modifying input', () => {
  const observation = live(), before = structuredClone(observation), result = convert(observation);
  assert.equal(tile('0m'), '5mr');
  assert.deepEqual(['1z', '2z', '3z', '4z', '5z', '6z', '7z'].map(tile), ['E', 'S', 'W', 'N', 'P', 'F', 'C']);
  assert.equal(result.events[1].dora_marker, 'C');
  assert.deepEqual(result.events[1].tehais[0], Array(13).fill('?'));
  assert.equal(result.events[1].tehais[1][4], '5mr');
  assert.deepEqual(observation, before);
});
test('requires explicit hand consent and confirmed live seat', () => {
  assert.throws(() => fromObservation(live()), /hand:true/);
  assert.throws(() => fromObservation(live(), { seat: 2, hand: true }), /座位/);
  const o = live(); o.state.selfSeat = null;
  assert.throws(() => convert(o), /座位/);
  assert.equal(fromObservation(o, { seat: 2, hand: true }).seat, 2);
});
test('replay reads only prefix before cursor and hides all opponents including their draws', () => {
  const records = [{ ...newRound, source: 'replay', recordIndex: 0, hands: [hand, hand, hand, hand] },
    { kind: 'DealTile', source: 'replay', recordIndex: 1, seat: 0, tile: '7z' },
    { kind: 'Unsupported', source: 'replay', recordIndex: 2 }];
  const o = { format: 'mj-observer-v1', mode: 'replay', state: { selfSeat: 1 }, replayRecords: records, replayCursor: 2 };
  const result = convert(o);
  assert.deepEqual(result.events.at(-1), { type: 'tsumo', actor: 0, pai: '?' });
  assert.deepEqual(result.events[1].tehais[0], Array(13).fill('?'));
  assert.throws(() => fromObservation(o, { hand: true, cursor: 3 }), /unsupported/);
  assert.equal(fromObservation(o, { hand: true, cursor: 1 }).events.length, 2);
});
test('opponent dealer 14-tile replay opening becomes 13 hidden tiles plus a hidden draw at cursor 1', () => {
  const hands = [hand.concat('7z'), hand, hand, hand];
  const records = [{ ...newRound, source: 'replay', recordIndex: 0, hands }];
  Object.defineProperty(records, 1, { get() { throw new Error('future opening discard must not be read'); } });
  const o = { format: 'mj-observer-v1', mode: 'replay', state: { selfSeat: 1 }, replayRecords: records, replayCursor: 1 };
  const result = convert(o);
  assert.deepEqual(result.events[1].tehais[0], Array(13).fill('?'));
  assert.deepEqual(result.events.at(-1), { type: 'tsumo', actor: 0, pai: '?' });
  assert.equal(JSON.stringify(result).includes('7z'), false);
  assert.deepEqual(hands[0], hand.concat('7z'));
});
test('real replay opening supports dealer discard without an extra recorded draw and rejects inconsistent 14-tile hands', () => {
  const o = { format: 'mj-observer-v1', mode: 'replay', state: { selfSeat: 1 }, replayCursor: 3,
    replayRecords: [{ ...newRound, source: 'replay', recordIndex: 0, hands: [hand.concat('7z'), hand, hand, hand] },
      { kind: 'DiscardTile', source: 'replay', recordIndex: 1, seat: 0, tile: '1m', riichi: false, tsumogiri: false },
      { kind: 'DealTile', source: 'replay', recordIndex: 2, seat: 1, tile: '9p' }] };
  assert.deepEqual(convert(o).events.slice(2).map(e => e.type), ['tsumo', 'dahai', 'tsumo']);
  o.replayRecords[1] = { kind: 'DealTile', source: 'replay', recordIndex: 1, seat: 0, tile: '8p' };
  assert.throws(() => convert(o), /首动作/);
  o.replayCursor = 1; o.replayRecords[0].hands[2] = hand.concat('1s');
  assert.throws(() => convert(o), /张数/);
  o.state.selfSeat = 0;
  assert.throws(() => convert(o), /张数/);
  o.replayRecords[0].hands[2] = hand;
  assert.deepEqual(convert(o).events.at(-1), { type: 'tsumo', actor: 0, pai: 'C' });
});
test('live normal wall count and visible first dealer discard establish hidden initial draw', () => {
  const actions = [{ kind: 'DiscardTile', seat: 0, tile: '1m', riichi: false, tsumogiri: false },
    { kind: 'DealTile', seat: 1, tile: '9p' }];
  const o = live(actions); o.events[0].remaining = 69;
  assert.deepEqual(convert(o).events.slice(2).map(e => e.type), ['tsumo', 'dahai', 'tsumo']);
  const newRoundOnly = live(); newRoundOnly.events[0].remaining = 69;
  assert.equal(convert(newRoundOnly).events.length, 2);
  o.events[0].remaining = 70;
  assert.deepEqual(convert(o).events.slice(2).map(e => e.type), ['dahai', 'tsumo']);
  const explicitDraw = live([{ kind: 'DealTile', seat: 0, tile: '?' }]); explicitDraw.events[0].remaining = 69;
  assert.equal(convert(explicitDraw).events.filter(e => e.type === 'tsumo').length, 1);
});

for (const mode of ['live', 'replay']) for (const tsumogiri of [false, true]) {
  test(`${mode} dealer opening uses the last exact red tile and validates first discard, chi and later draw (${tsumogiri})`, async () => {
    const State = require('../extension/state.js');
    const Snapshot = require('../extension/collector/snapshot-adapter.js');
    const Engine = require('../extension/engine-agent.js');
    const opening = { ...structuredClone(newRound), source: mode, remaining: 69,
      ...(mode === 'live' ? { hand: hand.concat('0p'), step: 0 } : { hands: [hand.concat('0p'), hand, hand, hand], recordIndex: 0 }) };
    let remaining = 69;
    const actions = [];
    const discard = (seat, t, drawn = true) => actions.push({ kind: 'DiscardTile', seat, tile: t, tsumogiri: drawn, riichi: false });
    const draw = (seat, t) => actions.push({ kind: 'DealTile', seat, tile: t, remaining: --remaining });
    discard(0, tsumogiri ? '0p' : '1z', tsumogiri);
    draw(1, '9s'); discard(1, '9s'); draw(2, '9s'); discard(2, '9s'); draw(3, '2m'); discard(3, '2m');
    actions.push({ kind: 'ChiPengGang', seat: 0, meldType: 0, tiles: ['1m', '2m', '3m'], froms: [0, 3, 0] });
    discard(0, '4m', false);
    for (const seat of [1, 2, 3]) { const t = (seat + 3) + 'z'; draw(seat, t); discard(seat, t); }
    draw(0, '9p');
    const records = [opening, ...actions.map((e, i) => ({ ...e, source: mode, [mode === 'live' ? 'step' : 'recordIndex']: i + 1 }))];
    const original = structuredClone(records);
    for (const [cursor, expectedDraw, discardTile] of [[1, '0p', tsumogiri ? '0p' : '1z'], [9, null, '4m'], [records.length, '9p', '9p']]) {
      let state = State.initial(mode, 0);
      for (const e of records.slice(0, cursor)) state = State.apply(state, e);
      const observation = { format: 'mj-observer-v1', mode, state,
        ...(mode === 'live' ? { events: records.slice(0, cursor) } : { replayRecords: records, replayCursor: cursor }) };
      const request = convert(observation);
      assert.deepEqual(request.events[1].tehais[0], hand.map(tile));
      assert.deepEqual(request.events[2], { type: 'tsumo', actor: 0, pai: '5pr' });
      const snapshot = Snapshot.snapshot(state, { game: true, rivers: 'all', hand: true });
      assert.equal(snapshot.selfDrawnTile, expectedDraw);
      const result = await Engine.run({ snapshot, request, infer: async () => ({ action: {
        type: 'dahai', actor: 0, pai: tile(discardTile), tsumogiri: cursor === 1 ? tsumogiri : cursor === records.length
      } }) });
      assert.equal(result.result.decision.tile, discardTile);
    }
    assert.deepEqual(records, original);
  });
}

test('self dealer opening preserves normal five versus red five, ignores future records and rejects duplicate draws', () => {
  const o = { format: 'mj-observer-v1', mode: 'replay', state: { selfSeat: 0 }, replayCursor: 1,
    replayRecords: [{ ...newRound, source: 'replay', recordIndex: 0, hands: [hand.concat('5m'), hand, hand, hand] }] };
  Object.defineProperty(o.replayRecords, 1, { configurable: true, get() { throw Error('future record read'); } });
  const request = convert(o);
  assert.equal(request.events[1].tehais[0][4], '5mr');
  assert.equal(request.events[2].pai, '5m');
  Object.defineProperty(o.replayRecords, 1, { value: { kind: 'DealTile', source: 'replay', recordIndex: 1, seat: 0, tile: '1p' } });
  o.replayCursor = 2;
  assert.throws(() => convert(o), /首动作/);
  const liveOpening = live([{ kind: 'DealTile', seat: 0, tile: '1p' }], 0);
  liveOpening.events[0].hand = hand.concat('5m');
  assert.throws(() => convert(liveOpening), /首动作/);
});
test('a real nondealer live opening reaches engine validation and returns a legal discard', async () => {
  const State = require('../extension/state.js');
  const Snapshot = require('../extension/collector/snapshot-adapter.js');
  const EngineAgent = require('../extension/engine-agent.js');
  const o = live([{ kind: 'DiscardTile', seat: 0, tile: '1m', riichi: false, tsumogiri: false }, { kind: 'DealTile', seat: 1, tile: '9p' }]);
  o.events[0].remaining = 69;
  o.events[2].remaining = 68;
  let state = State.initial('live', 1);
  for (const e of o.events) state = State.apply(state, e);
  const result = await EngineAgent.run({ snapshot: Snapshot.snapshot(state, { game: true, rivers: 'all', hand: true }), request: convert(o),
    infer: async () => ({ action: { type: 'dahai', actor: 1, pai: '9p', tsumogiri: true } }) });
  assert.equal(result.result.decision.tile, '9p');
});
test('rejects historical, incomplete, midround, missing steps, unsupported and three-player data', () => {
  for (const mutate of [o => { o.historyView = { match: 'x' }; }, o => { o.state.complete = false; },
    o => { o.events.shift(); }, o => { o.events[0].scores.pop(); }, o => { o.events[0].hand = [...hand, '5p']; }]) {
    const o = live(); mutate(o); assert.throws(() => convert(o));
  }
  assert.throws(() => convert(live([{ kind: 'DealTile', seat: 0, tile: '?', step: 3 }])), /序号/);
  assert.throws(() => convert(live([{ kind: 'BaBei', seat: 0 }])), /unsupported/);
  assert.throws(() => convert(live([{ kind: 'DiscardTile', seat: 0, tile: '1m' }])), /标记/);
});
test('live uses latest round only and never synthesizes from state', () => {
  const o = live([{ kind: 'Unsupported' }]);
  o.events.push({ ...newRound, step: 20, round: 2 });
  o.state.selfHand = ['9z'];
  const result = convert(o);
  assert.equal(result.events.length, 2); assert.equal(result.events[1].kyoku, 3);
});
test('reach precedes declaration discard, acceptance precedes next draw and new dora', () => {
  const result = convert(live([
    { kind: 'DiscardTile', seat: 0, tile: '1m', riichi: true, tsumogiri: false },
    { kind: 'DealTile', seat: 1, tile: '9p', riichiSuccess: { seat: 0, score: 24000, sticks: 1, failed: false }, doras: ['7z', '1m'] },
    { kind: 'DiscardTile', seat: 1, tile: '9p', riichi: false, tsumogiri: true }
  ]));
  assert.deepEqual(result.events.slice(2).map(e => e.type), ['reach', 'dahai', 'reach_accepted', 'dora', 'tsumo', 'dahai']);
  assert.throws(() => convert(live([{ kind: 'DealTile', seat: 1, tile: '9p', riichiSuccess: { seat: 0, failed: false } }])), /宣言/);
});
test('pon and added kan preserve red tile composition and require previous discard', () => {
  const result = convert(live([
    { kind: 'DiscardTile', seat: 0, tile: '0p', riichi: false, tsumogiri: false },
    { kind: 'ChiPengGang', seat: 2, meldType: 1, tiles: ['5p', '0p', '5p'], froms: [2, 0, 2] },
    { kind: 'AnGangAddGang', seat: 2, meldType: 2, tile: '5p' }
  ]));
  assert.deepEqual(result.events.at(-1), { type: 'kakan', actor: 2, pai: '5p', consumed: ['5p', '5pr', '5p'] });
  assert.throws(() => convert(live([{ kind: 'AnGangAddGang', seat: 2, meldType: 2, tile: '5p' }])), /原碰/);
  assert.throws(() => convert(live([{ kind: 'AnGangAddGang', seat: 2, meldType: 3, tile: '5p' }])), /赤牌/);
});
test('self ankan resolves red tiles from observed own hand', () => {
  const o = live([{ kind: 'DealTile', seat: 1, tile: '5m' }, { kind: 'AnGangAddGang', seat: 1, meldType: 3, tile: '5m' }]);
  o.events[0].hand = ['0m', '5m', '5m', '1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '1p', '1z'];
  const result = convert(o);
  assert.deepEqual(result.events.at(-1).consumed, ['5mr', '5m', '5m', '5m']);
});
test('chi preserves called tile and consumed order, rejecting calls from wrong player', () => {
  const actions = [{ kind: 'DiscardTile', seat: 0, tile: '2m', riichi: false, tsumogiri: false },
    { kind: 'ChiPengGang', seat: 1, meldType: 0, tiles: ['1m', '2m', '3m'], froms: [1, 0, 1] }];
  assert.deepEqual(convert(live(actions)).events.at(-1), { type: 'chi', actor: 1, target: 0, pai: '2m', consumed: ['1m', '3m'] });
  actions[0].seat = 2; actions[1].froms[1] = 2;
  assert.throws(() => convert(live(actions)), /chi/);
});
test('dora changes must append and replay record indices cannot disappear', () => {
  assert.throws(() => convert(live([{ kind: 'DealTile', seat: 0, tile: '?', doras: ['1z'] }])), /宝牌/);
  const o = { format: 'mj-observer-v1', mode: 'replay', state: { selfSeat: 1 }, replayCursor: 1,
    replayRecords: [{ ...newRound, source: 'replay', hands: [hand, hand, hand, hand] }] };
  assert.throws(() => convert(o), /序号/);
});
test('end records terminate round without fabricating missing hora details', () => {
  const result = convert(live([{ kind: 'Hule', gameEnded: true }]));
  assert.deepEqual(result.events.slice(-2), [{ type: 'end_kyoku' }, { type: 'end_game' }]);
  assert.throws(() => convert(live([{ kind: 'NoTile' }, { kind: 'DealTile', seat: 0, tile: '1m' }])), /结束/);
});
test('bridge validation rejects unknown fields, concealed opponents, malformed events and excessive size', () => {
  const request = convert(live());
  const attacks = [r => { r.account = 'secret'; }, r => { r.events[0].names[0] = 'real name'; },
    r => { r.events[1].tehais[0][0] = '1m'; }, r => { r.events[1].tehais[1][0] = '?'; },
    r => { r.events.push({ type: 'tsumo', actor: 0, pai: '1m' }); }, r => { r.events.push({ type: 'hora', actor: 0 }); },
    r => { r.events.push({ type: 'dahai', actor: 1, pai: '1m' }); }, r => { r.events[1].private = { hand }; },
    r => { r.events = Array(2001).fill({ type: 'end_kyoku' }); }];
  for (const mutate of attacks) { const r = structuredClone(request); mutate(r); assert.throws(() => validateRequest(r)); }
  const clean = validateRequest(request); clean.events[1].tehais[1][0] = '9m';
  assert.equal(request.events[1].tehais[1][0], '1m');
});

test('three-player (sanma) observations emit majsoul-mjai-3p-v1 with BaBei->nukidora and reject chi or 2m-8m', () => {
  const hand3p = ['1m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '7p', '2s', '3s', '4s', '4z'];
  const live3p = (events = [], seat = 0, remaining = 54) => ({
    format: 'mj-observer-v1',
    mode: 'live',
    state: { selfSeat: seat, complete: true },
    events: [
      { kind: 'NewRound', source: 'live', step: 0, wind: 0, round: 0, honba: 0, sticks: 0, scores: [35000, 35000, 35000], doras: ['1m'], hand: seat === 0 ? [...hand3p, '7z'] : hand3p, remaining },
      ...events.map((e, i) => ({ source: 'live', step: i + 1, ...e }))
    ]
  });
  const withBaBei = convert(live3p([{ kind: 'BaBei', seat: 0 }, { kind: 'DealTile', seat: 0, tile: '9s' }]));
  assert.equal(withBaBei.format, 'majsoul-mjai-3p-v1');
  assert.equal(withBaBei.events[0].names.length, 3);
  assert.equal(withBaBei.events[1].scores.length, 3);
  assert.deepEqual(withBaBei.events.slice(-2), [{ type: 'nukidora', actor: 0, pai: 'N' }, { type: 'tsumo', actor: 0, pai: '9s' }]);

  const nonDealer = convert(live3p([{ kind: 'DiscardTile', seat: 0, tile: '1m', riichi: false, tsumogiri: true }, { kind: 'DealTile', seat: 1, tile: '9p' }], 1, 54));
  assert.equal(nonDealer.format, 'majsoul-mjai-3p-v1');
  assert.equal(nonDealer.events[2].type, 'tsumo');
  assert.equal(nonDealer.events[2].pai, '?');

  assert.throws(() => convert(live3p([{ kind: 'DiscardTile', seat: 0, tile: '2p', riichi: false, tsumogiri: false }, { kind: 'ChiPengGang', seat: 1, meldType: 0, tiles: ['1p', '2p', '3p'], froms: [1, 0, 1] }], 1, 54)), /三麻不支持吃牌/);
  const badTile = live3p();
  badTile.events[0].hand[0] = '5m';
  assert.throws(() => convert(badTile), /2m-8m/);
});
