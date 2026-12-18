'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const source = require('./akagi-native-source.json');
const source3p = require('./akagi-native-3p-source.json');
const { sampleRequest: sampleRequest4p, sampleRequest3p } = require('./mortal-sample.cjs');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
function sourceForProfile(profile = 'akagi-v3-native') {
  if (profile === 'akagi-v3-native') return source;
  if (profile === 'akagi-v3-native-3p') return source3p;
  throw new Error('UNKNOWN_PROFILE');
}
function sampleRequest(profile = 'akagi-v3-native') {
  return profile === 'akagi-v3-native-3p' ? sampleRequest3p() : sampleRequest4p();
}
function identity(profile = 'akagi-v3-native') {
  const selected = sourceForProfile(profile);
  if (!selected.runtime.buildId) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
  return { model: selected.model, runtime: selected.runtime.buildId, checkpoint: selected.files.find(x => x.role === 'weights').sha256, sourceCommit: selected.sourceCommit };
}
function runtimeConfig({ dir, runtimeDir, profile = 'akagi-v3-native' }) {
  const selected = sourceForProfile(profile);
  const args = selected.playerCount === 3
    ? ['--players', '3', '--weights', path.resolve(dir, selected.weightAsset)]
    : ['--weights', path.resolve(dir, selected.weightAsset)];
  return { command: path.resolve(runtimeDir, selected.runtime.executable), args, identity: identity(profile) };
}
async function verifyFiles(dir, runtimeDir, profile = 'akagi-v3-native') {
  const selected = sourceForProfile(profile);
  if (!selected.runtime.files.length) throw new Error('NATIVE_RUNTIME_UNAVAILABLE');
  for (const [base, files] of [[dir, selected.files], [runtimeDir, selected.runtime.files]]) for (const file of files) {
    const data = await fs.readFile(path.join(base, file.name));
    if (data.length !== file.size || hash(data) !== file.sha256) throw new Error('SOURCE_HASH_MISMATCH');
  }
}
function validateWarmup(request, result) {
  const own = request.events[1].tehais[request.seat], draw = request.events.at(-1);
  if (result.action?.type !== 'dahai' || result.action.actor !== request.seat || !own.concat(draw.pai).includes(result.action.pai)) throw new Error('REAL_INFERENCE_INVALID_ACTION');
}
async function check(options, keep = false) {
  const profile = options.profile || 'akagi-v3-native';
  await verifyFiles(options.dir, options.runtimeDir, profile);
  const { createAkagiNativeRunner } = require('./akagi-native-process.cjs');
  const runner = createAkagiNativeRunner(runtimeConfig({ ...options, profile }));
  let retained = false;
  try { await runner.start(); const sample = sampleRequest(profile); const result = await runner.infer(sample); validateWarmup(sample, result); if (keep) { retained = true; return runner; } return result; }
  finally { if (!retained) await runner.close(); }
}
async function main(argv) {
  const args = [...argv], mode = args.shift(), options = { profile: 'akagi-v3-native', port: null };
  if (mode === 'catalog') {
    const profileIdx = args.indexOf('--profile');
    const profile = profileIdx >= 0 ? args[profileIdx + 1] : 'akagi-v3-native';
    console.log(JSON.stringify(sourceForProfile(profile))); return;
  }
  if (!['check', 'serve'].includes(mode)) throw new Error('Usage: node agent/akagi-native-local.cjs check|serve --dir MODEL_DIR --runtimeDir RUNTIME_DIR [--profile akagi-v3-native|akagi-v3-native-3p] [--port 17345]');
  while (args.length) {
    const k = args.shift();
    if (!['--dir', '--runtimeDir', '--port', '--profile'].includes(k) || !args.length) throw new Error('INVALID_ARGUMENTS');
    options[k.slice(2)] = k === '--port' ? Number(args.shift()) : args.shift();
  }
  if (!options.dir || !options.runtimeDir) throw new Error('INVALID_ARGUMENTS');
  options.port ??= sourceForProfile(options.profile).defaultPort;
  const value = await check(options, mode === 'serve');
  if (mode === 'check') { console.log(JSON.stringify(value)); return; }
  const { createEngineServer } = require('./engine-server.cjs'); let service;
  try { service = createEngineServer({ runner: value, token: process.env.MJAI_ENGINE_TOKEN }); await new Promise((r, j) => { service.server.once('error', j); service.server.listen(options.port, '127.0.0.1', r); }); }
  catch (e) { await value.close(); throw e; }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.close().catch(() => { process.exitCode = 1; }));
  console.log(`Engine bridge: http://127.0.0.1:${service.server.address().port}/analyze`); console.log(`Bearer token: ${service.token}`);
}
module.exports = { source, source3p, sourceForProfile, identity, runtimeConfig, verifyFiles, sampleRequest, validateWarmup, check, main };
if(require.main===module)main(process.argv.slice(2)).catch(error=>{console.error(/^[A-Z_]+$/.test(error.message)?error.message:'AKAGI_NATIVE_FAILED');process.exitCode=1;});
