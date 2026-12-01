(function (root) {
  'use strict';

  const REPO = 'oreki-L/majsoul-ai-analysis-and-review-agent';
  const LATEST_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
  const LATEST_WEB_URL = `https://github.com/${REPO}/releases/latest`;
  const RELEASES_PAGE_URL = `https://github.com/${REPO}/releases`;
  const API_PERMISSION_ORIGIN = 'https://api.github.com/*';
  const WEB_PERMISSION_ORIGIN = 'https://github.com/*';
  const PERMISSION_ORIGINS = [API_PERMISSION_ORIGIN, WEB_PERMISSION_ORIGIN];
  const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const MANUAL_COOLDOWN_MS = 60 * 1000;
  const RATE_LIMIT_FALLBACK_MS = 15 * 60 * 1000;
  const REQUEST_TIMEOUT_MS = 10 * 1000;
  const MAX_RESPONSE_BYTES = 262144;
  const STORAGE_KEY = 'updateCheckStateV1';

  const REPO_PATH_PREFIX = `/${REPO}/`;
  const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
  const RUNTIME_ASSET_RE = /^majsoul-model-manager-windows-x64-(\d+\.\d+\.\d+)\.zip$/;
  const CRLF_RE = /\r\n?/g;
  const MULTI_BLANK_RE = /\n{3,}/g;

  function parseVersion(raw) {
    if (typeof raw !== 'string') return null;
    const match = VERSION_RE.exec(raw.trim());
    if (!match) return null;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    const patch = Number(match[3]);
    if (
      !Number.isSafeInteger(major) || major < 0 ||
      !Number.isSafeInteger(minor) || minor < 0 ||
      !Number.isSafeInteger(patch) || patch < 0
    ) {
      return null;
    }
    return {
      raw,
      normalized: `${major}.${minor}.${patch}`,
      major,
      minor,
      patch
    };
  }

  function compareVersions(a, b) {
    const va = parseVersion(a);
    const vb = parseVersion(b);
    if (!va || !vb) throw new Error('无效版本号');
    if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
    if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
    if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
    return 0;
  }

  function isAllowedGithubUrl(raw) {
    if (typeof raw !== 'string' || !raw) return false;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return false;
    }
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      parsed.pathname.startsWith(REPO_PATH_PREFIX)
    );
  }

  function expectedAssetName({ version, profile = 'agent', target = 'chromium' } = {}) {
    const parsed = parseVersion(version);
    if (!parsed) return null;
    if (target !== 'chromium' && target !== 'firefox') return null;
    const v = parsed.normalized;
    if (profile === 'agent') {
      return target === 'firefox'
        ? `majsoul-ai-analysis-and-review-agent-firefox-${v}.zip`
        : `majsoul-ai-analysis-and-review-agent-${v}.zip`;
    }
    if (profile === 'chat') {
      return target === 'firefox'
        ? `majsoul-agent-chat-firefox-${v}.zip`
        : `majsoul-agent-chat-${v}.zip`;
    }
    return null;
  }

  function summarizeNotes(body, maxLength = 1200) {
    if (typeof body !== 'string') return '';
    const limit = Number.isSafeInteger(maxLength) && maxLength >= 0 ? maxLength : 1200;
    const cleaned = body.replace(CRLF_RE, '\n').replace(MULTI_BLANK_RE, '\n\n').trim();
    if (cleaned.length <= limit) return cleaned;
    if (limit === 0) return '';
    return cleaned.slice(0, limit - 1) + '…';
  }

  function parseGithubRelease(payload, { currentVersion, profile = 'agent', target = 'chromium' } = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('无效的发布数据');
    }
    if (payload.draft === true || payload.prerelease === true) {
      throw new Error('不支持草稿或预发布版本');
    }
    const parsedCurrent = parseVersion(currentVersion);
    if (!parsedCurrent) throw new Error('无效的当前版本号');
    const parsedLatest = parseVersion(payload.tag_name);
    if (!parsedLatest) throw new Error('无效的发布版本号');

    const current = parsedCurrent.normalized;
    const latestVersion = parsedLatest.normalized;
    const tagName = 'v' + latestVersion;
    const releaseUrl = isAllowedGithubUrl(payload.html_url)
      ? payload.html_url
      : `https://github.com/${REPO}/releases/tag/${tagName}`;

    const wantedAssetName = expectedAssetName({ version: latestVersion, profile, target });
    const wantedChecksumName = `SHA256SUMS-${latestVersion}.txt`;

    let asset = null;
    let checksumAsset = null;
    let runtimeAsset = null;

    if (Array.isArray(payload.assets)) {
      for (const item of payload.assets) {
        if (!item || typeof item !== 'object') continue;
        if (typeof item.name !== 'string') continue;
        if (!isAllowedGithubUrl(item.browser_download_url)) continue;
        const size = Number.isSafeInteger(item.size) && item.size >= 0 ? item.size : null;

        if (!asset && wantedAssetName && item.name === wantedAssetName) {
          asset = { name: item.name, url: item.browser_download_url, size };
        }
        if (!checksumAsset && item.name === wantedChecksumName) {
          checksumAsset = { name: item.name, url: item.browser_download_url };
        }
        if (!runtimeAsset) {
          const rtMatch = RUNTIME_ASSET_RE.exec(item.name);
          if (rtMatch && parseVersion(rtMatch[1])) {
            runtimeAsset = {
              name: item.name,
              version: rtMatch[1],
              url: item.browser_download_url,
              size
            };
          }
        }
      }
    }

    return {
      hasUpdate: compareVersions(latestVersion, current) > 0,
      currentVersion: current,
      latestVersion,
      tagName,
      title: typeof payload.name === 'string' ? payload.name.trim().slice(0, 160) : tagName,
      publishedAt: typeof payload.published_at === 'string' ? payload.published_at : null,
      releaseUrl,
      notes: summarizeNotes(payload.body),
      asset,
      checksumAsset,
      runtimeAsset
    };
  }

  function parseLatestRedirectUrl(finalUrl, { currentVersion, profile = 'agent', target = 'chromium' } = {}) {
    if (!isAllowedGithubUrl(finalUrl)) throw new Error('无效的发布重定向地址');
    const parsedCurrent = parseVersion(currentVersion);
    if (!parsedCurrent) throw new Error('无效的当前版本号');
    const parsedUrl = new URL(finalUrl);
    const tagPrefix = `${REPO_PATH_PREFIX}releases/tag/`;
    if (!parsedUrl.pathname.startsWith(tagPrefix)) throw new Error('未命中版本标签地址');
    const rawTag = decodeURIComponent(parsedUrl.pathname.slice(tagPrefix.length).replace(/\/+$/, ''));
    const parsedLatest = parseVersion(rawTag);
    if (!parsedLatest) throw new Error('无效的发布版本号');

    const current = parsedCurrent.normalized;
    const latestVersion = parsedLatest.normalized;
    const tagName = 'v' + latestVersion;
    const releaseUrl = `https://github.com/${REPO}/releases/tag/${tagName}`;
    const downloadBase = `https://github.com/${REPO}/releases/download/${tagName}/`;
    const wantedAssetName = expectedAssetName({ version: latestVersion, profile, target });
    const wantedChecksumName = `SHA256SUMS-${latestVersion}.txt`;
    const assetUrl = wantedAssetName ? downloadBase + wantedAssetName : null;
    const checksumUrl = downloadBase + wantedChecksumName;

    return {
      hasUpdate: compareVersions(latestVersion, current) > 0,
      currentVersion: current,
      latestVersion,
      tagName,
      title: tagName,
      publishedAt: null,
      releaseUrl,
      notes: '',
      asset: assetUrl && isAllowedGithubUrl(assetUrl) ? { name: wantedAssetName, url: assetUrl, size: null } : null,
      checksumAsset: isAllowedGithubUrl(checksumUrl) ? { name: wantedChecksumName, url: checksumUrl } : null,
      runtimeAsset: null
    };
  }

  const api = {
    REPO,
    LATEST_API_URL,
    LATEST_WEB_URL,
    RELEASES_PAGE_URL,
    API_PERMISSION_ORIGIN,
    WEB_PERMISSION_ORIGIN,
    PERMISSION_ORIGINS,
    AUTO_CHECK_INTERVAL_MS,
    MANUAL_COOLDOWN_MS,
    RATE_LIMIT_FALLBACK_MS,
    REQUEST_TIMEOUT_MS,
    MAX_RESPONSE_BYTES,
    STORAGE_KEY,
    parseVersion,
    compareVersions,
    isAllowedGithubUrl,
    expectedAssetName,
    summarizeNotes,
    parseGithubRelease,
    parseLatestRedirectUrl
  };

  if (root) root.MJUpdateChecker = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
