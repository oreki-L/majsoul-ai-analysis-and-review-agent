const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, existsSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, basename } = require('node:path');
const vm = require('node:vm');

test('collector installs without model files, optional model hosts or settings; full Agent keeps them', async () => {
  const { buildExtensions } = await import('../scripts/build-extensions.mjs');
  const temporary = mkdtempSync(join(tmpdir(), 'majsoul-profiles-'));
  try {
    const [agent, collector, chat] = buildExtensions(temporary);
    for (const directory of [agent, collector, chat]) {
      for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses/SOURCES.md', 'licenses/pi-LICENSE.txt', 'licenses/typebox-LICENSE.txt']) {
        assert.ok(existsSync(join(directory, file)), file);
        assert.equal(readFileSync(join(directory, file), 'utf8'), readFileSync(join(__dirname, '..', file), 'utf8'));
      }
      const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json')));
      for (const group of manifest.content_scripts) for (const script of group.js) assert.ok(existsSync(join(directory, script)));
      assert.ok(existsSync(join(directory, manifest.background.service_worker)));
      assert.equal(readdirSync(join(directory, 'tiles')).filter(n => n.endsWith('.svg')).length, 37);
    }
    const manifest = JSON.parse(readFileSync(join(collector, 'manifest.json')));
    assert.equal('options_ui' in manifest, false); assert.equal('optional_host_permissions' in manifest, false);
    assert.deepEqual(manifest.permissions, ['storage']);
    const standard = JSON.parse(readFileSync(join(agent, 'manifest.json')));
    const optional = JSON.parse(readFileSync(join(chat, 'manifest.json')));
    for (const directory of [agent, collector]) {
      assert.equal(existsSync(join(directory, 'chat')), false);
      assert.equal(existsSync(join(directory, 'background-chat.js')), false);
      assert.equal(existsSync(join(directory, 'match-completion-inbox.js')), false);
      assert.equal(existsSync(join(directory, 'review-summary.js')), false);
    }
    assert.equal(existsSync(join(collector, 'update.cmd')), false);
    assert.equal(existsSync(join(collector, 'update.sh')), false);
    for (const [dir, prefix, prof] of [[agent, 'majsoul-ai-analysis-and-review-agent', 'agent'], [chat, 'majsoul-agent-chat', 'chat']]) {
      assert.ok(existsSync(join(dir, 'update.cmd')), 'missing update.cmd in ' + prof);
      assert.ok(existsSync(join(dir, 'update.sh')), 'missing update.sh in ' + prof);
      assert.match(readFileSync(join(dir, 'update.cmd'), 'utf8'), new RegExp(`\\$AssetPrefix = '${prefix}'`));
      assert.match(readFileSync(join(dir, 'update.sh'), 'utf8'), new RegExp(`ASSET_PREFIX='${prefix}'`));
    }
    assert.deepEqual(standard.permissions, ['storage']);
    assert.deepEqual(optional.permissions, ['storage', 'alarms']);
    assert.deepEqual(optional.optional_host_permissions, standard.optional_host_permissions);
    assert.deepEqual(optional.web_accessible_resources, standard.web_accessible_resources);
    assert.equal(standard.background.service_worker, 'background.js');
    assert.equal(optional.background.service_worker, 'background-chat.js');
    assert.deepEqual(optional.content_scripts.find(group => group.world === 'ISOLATED').js.slice(-3),
      ['chat/panel.js', 'chat/agent-profile.js', 'apps/agent-app.js']);
    assert.deepEqual(readdirSync(join(chat, 'chat')), ['agent-profile.js', 'delivery.js', 'integrations.js', 'options.css', 'options.js', 'panel.js']);
    for (const file of ['match-completion-inbox.js', 'review-summary.js']) assert.ok(existsSync(join(chat, file)), file);
    assert.doesNotMatch(readFileSync(join(agent, 'options.html'), 'utf8'), /navChannels|(?:href|src)=["'][^"']*chat\//);
    assert.match(readFileSync(join(chat, 'options.html'), 'utf8'), /navChannels/);
    for (const file of ['collector/controller.js', 'collector/browser-adapter.js', 'overlay.js']) {
      assert.ok(existsSync(join(collector, file)), file);
      assert.ok(existsSync(join(agent, file)), file);
    }
    assert.ok(existsSync(join(collector, 'apps/collector-app.js')));
    assert.equal(existsSync(join(collector, 'apps/agent-app.js')), false);
    for (const file of ['pi-runtime.js', 'round-context.js', 'model-usage.js', 'model-session-transport.js', 'agent-run-store.js']) {
      assert.equal(existsSync(join(collector, file)), false, 'collector excludes ' + file);
    }
    assert.ok(existsSync(join(agent, 'apps/agent-app.js')));
    assert.equal(existsSync(join(agent, 'apps/collector-app.js')), false);
    for (const script of ['model-config-store.js', 'model-analysis-worker.js', 'contracts/snapshot.js', 'collector/snapshot-adapter.js', 'adapters/model-endpoint.js', 'adapters/mjai.js', 'adapters/naga-replay.js', 'naga-panel.js', 'naga-panel.css', 'adapters/engine-endpoint.js', 'contracts/engine-result.js', 'engine-agent.js', 'analysis.js', 'analysis-panel.js', 'analysis-panel.css', 'hand-hints.js', 'floating-panel.js', 'mahjong-analysis.js', 'agent.js', 'harness.js', 'background.js', 'options.html']) {
      assert.equal(existsSync(join(collector, script)), false, script);
      assert.ok(existsSync(join(agent, script)), script);
    }
    const listeners = [], context = { URL, chrome: { runtime: { id: 'collector', onMessage: { addListener: fn => listeners.push(fn) } },
      storage: { local: { setAccessLevel() {} } } } };
    context.importScripts = (...files) => files.forEach(file => vm.runInNewContext(readFileSync(join(collector, file), 'utf8'), context));
    vm.runInNewContext(readFileSync(join(collector, 'collector-background.js'), 'utf8'), context);
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0]({ type: 'model:analyze' }, {}, () => { throw new Error('Unexpected model response'); }), undefined);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});

