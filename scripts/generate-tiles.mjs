// Light-theme Riichi Mahjong SVG tile faces derived from FluffyStuff/riichi-mahjong-tiles (CC0-1.0).
// Pure vector paths, no game assets, external fonts or network resources.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const destination = fileURLToPath(new URL('../extension/tiles/', import.meta.url));
const check = process.argv.includes('--check');
const fromIndex = process.argv.indexOf('--from');
const sourceDir = fromIndex !== -1 ? process.argv[fromIndex + 1] : null;

const TILE_MAP = [
  ['0m', 'Man5-Dora'], ['1m', 'Man1'], ['2m', 'Man2'], ['3m', 'Man3'], ['4m', 'Man4'],
  ['5m', 'Man5'], ['6m', 'Man6'], ['7m', 'Man7'], ['8m', 'Man8'], ['9m', 'Man9'],
  ['0p', 'Pin5-Dora'], ['1p', 'Pin1'], ['2p', 'Pin2'], ['3p', 'Pin3'], ['4p', 'Pin4'],
  ['5p', 'Pin5'], ['6p', 'Pin6'], ['7p', 'Pin7'], ['8p', 'Pin8'], ['9p', 'Pin9'],
  ['0s', 'Sou5-Dora'], ['1s', 'Sou1'], ['2s', 'Sou2'], ['3s', 'Sou3'], ['4s', 'Sou4'],
  ['5s', 'Sou5'], ['6s', 'Sou6'], ['7s', 'Sou7'], ['8s', 'Sou8'], ['9s', 'Sou9'],
  ['1z', 'Ton'], ['2z', 'Nan'], ['3z', 'Shaa'], ['4z', 'Pei'],
  ['5z', 'Haku'], ['6z', 'Hatsu'], ['7z', 'Chun'],
];

const EXPECTED_HASHES = {
  '0m': '43e8c5137b0459a4223c61808b69c8cb8c4542da9176d920e750ae4bd55b378b',
  '1m': '5f4d09ee26fff984dd19ee90c7b125e81d2cdfc505306b86f5fd9f95497a07a4',
  '2m': '0b095647a4fdc98584a78ae5ae4888c80605cb7ab70a165ce0126ea69ba3463c',
  '3m': 'cceb213a8367c1d7e77c42779f8f81a7ce634584b75affbc12a8c48a613a20aa',
  '4m': 'a7642bb0918f68fb6d7815f76a66a2f74a08e1bf039a1f6e14c8a6551f216c9a',
  '5m': '42f63bb8ebd611086ceef9796717e17772465e66bf193bda328eed74f8e25624',
  '6m': 'd06f5f68c8556f923e2455c8d6932caf698db2d0fdcde377aa59473b0ec5a162',
  '7m': '16e0c0f0ce79a89dd39baa9e60d73e90ed6c7d239f92dccc3653e0b8d2f3000b',
  '8m': '294113d9c23aacb254953e16d83049eead5fd0d651c075ac4d86fbc52dc7a597',
  '9m': '825df45e77ddd677964164339db5ab9b7bb23970b30b85e2120fe6ff29d8f65a',
  '0p': 'f7395238c82e68ed34b23a8fd57fd78b9f43e967f96201d5450a969afae572b9',
  '1p': '67bd3b23a381a71d4ea6e6dd228f99aec5ef777f73a695e8a300495f287d2236',
  '2p': 'b74658c2e10ec13e2c20cbbeef6283f17f9f8e57082f15a133278cc116cefaaa',
  '3p': 'c0fcdca45b1006920746d553f4ce4fd0476b0563b8bc57d441d824db5f0affca',
  '4p': 'f04898d285dfcf25b13ee36483ce9d7899d7e4003f99496698d949501ae32379',
  '5p': 'f2ed4955af845cabe6930f8fac8ed24def9b330c2aa7da7a1098807434b90cb9',
  '6p': '7b387f13ef706c4d869a7c59161884b0d4c851cdb0933097f4956262381ade8f',
  '7p': '6b1ee740a6c48f394795d5c25d57dd5587efc79d72d2947730dd22217bbb947d',
  '8p': 'e9f6b940dbcccdf382ecf60b4b295ec5d50ff1c742c95ff3b12a7c4764dd32b4',
  '9p': '9fcc1da3d3b113a8bce4d51d54410d4b894b44ce3c768b79057094e4dbbe88b1',
  '0s': 'c3aff64a259e8fe60b512e0aa0d8dc5e23ea1883aa9bc13a9706c117c8207b32',
  '1s': '029f1522c44711ba2dd54d728873466900e35b22d6891a78b0a510105db13cd9',
  '2s': 'd09bbc39c115cee506e4d31805dd853f4386e47c77c0c6508e01ee76576d89a8',
  '3s': 'b21504dc15b9bdc2d48a321e06000df13d4147a690a3c0261ea1277a6612a72c',
  '4s': 'b32e3b347fc829968660cb5189144ce5857e6a90a115c12cb474005696b66d5d',
  '5s': 'af2df49d5638b382cbde7fde645b8aad23e2c3b43a4ee856149b91dc4c536650',
  '6s': '6da527d2edfa94640dad554cbcf968cb120a3ab0c76cd6cd1603147a2b7ad19f',
  '7s': '2485a0cda7b4878b0026de9179cb2a819ee7670d36abffe71ea76bfb290e29a8',
  '8s': '181e8cd5588b699e35ff9eec941da844d8f87dd2586c856ee99df2ad78e75866',
  '9s': 'b254bf68a33f56c67186efc30937c64fce903e43f67df588897c3651c7a2c719',
  '1z': '60af1981941b0e5944349debdee6b8c6a669c6366d5606105a7013b68391c0b8',
  '2z': '329b356f7694165948dbea03d347d965afa2515a9fbd4ebd97e026b9046fd2e2',
  '3z': 'b950045c734954c165e2cd1a7009d71174c94f8611e0949da8a9a979b25cdfce',
  '4z': '2aee4e7039a45e438a0fb59309f3077d08ba4f54ae2ebcdb37756f2c78e204c0',
  '5z': 'e457a9cc1ab6689e39155ab24a8e5bd556561553619f244d86da149fdc0649c8',
  '6z': '01384424bc2ed1a4b49206d8c8d9456749a32c9a5084c1e4029dcd5a45f81b91',
  '7z': '9908d578e459ffe81ee7dffefd778f43a1acba0d14b84a9c6a91788882a05966',
};

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function extractArtwork(rawSvg) {
  let body = rawSvg
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<defs[\s\S]*?<\/defs>/gi, '')
    .replace(/<sodipodi:namedview[\s\S]*?<\/sodipodi:namedview>/gi, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/\s+(?:inkscape|sodipodi):[a-zA-Z0-9_-]+="[^"]*"/g, '')
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .trim();
  return body;
}

