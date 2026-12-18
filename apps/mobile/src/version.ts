/**
 * The full release version of this build (e.g. "0.9.0-beta.31"), shown at the bottom of Settings
 * and in sync error details: app.config.js puts it in `extra.releaseVersion`
 * (scripts/release-version.cjs: the release workflow's version, else CHANGELOG.md).
 */
import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as { releaseVersion?: unknown };

export const RELEASE_VERSION: string =
  typeof extra.releaseVersion === 'string' && extra.releaseVersion ? extra.releaseVersion : (Constants.expoConfig?.version ?? 'dev');