test('optional profile rejects misplaced frontend, web-exposed worker files and incomplete worker imports', async () => {
  const { checkProfiles, validateProfile } = await import('../scripts/build-extensions.mjs');
  const source = join(__dirname, '../extension');
  const { manifest, generated } = checkProfiles(source).find(profile => profile.name === 'chat');
  const mutate = change => { const next = structuredClone(manifest); change(next); return next; };
  for (const change of [group => { group.world = 'MAIN'; }, group => { group.all_frames = true; },
    group => { group.js.splice(group.js.indexOf('chat/agent-profile.js'), 1); }, group => { group.js.reverse(); }]) {
    assert.throws(() => validateProfile(source, mutate(next => change(next.content_scripts.find(group => group.world === 'ISOLATED'))), generated), /ISOLATED/);
  }
  for (const resource of ['chat/*.js', '*completion-inbox.js', 'review-summary.js', 'options.html']) {
    assert.throws(() => validateProfile(source, mutate(next => next.web_accessible_resources[0].resources.push(resource)), generated), /exposed to the game page/);
  }
  const worker = readFileSync(join(source, 'background-chat.js'), 'utf8');
  for (const file of ['match-completion-inbox.js', 'review-summary.js']) {
    assert.throws(() => validateProfile(source, manifest, { ...generated, 'background-chat.js': worker.replace(`'${file}', `, '') }), /worker dependency|worker resources/);
  }
});