function buildTileSvg(code, rawSvg) {
  const art = code === '5z'
    ? '<rect x="46" y="52" width="208" height="296" rx="16" fill="none" stroke="#b6c2cc" stroke-width="6"/>'
    : `<g transform="translate(15 20) scale(0.9)">${extractArtwork(rawSvg)}</g>`;
  const needsXlink = art.includes('xlink:href');
  const xlinkNs = needsXlink ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';
  const base = '<rect x="4" y="4" width="292" height="392" rx="34" fill="#f7f3ee" stroke="#b9c3ca" stroke-width="6"/>'
    + '<path d="M28 380h244" stroke="#d8d2ca" stroke-width="8" stroke-linecap="round"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg"${xlinkNs} width="300" height="400" viewBox="0 0 300 400" role="img" aria-labelledby="name"><title id="name">${code}</title>${base}${art}</svg>\n`;
}

mkdirSync(destination, { recursive: true });

if (sourceDir) {
  const hashes = {};
  for (const [code, upstreamName] of TILE_MAP) {
    const raw = readFileSync(join(sourceDir, `${upstreamName}.svg`), 'utf8');
    const content = buildTileSvg(code, raw);
    writeFileSync(join(destination, `${code}.svg`), content, 'utf8');
    hashes[code] = sha256(content);
  }
  console.log(`Generated ${TILE_MAP.length} SVG tile faces from ${sourceDir}.`);
  if (process.argv.includes('--print-hashes')) {
    console.log(JSON.stringify(hashes, null, 2));
  }
} else if (check) {
  for (const [code] of TILE_MAP) {
    const path = join(destination, `${code}.svg`);
    const content = readFileSync(path, 'utf8');
    if (!content.startsWith('<svg ') || !content.includes(`<title id="name">${code}</title>`)) {
      throw new Error('Invalid tile SVG header: ' + code);
    }
    const sanitized = content
      .replaceAll('xmlns="http://www.w3.org/2000/svg"', '')
      .replaceAll('xmlns:xlink="http://www.w3.org/1999/xlink"', '');
    if (/<(?:script|text|foreignObject|image)\b|https?:\/\//i.test(sanitized)) {
      throw new Error('Disallowed element or external reference in tile SVG: ' + code);
    }
    if (EXPECTED_HASHES[code] && sha256(content) !== EXPECTED_HASHES[code]) {
      throw new Error('Tile SVG hash mismatch (regenerate with --from): ' + code);
    }
  }
  console.log(`Verified ${TILE_MAP.length} SVG tile faces.`);
} else {
  console.log('Tiles are pre-generated from FluffyStuff/riichi-mahjong-tiles (CC0-1.0). Pass --from <Regular-dir> to regenerate or --check to verify.');
}
