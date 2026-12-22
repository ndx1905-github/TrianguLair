/**
 * "Connect my Nextcloud" without the three buttons (UX audit, journey A): once Login Flow v2 has
 * given the account and its app password, the app has all it needs, so it chains by itself
 *
 *   1. the account id (the WebDAV path; the login name may be an email),
 *   2. the TrianguLair folder and its read-only public link (what friends read),
 *   3. the full connection test,
 *   4. the certificate of the read address (master key) and the switch to this storage,
 *
 * and stops at the first problem, saying which step failed (the screens show the details only
 * then). Pure: every network or key operation is a dependency, so the order is unit-tested.
 */
import { EMPTY_DRAFT, buildConfig, nextcloudBase, type StorageConfig, type StorageDraft } from './config';
import type { TestReport } from './connectionTest';
import { NextcloudError, type Creds, type NextcloudLogin, type NextcloudProblem, type PublicShare } from './nextcloud';

export type AutoStep = 'link' | 'test' | 'certify';

export interface AutoDeps {
  userId(server: string, creds: Creds): Promise<string>;
  ensureShare(server: string, userId: string, creds: Creds): Promise<PublicShare>;
  test(config: StorageConfig): Promise<TestReport>;
  /** Certifies and switches to the tested storage; absent when this device must ask for the 12 words first. */
  certify?: (config: StorageConfig) => Promise<void>;
  onStep?: (step: AutoStep) => void;
}

export type AutoResult =
  /**
   * `certified`: false when `certify` was not given (the caller asks for the master key), or when
   * the folder already holds TrianguLair content (`report.hasIndex`): never used without asking.
   */
  | { ok: true; config: StorageConfig; report: TestReport; share: PublicShare; certified: boolean }
  | { ok: false; step: AutoStep; problem: NextcloudProblem | 'test' | 'certify' | 'config'; report?: TestReport; error?: unknown };

/** The wizard's draft for a Nextcloud account and its public link (the same fields as the manual form). */
export function nextcloudDraft(login: NextcloudLogin, userId: string, shareUrl: string): StorageDraft {
  return {
    ...EMPTY_DRAFT,
    choice: 'nextcloud',
    ncServer: login.server,
    ncUser: login.loginName,
    ncPassword: login.appPassword,
    ncUserId: userId === login.loginName ? '' : userId,
    ncShareLink: shareUrl,
  };
}

/** A tested config keeps what the test learned about conditional writes (as the wizard does). */
export function withProbe(config: StorageConfig, report: TestReport): StorageConfig {
  return config.kind !== 'https' && config.kind !== 'hosted' && report.conditionalWrites !== null ? { ...config, conditionalWrites: report.conditionalWrites } : config;
}

export async function linkTestAndUse(login: NextcloudLogin, deps: AutoDeps): Promise<AutoResult> {
  const creds: Creds = { loginName: login.loginName, appPassword: login.appPassword };
  const server = nextcloudBase(login.server) ?? login.server;
  deps.onStep?.('link');
  let userId = login.loginName;
  try {
    userId = await deps.userId(server, creds);
  } catch {
    // Older servers or a blocked OCS endpoint: the login name is the id in most setups.
  }
  let share: PublicShare;
  try {
    share = await deps.ensureShare(server, userId, creds);
  } catch (e) {
    return { ok: false, step: 'link', problem: e instanceof NextcloudError ? e.problem : 'failed', error: e };
  }
  const built = buildConfig(nextcloudDraft({ ...login, server }, userId, share.url));
  if (!built.config) return { ok: false, step: 'link', problem: 'config' };
  deps.onStep?.('test');
  const report = await deps.test(built.config);
  if (!report.ok) return { ok: false, step: 'test', problem: 'test', report };
  const config = withProbe(built.config, report);
  if (!deps.certify || report.hasIndex) return { ok: true, config, report, share, certified: false };
  deps.onStep?.('certify');
  try {
    await deps.certify(config);
  } catch (e) {
    return { ok: false, step: 'certify', problem: 'certify', report, error: e };
  }
  return { ok: true, config, report, share, certified: true };
}