test('firefox target emits Event Page background.scripts with gecko settings and runs collector without chrome/importScripts', async () => {
  const { buildExtensions, validateProfile } = await import('../scripts/build-extensions.mjs');
  const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
  const temporary = mkdtempSync(join(tmpdir(), 'majsoul-firefox-profiles-'));
  try {
    const outputs = buildExtensions(temporary, { target: 'firefox' });
    assert.equal(outputs.length, 3);
    const [agent, collector, chat] = outputs;
    assert.deepEqual(outputs.map(dir => basename(dir)), [
      `${pkg.name}-firefox-${pkg.version}`,
      `majsoul-collector-firefox-${pkg.version}`,
      `majsoul-agent-chat-firefox-${pkg.version}`,
    ]);
    const expectedGecko = new Map([
      [agent, { id: 'majsoul-agent@oreki-l.github.io', strict_min_version: '128.0' }],
      [collector, { id: 'majsoul-collector@oreki-l.github.io', strict_min_version: '128.0' }],
      [chat, { id: 'majsoul-agent-chat@oreki-l.github.io', strict_min_version: '128.0' }],
    ]);
    for (const directory of outputs) {
      const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
      assert.equal('service_worker' in manifest.background, false);
      assert.ok(Array.isArray(manifest.background.scripts) && manifest.background.scripts.length > 0);
      assert.deepEqual(manifest.browser_specific_settings?.gecko, expectedGecko.get(directory));
      for (const group of manifest.content_scripts) for (const script of group.js) assert.ok(existsSync(join(directory, script)), script);
      for (const script of manifest.background.scripts) assert.ok(existsSync(join(directory, script)), script);
      assert.doesNotThrow(() => validateProfile(directory, manifest));
    }
    const agentManifest = JSON.parse(readFileSync(join(agent, 'manifest.json'), 'utf8'));
    const collectorManifest = JSON.parse(readFileSync(join(collector, 'manifest.json'), 'utf8'));
    const chatManifest = JSON.parse(readFileSync(join(chat, 'manifest.json'), 'utf8'));
    assert.equal(agentManifest.background.scripts.at(-1), 'background.js');
    assert.equal(chatManifest.background.scripts.at(-1), 'background-chat.js');
    assert.ok(chatManifest.background.scripts.indexOf('background.js') < chatManifest.background.scripts.indexOf('background-chat.js'));
    assert.deepEqual(chatManifest.permissions, ['storage', 'alarms']);
    assert.equal('options_ui' in collectorManifest, false);
    assert.equal('optional_host_permissions' in collectorManifest, false);
    assert.deepEqual(collectorManifest.permissions, ['storage']);
    assert.deepEqual(collectorManifest.background.scripts, ['browser-api.js', 'history.js', 'history-storage.js', 'collector-background.js']);
    for (const excluded of ['chat', 'background-chat.js', 'update-checker.js', 'update-worker.js', 'update.cmd', 'update.sh', 'pi-runtime.js', 'agent.js', 'analysis.js', 'model-config-store.js', 'model-analysis-worker.js', 'options.html', 'apps/agent-app.js']) {
      assert.equal(existsSync(join(collector, excluded)), false, 'firefox collector excludes ' + excluded);
    }
    for (const [dir, prefix] of [[agent, `${pkg.name}-firefox`], [chat, 'majsoul-agent-chat-firefox']]) {
      assert.ok(existsSync(join(dir, 'update.cmd')));
      assert.ok(existsSync(join(dir, 'update.sh')));
      assert.match(readFileSync(join(dir, 'update.cmd'), 'utf8'), new RegExp(`\\$AssetPrefix = '${prefix}'`));
      assert.match(readFileSync(join(dir, 'update.cmd'), 'utf8'), /\$ExpectedTarget = 'firefox'/);
      assert.match(readFileSync(join(dir, 'update.sh'), 'utf8'), new RegExp(`ASSET_PREFIX='${prefix}'`));
      assert.match(readFileSync(join(dir, 'update.sh'), 'utf8'), /EXPECTED_TARGET='firefox'/);
    }
    // Simulate a Firefox Event Page: no importScripts, no chrome global, no storage.local.setAccessLevel.
    const listeners = [];
    const sandbox = vm.createContext({
      URL,
      browser: {
        runtime: {
          id: 'majsoul-collector@oreki-l.github.io',
          getURL: path => 'moz-extension://collector-test/' + path,
          onMessage: { addListener: fn => listeners.push(fn) },
        },
        storage: { local: { get: async () => ({}), set: async () => {} } },
      },
    });
    for (const script of collectorManifest.background.scripts) {
      vm.runInContext(readFileSync(join(collector, script), 'utf8'), sandbox, { filename: script });
    }
    assert.equal(listeners.length, 1);
    assert.equal(
      listeners[0]({ type: 'model:analyze' }, { id: 'majsoul-collector@oreki-l.github.io' }, () => { throw new Error('Unexpected model response'); }),
      undefined
    );
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});

test('all target builds all 6 Chromium and Firefox directories and CLI defaults to all', async () => {
  const { buildExtensions, parseBuildArgs } = await import('../scripts/build-extensions.mjs');
  const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
  assert.deepEqual(parseBuildArgs([]), { destination: undefined, target: 'all' });
  assert.deepEqual(parseBuildArgs(['out', '--target', 'firefox']), { destination: 'out', target: 'firefox' });
  assert.deepEqual(parseBuildArgs(['--target=chromium', 'out']), { destination: 'out', target: 'chromium' });
  assert.deepEqual(parseBuildArgs(['out', '--runtime-release-version', pkg.version]), { destination: 'out', target: 'all', runtimeReleaseVersion: pkg.version });
  assert.deepEqual(parseBuildArgs(['out', '--runtime-release-version=0.16.10']), { destination: 'out', target: 'all', runtimeReleaseVersion: '0.16.10' });
  assert.throws(() => parseBuildArgs(['--target', 'safari']), /Unsupported build target/);
  assert.throws(() => parseBuildArgs(['--unknown']), /Unknown option/);
  const temporary = mkdtempSync(join(tmpdir(), 'majsoul-all-profiles-'));
  try {
    const outputs = buildExtensions(temporary, { target: 'all' });
    assert.equal(outputs.length, 6);
    assert.deepEqual(outputs.map(dir => basename(dir)), [
      `${pkg.name}-${pkg.version}`,
      `majsoul-collector-${pkg.version}`,
      `majsoul-agent-chat-${pkg.version}`,
      `${pkg.name}-firefox-${pkg.version}`,
      `majsoul-collector-firefox-${pkg.version}`,
      `majsoul-agent-chat-firefox-${pkg.version}`,
    ]);
    for (const directory of outputs.slice(0, 3)) {
      const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
      assert.equal(typeof manifest.background.service_worker, 'string');
      assert.equal('scripts' in manifest.background, false);
      assert.equal('browser_specific_settings' in manifest, false);
    }
    for (const directory of outputs.slice(3)) {
      const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
      assert.ok(Array.isArray(manifest.background.scripts));
      assert.equal('service_worker' in manifest.background, false);
      assert.equal(manifest.browser_specific_settings?.gecko?.strict_min_version, '128.0');
    }
    const expectedDefaultRuntime = typeof pkg.modelManagerRelease === 'string' ? pkg.modelManagerRelease : '';
    for (const index of [0, 2, 3, 5]) {
      assert.ok(readFileSync(join(outputs[index], 'options.html'), 'utf8').includes(`data-model-manager-release="${expectedDefaultRuntime}"`));
    }
    const noRuntime = buildExtensions(join(temporary, 'no-runtime'), { target: 'chromium', runtimeReleaseVersion: '' });
    assert.ok(readFileSync(join(noRuntime[0], 'options.html'), 'utf8').includes('data-model-manager-release=""'));
    assert.throws(() => buildExtensions(temporary, { runtimeReleaseVersion: '9.9.9' }), /not newer than the extension version/);
    assert.throws(() => buildExtensions(temporary, { runtimeReleaseVersion: 'bad' }), /valid semver/);
    const earlier = buildExtensions(join(temporary, 'earlier'), { target: 'chromium', runtimeReleaseVersion: '0.16.10' });
    assert.ok(readFileSync(join(earlier[0], 'options.html'), 'utf8').includes('data-model-manager-release="0.16.10"'));
    const release = buildExtensions(join(temporary, 'release'), { target: 'all', runtimeReleaseVersion: pkg.version });
    for (const index of [0, 2, 3, 5]) {
      assert.ok(readFileSync(join(release[index], 'options.html'), 'utf8').includes(`data-model-manager-release="${pkg.version}"`));
    }
    for (const index of [1, 4]) {
      assert.equal(existsSync(join(release[index], 'options.html')), false);
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});
