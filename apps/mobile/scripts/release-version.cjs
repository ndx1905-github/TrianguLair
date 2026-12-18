/**
 * The full release version shown in the app (Settings, sync error details), e.g. "0.9.0-beta.31":
 * TL_RELEASE_VERSION when the build sets it (the release workflow passes its version input), else
 * the newest released section of CHANGELOG.md, else app.json's version. app.config.js puts it in
 * `extra.releaseVersion` (src/version.ts reads it).
 */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

function releaseVersion(fallback) {
  const env = (process.env.TL_RELEASE_VERSION || '').trim();
  if (SEMVER.test(env)) return env;
  try {
    const log = readFileSync(join(__dirname, '..', '..', '..', 'CHANGELOG.md'), 'utf8');
    for (const m of log.matchAll(/^## \[([^\]]+)\]/gm)) if (SEMVER.test(m[1])) return m[1];
  } catch {
    // No CHANGELOG (an app folder copied alone): app.json's version.
  }
  return fallback;
}

module.exports = { releaseVersion };
