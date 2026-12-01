const { test } = require('node:test');
const assert = require('node:assert/strict');
const U = require('../extension/update-checker.js');

const BASE_REPO_URL = `https://github.com/${U.REPO}`;

test('exports constants and mounts MJUpdateChecker on globalThis', () => {
  assert.equal(globalThis.MJUpdateChecker, U);
  assert.equal(U.REPO, 'oreki-L/majsoul-ai-analysis-and-review-agent');
  assert.equal(U.LATEST_API_URL, `https://api.github.com/repos/${U.REPO}/releases/latest`);
  assert.equal(U.RELEASES_PAGE_URL, `${BASE_REPO_URL}/releases`);
  assert.equal(U.API_PERMISSION_ORIGIN, 'https://api.github.com/*');
  assert.equal(U.AUTO_CHECK_INTERVAL_MS, 24 * 60 * 60 * 1000);
  assert.equal(U.MANUAL_COOLDOWN_MS, 60 * 1000);
  assert.equal(U.RATE_LIMIT_FALLBACK_MS, 15 * 60 * 1000);
  assert.equal(U.REQUEST_TIMEOUT_MS, 10 * 1000);
  assert.equal(U.MAX_RESPONSE_BYTES, 262144);
  assert.equal(U.STORAGE_KEY, 'updateCheckStateV1');
});

test('parseVersion parses valid semver strings and rejects invalid inputs', () => {
  assert.deepEqual(U.parseVersion('1.2.3'), {
    raw: '1.2.3', normalized: '1.2.3', major: 1, minor: 2, patch: 3
  });
  assert.deepEqual(U.parseVersion('  v0.10.02  '), {
    raw: '  v0.10.02  ', normalized: '0.10.2', major: 0, minor: 10, patch: 2
  });
  for (const bad of [null, undefined, 123, '', '1.2', '1.2.3.4', 'v1.2.3-beta', 'V1.2.3', '-1.0.0', '99999999999999999999.0.0']) {
    assert.equal(U.parseVersion(bad), null);
  }
});

