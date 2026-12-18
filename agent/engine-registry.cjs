'use strict';
// Fixed drivers only. Unknown profiles never fall through to another engine.
const drivers = Object.freeze({
  'mortal-s42-onnx': { runtimeKind: 'onnx', runnerKind: 'mortal-v4-onnx', playerCount: 4, defaultPort: 17346, weightAsset: 'model.onnx', sourceUrl: 'https://huggingface.co/xzhe121/Mortal-S42-onnx' },
  'mortal-s42': { runtimeKind: 'python', runnerKind: 'mortal-v4', playerCount: 4, defaultPort: 17342, weightAsset: 's42-inference.pth', sourceUrl: 'https://huggingface.co/haor/Mortal-S42' },
  'yuchen-582500': { runtimeKind: 'python', runnerKind: 'mortal-v4', playerCount: 4, defaultPort: 17344, weightAsset: 'mortal_582500.pth', sourceUrl: 'https://huggingface.co/Yuchen1457/mortal-582500' },
  'akagi-v3-native': { runtimeKind: 'native', runnerKind: 'akagi-native', playerCount: 4, defaultPort: 17345, weightAsset: 'akagi4p.safetensors', sourceUrl: 'https://github.com/shinkuan/Akagi' },
  'akagi-v3-native-3p': { runtimeKind: 'native', runnerKind: 'akagi-native', playerCount: 3, defaultPort: 17347, weightAsset: 'akagi3p.safetensors', sourceUrl: 'https://github.com/shinkuan/Akagi' },
  'hakugin-v8-3p-replay': { runtimeKind: 'python', runnerKind: 'hakugin-v8', playerCount: 3, replayOnly: true, defaultPort: 17348, weightAsset: 'hakugin-v8-boost1b-best.pth', sourceUrl: 'https://github.com/Nagarashima/sanma-mahjong-ai-hakugin' }
});
for (const driver of Object.values(drivers)) Object.freeze(driver);
function driverFor(id) {
  if (!Object.hasOwn(drivers, id)) throw Object.assign(new Error('UNKNOWN_PROFILE'), { code: 'UNKNOWN_PROFILE' });
  return drivers[id];
}
function sourceFor(id) {
  const driver = driverFor(id);
  if (driver.runnerKind === 'akagi-native') return id === 'akagi-v3-native-3p' ? require('./akagi-native-3p-source.json') : require('./akagi-native-source.json');
  if (driver.runnerKind === 'hakugin-v8') return require('./hakugin-source.json');
  if (driver.runnerKind === 'mortal-v4' || driver.runnerKind === 'mortal-v4-onnx') {
    const source = require('./mortal-profile.cjs').sourceForProfile(id);
    return { ...source, files: source.files.map(file => ({ ...file, url: file.url || `https://raw.githubusercontent.com/Equim-chan/Mortal/${source.sourceCommit}/${file.upstream}` })) };
  }
  throw Object.assign(new Error('UNSUPPORTED_ENGINE_DRIVER'), { code: 'UNSUPPORTED_ENGINE_DRIVER' });
}
module.exports = { driverFor, sourceFor };
