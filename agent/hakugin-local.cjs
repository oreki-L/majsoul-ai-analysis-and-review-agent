'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const source = require('./hakugin-source.json');
const { createHakuginRunner } = require('./hakugin-process.cjs');
const { createEngineServer } = require('./engine-server.cjs');
const { sampleRequest3p } = require('./mortal-sample.cjs');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');

function identity() {
  return {
    model: source.model,
    modelRevision: source.modelRevision,
    checkpoint: source.files[0].sha256,
    sourceCommit: source.sourceCommit,
    runtime: 'win64-py3119-torch270cpu-hakugin-v8-' + source.native.sha256.slice(0, 16)
  };
}
function runtimeConfig({ dir, python, profile = source.profile }) {
  if (profile !== source.profile) throw new Error('UNKNOWN_PROFILE');
  return {
    command: python || path.resolve(dir, 'python/python.exe'),
    args: ['-B', '-I', path.join(__dirname, 'hakugin-worker.py'), '--dir', path.resolve(dir), '--profile', profile],
    profile
  };
}
async function verifyFiles(dir) {
  for (const item of source.files) {
    const data = await fs.readFile(path.join(dir, item.name));
    if (hash(data) !== item.sha256 || (item.size && data.length !== item.size)) throw new Error('SOURCE_HASH_MISMATCH: ' + item.name);
  }
  const build = JSON.parse(await fs.readFile(path.join(dir, 'libriichi-build.json'), 'utf8'));
  if (build.sourceCommit !== source.sourceCommit || build.sha256 !== source.native.sha256 || build.abi !== source.native.abi || JSON.stringify(build.features) !== '["pymod"]' || hash(await fs.readFile(path.join(dir, 'libriichi.pyd'))) !== build.sha256) throw new Error('NATIVE_BUILD_MISMATCH');
}
function sampleReplayRequest() {
  return { ...sampleRequest3p(), mode: 'replay' };
}
async function check(options, keep = false) {
  await verifyFiles(options.dir);
  const runner = createHakuginRunner(runtimeConfig(options));
  let retained = false;
  try {
    await runner.start();
    const sample = sampleReplayRequest();
    const result = await runner.infer(sample);
    const own = sample.events[1].tehais[sample.seat], draw = sample.events.at(-1);
    if (result.action?.type !== 'dahai' || result.action.actor !== sample.seat || !own.concat(draw.pai).includes(result.action.pai)) throw new Error('REAL_INFERENCE_INVALID_ACTION');
    if (keep) { retained = true; return runner; }
    return result;
  } finally {
    if (!retained) await runner.close();
  }
}
async function main(argv) {
  const args = [...argv], mode = args.shift(), options = { port: source.defaultPort, profile: source.profile };
  if (mode === 'catalog') { console.log(JSON.stringify(source)); return; }
  if (!['check', 'serve'].includes(mode)) throw new Error('Usage: node agent/hakugin-local.cjs check|serve --dir MODEL_DIR [--python PYTHON_EXE] [--port 17348]');
  while (args.length) {
    const k = args.shift();
    if (!['--dir', '--python', '--port'].includes(k) || !args.length) throw new Error('INVALID_ARGUMENTS');
    options[k.slice(2)] = k === '--port' ? Number(args.shift()) : args.shift();
  }
  if (!options.dir) throw new Error('INVALID_ARGUMENTS');
  const value = await check(options, mode === 'serve');
  if (mode === 'check') { console.log(JSON.stringify(value)); return; }
  let service;
  try {
    service = createEngineServer({ runner: value, token: process.env.MJAI_ENGINE_TOKEN });
    await new Promise((r, j) => { service.server.once('error', j); service.server.listen(options.port, '127.0.0.1', r); });
  } catch (e) { await value.close(); throw e; }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.close().catch(() => { process.exitCode = 1; }));
  console.log(`Engine bridge (Sanma Replay-Only): http://127.0.0.1:${service.server.address().port}/analyze`);
  console.log(`Bearer token: ${service.token}`);
}
module.exports = { source, identity, runtimeConfig, verifyFiles, sampleReplayRequest, check, main };
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(/^[A-Z_]+(?::|$)/.test(error.message) ? error.message : 'HAKUGIN_FAILED'); process.exitCode = 1; });