test('compareVersions compares versions and throws on invalid inputs', () => {
  assert.equal(U.compareVersions('v1.2.3', '1.2.3'), 0);
  assert.equal(U.compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(U.compareVersions('1.10.0', '1.2.9'), 1);
  assert.equal(U.compareVersions('1.2.4', '1.2.3'), 1);
  assert.equal(U.compareVersions('1.2.3', '1.2.4'), -1);
  assert.throws(() => U.compareVersions('bad', '1.0.0'), /无效版本号/);
  assert.throws(() => U.compareVersions('1.0.0', null), /无效版本号/);
});

test('isAllowedGithubUrl only allows https github.com URLs under this repo', () => {
  assert.equal(U.isAllowedGithubUrl(`${BASE_REPO_URL}/releases/tag/v1.0.0`), true);
  assert.equal(U.isAllowedGithubUrl(`${BASE_REPO_URL}/releases/download/v1.0.0/file.zip`), true);

  for (const bad of [
    null,
    '',
    'not-a-url',
    `http://github.com/${U.REPO}/releases/tag/v1.0.0`,
    `https://api.github.com/repos/${U.REPO}/releases/latest`,
    `https://evil.com/${U.REPO}/releases/tag/v1.0.0`,
    `https://github.com.evil.com/${U.REPO}/releases/tag/v1.0.0`,
    `https://user:pass@github.com/${U.REPO}/releases/tag/v1.0.0`,
    `https://user@github.com/${U.REPO}/releases/tag/v1.0.0`,
    `https://github.com:8443/${U.REPO}/releases/tag/v1.0.0`,
    `https://github.com/${U.REPO}-other/releases/tag/v1.0.0`,
    `https://github.com/${U.REPO}/../other/releases/tag/v1.0.0`,
    'https://github.com/other/repo/releases/tag/v1.0.0'
  ]) {
    assert.equal(U.isAllowedGithubUrl(bad), false, `expected false for ${String(bad)}`);
  }
});

test('expectedAssetName maps profile and target to expected zip filename', () => {
  assert.equal(
    U.expectedAssetName({ version: 'v1.2.3', profile: 'agent', target: 'chromium' }),
    'majsoul-ai-analysis-and-review-agent-1.2.3.zip'
  );
  assert.equal(
    U.expectedAssetName({ version: '1.2.3', profile: 'agent', target: 'firefox' }),
    'majsoul-ai-analysis-and-review-agent-firefox-1.2.3.zip'
  );
  assert.equal(
    U.expectedAssetName({ version: '1.2.3', profile: 'chat', target: 'chromium' }),
    'majsoul-agent-chat-1.2.3.zip'
  );
  assert.equal(
    U.expectedAssetName({ version: '1.2.3', profile: 'chat', target: 'firefox' }),
    'majsoul-agent-chat-firefox-1.2.3.zip'
  );
  assert.equal(U.expectedAssetName({ version: '1.2.3', profile: 'collector', target: 'chromium' }), null);
  assert.equal(U.expectedAssetName({ version: '1.2.3', profile: 'agent', target: 'safari' }), null);
  assert.equal(U.expectedAssetName({ version: 'bad', profile: 'agent', target: 'chromium' }), null);
  assert.equal(U.expectedAssetName(), null);
});

test('summarizeNotes normalizes newlines, collapses blank lines, trims and truncates', () => {
  assert.equal(U.summarizeNotes(null), '');
  assert.equal(U.summarizeNotes(123), '');
  assert.equal(U.summarizeNotes('  line1\r\n\r\n\r\n\r\nline2\r\n  '), 'line1\n\nline2');
  assert.equal(U.summarizeNotes('abcdef', 6), 'abcdef');
  assert.equal(U.summarizeNotes('abcdef', 5), 'abcd…');
  assert.equal(U.summarizeNotes('abcdef', 1), '…');
  assert.equal(U.summarizeNotes('abcdef', 0), '');
});

test('parseGithubRelease extracts release info, matches assets and ignores untrusted URLs', () => {
  const payload = {
    tag_name: 'v2.1.0',
    name: '  Release 2.1.0  ',
    published_at: '2026-11-28T10:00:00Z',
    html_url: `${BASE_REPO_URL}/releases/tag/v2.1.0`,
    body: 'First\r\n\r\n\r\nSecond',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'majsoul-ai-analysis-and-review-agent-2.1.0.zip',
        browser_download_url: 'https://evil.example/majsoul-ai-analysis-and-review-agent-2.1.0.zip',
        size: 100
      },
      {
        name: 'majsoul-ai-analysis-and-review-agent-2.1.0.zip',
        browser_download_url: `${BASE_REPO_URL}/releases/download/v2.1.0/majsoul-ai-analysis-and-review-agent-2.1.0.zip`,
        size: 123456
      },
      {
        name: 'SHA256SUMS-2.1.0.txt',
        browser_download_url: `${BASE_REPO_URL}/releases/download/v2.1.0/SHA256SUMS-2.1.0.txt`,
        size: 512
      },
      {
        name: 'majsoul-model-manager-windows-x64-0.4.2.zip',
        browser_download_url: `${BASE_REPO_URL}/releases/download/v2.1.0/majsoul-model-manager-windows-x64-0.4.2.zip`,
        size: -1
      }
    ]
  };

  const parsed = U.parseGithubRelease(payload, { currentVersion: '2.0.5', profile: 'agent', target: 'chromium' });
  assert.deepEqual(parsed, {
    hasUpdate: true,
    currentVersion: '2.0.5',
    latestVersion: '2.1.0',
    tagName: 'v2.1.0',
    title: 'Release 2.1.0',
    publishedAt: '2026-11-28T10:00:00Z',
    releaseUrl: `${BASE_REPO_URL}/releases/tag/v2.1.0`,
    notes: 'First\n\nSecond',
    asset: {
      name: 'majsoul-ai-analysis-and-review-agent-2.1.0.zip',
      url: `${BASE_REPO_URL}/releases/download/v2.1.0/majsoul-ai-analysis-and-review-agent-2.1.0.zip`,
      size: 123456
    },
    checksumAsset: {
      name: 'SHA256SUMS-2.1.0.txt',
      url: `${BASE_REPO_URL}/releases/download/v2.1.0/SHA256SUMS-2.1.0.txt`
    },
    runtimeAsset: {
      name: 'majsoul-model-manager-windows-x64-0.4.2.zip',
      version: '0.4.2',
      url: `${BASE_REPO_URL}/releases/download/v2.1.0/majsoul-model-manager-windows-x64-0.4.2.zip`,
      size: null
    }
  });
});

