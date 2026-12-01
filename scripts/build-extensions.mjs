import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, renameSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { dependencies, checkBoundaries, workerImports, agentOnlyModules } from './check-boundaries.mjs';
import { supportsBundledUpdater, assetPrefixFor, renderWindowsUpdater, renderPosixUpdater } from './extension-updater.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const chatContent = ['chat/panel.js', 'chat/agent-profile.js'];
const chatWorker = ['background-chat.js', 'chat/delivery.js', 'chat/integrations.js', 'match-completion-inbox.js', 'review-summary.js'];
const chatOptionsResources = ['chat/options.css', 'chat/options.js'];
const chatResources = [...chatContent, ...chatWorker, ...chatOptionsResources].sort();
const isChatResource = file => file.startsWith('chat/') || chatResources.includes(file);
const geckoSettings = {
  agent: { id: 'majsoul-agent@oreki-l.github.io', strict_min_version: '128.0' },
  collector: { id: 'majsoul-collector@oreki-l.github.io', strict_min_version: '128.0' },
  chat: { id: 'majsoul-agent-chat@oreki-l.github.io', strict_min_version: '128.0' },
};
function normalizeTargets(target = 'chromium') {
  if (target === 'all') return ['chromium', 'firefox'];
  if (target === 'chromium' || target === 'firefox') return [target];
  throw new Error('Unsupported build target: ' + target);
}
function safePath(file) {
  if (file.includes('\\') || file.startsWith('/') || file.includes(':') || file.split('/').includes('..')) throw new Error('Unsafe extension resource: ' + file);
  return file;
}
function htmlScripts(text) { return [...text.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => m[1]); }
function htmlResources(text) { return [...text.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map(m => m[1]); }
function expandWorkerScripts(source, entry, generated = {}) {
  const ordered = [], seen = new Set(), visiting = new Set();
  const read = file => generated[file] ?? readFileSync(join(source, safePath(file)), 'utf8');
  const visit = file => {
    safePath(file);
    if (seen.has(file)) return;
    if (visiting.has(file)) throw new Error('Circular worker import: ' + file);
    visiting.add(file);
    const text = read(file);
    for (const imported of workerImports(text)) visit(posix.join(posix.dirname(file), imported));
    visiting.delete(file);
    seen.add(file);
    ordered.push(file);
  };
  visit(entry);
  return ordered;
}
function toFirefoxManifest(source, name, chromiumManifest, generated = {}) {
  const manifest = structuredClone(chromiumManifest);
  const entry = manifest.background?.service_worker;
  if (!entry) throw new Error('Missing background.service_worker for Firefox profile: ' + name);
  manifest.background = { scripts: expandWorkerScripts(source, entry, generated) };
  manifest.browser_specific_settings = { gecko: { ...geckoSettings[name] } };
  return manifest;
}
export function validateProfile(source, manifest, generated = {}) {
  const files = new Set(), read = file => generated[file] ?? readFileSync(join(source, safePath(file)), 'utf8');
  const exposed = new Set();
  const add = (file, web = false) => {
    safePath(file);
    if (web) {
      if (isChatResource(file)) throw new Error('Chat resources exposed to the game page: ' + file);
      if (exposed.has(file)) return;
      exposed.add(file);
    } else if (files.has(file)) return;
    if (!existsSync(join(source, file))) throw new Error('Missing resource: ' + file);
    files.add(file);
    if (file.endsWith('.js')) for (const dep of dependencies(file, read(file))) add(dep, web);
    if (file.endsWith('.html')) for (const resource of htmlResources(read(file))) add(posix.join(posix.dirname(file), resource), web);
  };
  const verifyOrder = (ordered, label) => {
    const loaded = new Set();
    for (const file of ordered) {
      add(file);
      for (const dep of dependencies(file, read(file))) if (!loaded.has(dep)) throw new Error(`${label}: ${file} requires ${dep} before it`);
      loaded.add(file);
    }
  };
  if (manifest.background?.service_worker && manifest.background?.scripts) {
    throw new Error('Background manifest must not declare both service_worker and scripts');
  }
  const hasChat = manifest.background?.service_worker === 'background-chat.js' ||
    (Array.isArray(manifest.background?.scripts) && manifest.background.scripts.includes('background-chat.js'));
  let chatContentGroups = 0;
  for (const [i, group] of manifest.content_scripts.entries()) {
    const optional = [...group.js, ...(group.css || [])].filter(isChatResource);
    if (optional.length) {
      const appIndex = group.js.indexOf('apps/agent-app.js');
      if (!hasChat || group.world !== 'ISOLATED' || appIndex < chatContent.length || group.all_frames === true ||
          !isDeepStrictEqual(group.matches, ['https://game.maj-soul.com/*']) ||
          !isDeepStrictEqual(optional, chatContent) || !isDeepStrictEqual(group.js.slice(appIndex - chatContent.length, appIndex), chatContent)) {
        throw new Error('Chat frontend must load only before the Agent app in the top-frame ISOLATED world');
      }
      chatContentGroups++;
    }
    verifyOrder(group.js, 'content_scripts[' + i + ']');
    for (const file of group.css || []) add(file);
  }
  if (hasChat && chatContentGroups !== 1) throw new Error('Expected one ISOLATED chat frontend');
  // Classic workers execute each literal importScripts call synchronously, in listed order.
  // Firefox MV3 Event Pages load manifest.background.scripts in declared array order.
  const loaded = new Set();
  const visitWorker = file => {
    if (loaded.has(file)) return;
    add(file);
    const text = read(file);
    for (const imported of workerImports(text)) visitWorker(posix.join(posix.dirname(file), imported));
    for (const dep of dependencies(file, text)) if (!loaded.has(dep)) throw new Error(`${file}: worker dependency ${dep} must be imported first`);
    loaded.add(file);
  };
  if (manifest.background?.service_worker) {
    visitWorker(manifest.background.service_worker);
  } else if (Array.isArray(manifest.background?.scripts)) {
    if (!manifest.background.scripts.length) throw new Error('background.scripts must not be empty');
    verifyOrder(manifest.background.scripts, 'background.scripts');
    for (const file of manifest.background.scripts) loaded.add(file);
  }
  if (!isDeepStrictEqual([...loaded].filter(isChatResource).sort(), hasChat ? chatWorker : [])) throw new Error('Unexpected optional chat worker resources');
  let optionalOptions = [];
  if (manifest.options_ui) {
    const page = manifest.options_ui.page; add(page);
    verifyOrder(htmlScripts(read(page)).map(p => posix.join(posix.dirname(page), p)), page);
    optionalOptions = htmlResources(read(page)).map(p => posix.join(posix.dirname(page), p)).filter(isChatResource);
  }
  if (!isDeepStrictEqual(optionalOptions, hasChat ? chatOptionsResources : [])) throw new Error('Unexpected optional chat options resources');
  for (const group of manifest.web_accessible_resources || []) for (const resource of group.resources) {
    safePath(resource);
    if (resource.includes('*')) {
      const directory = posix.dirname(resource), pattern = new RegExp('^' + posix.basename(resource).split('*').map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
      const matches = readdirSync(join(source, directory)).filter(name => pattern.test(name));
      if (!matches.length) throw new Error('Empty resource pattern: ' + resource);
      for (const name of matches) add(posix.join(directory, name), true);
    } else add(resource, true);
  }
  return [...files].sort();
}
export function checkProfiles(source = join(root, 'extension'), options = {}) {
  const targets = normalizeTargets(options.target ?? 'chromium');
  checkBoundaries(source);
  const baseProfiles = ['agent', 'collector'].map(name => ({ name, manifest: json(join(source, 'profiles', name + '.json')) }));
  if (!isDeepStrictEqual(json(join(source, 'manifest.json')), baseProfiles[0].manifest)) throw new Error('Default manifest differs from explicit agent profile');
  const chat = structuredClone(baseProfiles[0].manifest);
  chat.name += ' (Chat)';
  chat.permissions.push('alarms');
  chat.background.service_worker = 'background-chat.js';
  const isolated = chat.content_scripts.find(group => group.js.includes('apps/agent-app.js'));
  isolated.js.splice(isolated.js.indexOf('apps/agent-app.js'), 0, ...chatContent);
  const optionsHtml = readFileSync(join(source, 'options.html'), 'utf8');
  const fragment = readFileSync(join(source, 'chat/options-fragment.html'), 'utf8');
  const slots = [
    ['</head>', '<link rel="stylesheet" href="chat/options.css"></head>'],
    ['</nav>', '<button type="button" id="navChannels">聊天分享</button></nav>'],
    ['</main>', '</main>' + fragment],
    ['</body>', '<script src="chat/options.js"></script></body>'],
  ];
  const chatOptions = slots.reduce((html, [slot, markup]) => {
    if (html.split(slot).length !== 2) throw new Error('Expected one chat options slot: ' + slot);
    return html.replace(slot, () => markup);
  }, optionsHtml);
  baseProfiles.push({ name: 'chat', manifest: chat, generated: { 'options.html': chatOptions } });
  const profiles = [];
  for (const target of targets) {
    for (const base of baseProfiles) {
      const manifest = target === 'firefox'
        ? toFirefoxManifest(source, base.name, base.manifest, base.generated)
        : structuredClone(base.manifest);
      const profile = { target, name: base.name, manifest };
      if (base.generated) profile.generated = { ...base.generated };
      profiles.push(profile);
    }
  }
  const version = json(join(root, 'package.json')).version;
  for (const profile of profiles) {
    if (profile.manifest.version !== version) throw new Error('Profile version differs: ' + profile.name);
    profile.files = validateProfile(source, profile.manifest, profile.generated);
    const chatFiles = profile.files.filter(isChatResource);
    const alarms = [...profile.manifest.permissions, ...(profile.manifest.optional_permissions || [])].includes('alarms');
    if (profile.name !== 'chat' && (chatFiles.length || alarms)) throw new Error('Chat resources escaped the optional profile');
    if (profile.name === 'chat' && (!isDeepStrictEqual(chatFiles, chatResources) || !profile.manifest.permissions.includes('alarms'))) throw new Error('Optional chat profile has unexpected resources or permissions');
    if (profile.name === 'collector' && profile.files.some(file => agentOnlyModules.includes(file) || /^(?:analysis(?:-panel)?\.(?:js|css)|naga-panel\.(?:js|css)|hand-hints\.js|mahjong-analysis\.js|agent\.js|engine-agent\.js|harness\.js|adapters\/(?:model-endpoint|engine-endpoint|mjai|naga-replay)\.js|contracts\/engine-result\.js|options\.)/.test(file))) throw new Error('Collector dependency closure contains analysis/model files');
  }
  return profiles;
}
function compareSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}
export function buildExtensions(destination = join(root, 'dist'), options = {}) {
  const source = options.source ?? join(root, 'extension');
  const profiles = checkProfiles(source, { target: options.target ?? 'chromium' }), outputs = [];
  mkdirSync(destination, { recursive: true });
  const pkg = json(join(root, 'package.json'));
  const project = pkg.name;
  const runtimeReleaseVersion = options.runtimeReleaseVersion !== undefined
    ? (options.runtimeReleaseVersion || undefined)
    : (typeof pkg.modelManagerRelease === 'string' && pkg.modelManagerRelease ? pkg.modelManagerRelease : undefined);
  if (runtimeReleaseVersion !== undefined && (!/^\d+\.\d+\.\d+$/.test(runtimeReleaseVersion) ||
      profiles.some(({ manifest }) => compareSemver(runtimeReleaseVersion, manifest.version) > 0))) {
    throw new Error('Runtime release version must be a valid semver not newer than the extension version');
  }
  const names = { agent: project, collector: 'majsoul-collector', chat: 'majsoul-agent-chat' };
  for (const { target: profileTarget, name, manifest, files, generated = {} } of profiles) {
    const suffix = profileTarget === 'firefox' ? '-firefox' : '';
    const directory = join(destination, `${names[name]}${suffix}-${manifest.version}`);
    if (existsSync(directory)) renameSync(directory, directory + '.previous-' + Date.now());
    mkdirSync(directory);
    for (const file of files) {
      const target = join(directory, file);
      mkdirSync(join(directory, posix.dirname(file)), { recursive: true });
      if (file === 'options.html' && runtimeReleaseVersion) {
        const html = generated[file] ?? readFileSync(join(source, file), 'utf8');
        const slot = 'data-model-manager-release=""';
        if (html.split(slot).length !== 2) throw new Error('Expected one model manager release slot');
        writeFileSync(target, html.replace(slot, `data-model-manager-release="${runtimeReleaseVersion}"`));
      } else if (Object.hasOwn(generated, file)) writeFileSync(target, generated[file]);
      else cpSync(join(source, file), target);
    }
    writeFileSync(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) cpSync(join(root, notice), join(directory, notice));
    cpSync(join(root, 'licenses'), join(directory, 'licenses'), { recursive: true });
    if (supportsBundledUpdater(name)) {
      const assetPrefix = assetPrefixFor({ projectName: project, profile: name, target: profileTarget });
      writeFileSync(join(directory, 'update.cmd'), renderWindowsUpdater({ assetPrefix, profile: name, target: profileTarget }), 'utf8');
      writeFileSync(join(directory, 'update.sh'), renderPosixUpdater({ assetPrefix, profile: name, target: profileTarget }), { encoding: 'utf8', mode: 0o755 });
    }
    validateProfile(directory, manifest);
    outputs.push(directory);
  }
  return outputs;
}
export function parseBuildArgs(argv) {
  let destination, runtimeReleaseVersion, target = 'all';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --target');
      target = argv[++i];
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--runtime-release-version') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --runtime-release-version');
      runtimeReleaseVersion = argv[++i];
    } else if (arg.startsWith('--runtime-release-version=')) {
      runtimeReleaseVersion = arg.slice('--runtime-release-version='.length);
    } else if (arg.startsWith('-')) {
      throw new Error('Unknown option: ' + arg);
    } else if (destination === undefined) {
      destination = arg;
    } else {
      throw new Error('Unexpected argument: ' + arg);
    }
  }
  normalizeTargets(target);
  return { destination, target, ...(runtimeReleaseVersion !== undefined ? { runtimeReleaseVersion } : {}) };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { destination, target, runtimeReleaseVersion } = parseBuildArgs(process.argv.slice(2));
  const { bundlePiRuntime } = await import('./bundle-pi-runtime.mjs');
  await bundlePiRuntime();
  for (const path of buildExtensions(destination, { target, runtimeReleaseVersion })) console.log(path);
}