test('parseGithubRelease falls back on untrusted html_url, handles no update and title truncation', () => {
  const longTitle = 'A'.repeat(200);
  const parsed = U.parseGithubRelease({
    tag_name: '1.5.0',
    name: longTitle,
    html_url: 'https://evil.com/fake',
    assets: []
  }, { currentVersion: '1.5.0', profile: 'collector', target: 'chromium' });

  assert.equal(parsed.hasUpdate, false);
  assert.equal(parsed.tagName, 'v1.5.0');
  assert.equal(parsed.title, 'A'.repeat(160));
  assert.equal(parsed.publishedAt, null);
  assert.equal(parsed.releaseUrl, `${BASE_REPO_URL}/releases/tag/v1.5.0`);
  assert.equal(parsed.notes, '');
  assert.equal(parsed.asset, null);
  assert.equal(parsed.checksumAsset, null);
  assert.equal(parsed.runtimeAsset, null);

  const untitled = U.parseGithubRelease({ tag_name: 'v1.6.0' }, { currentVersion: '1.5.0' });
  assert.equal(untitled.title, 'v1.6.0');
});

test('parseGithubRelease rejects invalid payloads, drafts, prereleases and bad versions', () => {
  assert.throws(() => U.parseGithubRelease(null, { currentVersion: '1.0.0' }), /无效/);
  assert.throws(() => U.parseGithubRelease([], { currentVersion: '1.0.0' }), /无效/);
  assert.throws(() => U.parseGithubRelease({ tag_name: 'v1.1.0', draft: true }, { currentVersion: '1.0.0' }), /草稿|预发布/);
  assert.throws(() => U.parseGithubRelease({ tag_name: 'v1.1.0', prerelease: true }, { currentVersion: '1.0.0' }), /草稿|预发布/);
  assert.throws(() => U.parseGithubRelease({ tag_name: 'v1.1.0' }, { currentVersion: 'bad' }), /版本号/);
  assert.throws(() => U.parseGithubRelease({ tag_name: 'bad' }, { currentVersion: '1.0.0' }), /版本号/);
});

test('parseLatestRedirectUrl extracts version and verified download URLs and rejects untrusted URLs', () => {
  const parsed = U.parseLatestRedirectUrl(`${BASE_REPO_URL}/releases/tag/v0.18.3`, {
    currentVersion: '0.18.2',
    profile: 'agent',
    target: 'chromium'
  });
  assert.equal(parsed.hasUpdate, true);
  assert.equal(parsed.latestVersion, '0.18.3');
  assert.equal(parsed.tagName, 'v0.18.3');
  assert.equal(parsed.releaseUrl, `${BASE_REPO_URL}/releases/tag/v0.18.3`);
  assert.equal(parsed.asset.name, 'majsoul-ai-analysis-and-review-agent-0.18.3.zip');
  assert.equal(parsed.asset.url, `${BASE_REPO_URL}/releases/download/v0.18.3/majsoul-ai-analysis-and-review-agent-0.18.3.zip`);
  assert.equal(parsed.checksumAsset.name, 'SHA256SUMS-0.18.3.txt');
  assert.equal(parsed.checksumAsset.url, `${BASE_REPO_URL}/releases/download/v0.18.3/SHA256SUMS-0.18.3.txt`);

  const ffChat = U.parseLatestRedirectUrl(`${BASE_REPO_URL}/releases/tag/v0.18.3`, {
    currentVersion: '0.18.3',
    profile: 'chat',
    target: 'firefox'
  });
  assert.equal(ffChat.hasUpdate, false);
  assert.equal(ffChat.asset.name, 'majsoul-agent-chat-firefox-0.18.3.zip');

  assert.throws(() => U.parseLatestRedirectUrl('https://evil.example/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.18.3', { currentVersion: '0.18.2' }));
  assert.throws(() => U.parseLatestRedirectUrl(`${BASE_REPO_URL}/releases`, { currentVersion: '0.18.2' }));
  assert.throws(() => U.parseLatestRedirectUrl(`${BASE_REPO_URL}/releases/tag/not-semver`, { currentVersion: '0.18.2' }));
});
