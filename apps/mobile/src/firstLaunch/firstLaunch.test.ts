import { describe, expect, it } from 'vitest';

import { translate } from '../i18n/core';
import { en } from '../i18n/en';
import { fr } from '../i18n/fr';
import type { TestReport } from '../storage/connectionTest';
import { NextcloudError, type PublicShare } from '../storage/nextcloud';
import { linkTestAndUse, nextcloudDraft, type AutoDeps } from '../storage/nextcloudAuto';
import { firstName, webDeviceName } from './names';
import { FLOW_STEPS, onboardingFromSetting, stepOf } from './steps';

const tEn = (k: string, p?: Record<string, string | number>) => translate('en', en, en, k, p);
const tFr = (k: string, p?: Record<string, string | number>) => translate('fr', fr, en, k, p);

describe('first launch steps (UX audit, journey A)', () => {
  it('is the first name, then where to keep the places: no lock, location or import step', () => {
    expect(FLOW_STEPS).toEqual(['profile', 'storage']);
    expect(stepOf('profile')).toEqual([1, 2]);
    expect(stepOf('storage')).toEqual([2, 2]);
  });

  it('finishes a first launch left on a removed step; keeps the storage step', () => {
    expect(onboardingFromSetting('storage')).toBe('storage');
    for (const old of ['lock', 'location', 'import', 'done', null, '']) expect(onboardingFromSetting(old)).toBe('done');
  });
});

describe('guessed names', () => {
  it('takes the first name from a Nextcloud display name', () => {
    expect(firstName('Camille Martin')).toBe('Camille');
    expect(firstName('  alice ')).toBe('alice');
    expect(firstName('camille@example.org')).toBe('');
    expect(firstName('')).toBe('');
  });

  it('names a browser in the app’s language', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
    const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Edg/126.0';
    const ff = 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0';
    expect(webDeviceName(mac, tFr)).toBe('Safari sur Mac');
    expect(webDeviceName(mac, tEn)).toBe('Safari on Mac');
    expect(webDeviceName(iphone, tFr)).toBe('Safari sur iPhone');
    expect(webDeviceName(android, tEn)).toBe('Chrome on Android');
    expect(webDeviceName(win, tEn)).toBe('Edge on Windows');
    expect(webDeviceName(ff, tFr)).toBe('Firefox sur Linux');
    expect(webDeviceName('', tFr)).toBe('Navigateur web');
    expect(webDeviceName('Something Mobi', tFr)).toBe('Téléphone (web)');
    expect(webDeviceName('', tEn)).toBe('Web browser');
  });
});

describe('Nextcloud connected in one go (link, test, certificate)', () => {
  const NC = 'https://cloud.example.org';
  const login = { server: NC, loginName: 'alice@example.org', appPassword: 'App-Password-1' };
  const share: PublicShare = { url: `${NC}/s/Tok123`, token: 'Tok123', created: true, expiration: null };
  const report = (ok: boolean, hasIndex = false): TestReport => ({ steps: [], ok, conditionalWrites: true, hasIndex, at: 1 });

  function deps(over: Partial<AutoDeps> = {}) {
    const calls: string[] = [];
    const d: AutoDeps = {
      userId: async () => (calls.push('userId'), 'alice'),
      ensureShare: async (_s, id) => (calls.push(`share:${id}`), share),
      test: async (c) => (calls.push(`test:${c.readUrl}`), report(true)),
      certify: async (c) => void calls.push(`certify:${c.kind}`),
      onStep: (s) => calls.push(`step:${s}`),
      ...over,
    };
    return { d, calls };
  }

  it('chains the account id, the public link, the test and the certificate', async () => {
    const { d, calls } = deps();
    const r = await linkTestAndUse(login, d);
    expect(r.ok && r.certified).toBe(true);
    expect(calls).toEqual(['step:link', 'userId', 'share:alice', 'step:test', `test:${NC}/public.php/dav/files/Tok123/`, 'step:certify', 'certify:webdav']);
    if (r.ok && r.config.kind === 'webdav') {
      expect(r.config.url).toBe(`${NC}/remote.php/dav/files/alice/TrianguLair/`);
      expect(r.config.username).toBe('alice@example.org');
    }
  });

  it('stops at the link when the administrator forbids public links', async () => {
    const { d, calls } = deps({ ensureShare: async () => Promise.reject(new NextcloudError('sharingDisabled', 'no links')) });
    expect(await linkTestAndUse(login, d)).toMatchObject({ ok: false, step: 'link', problem: 'sharingDisabled' });
    expect(calls.some((c) => c.startsWith('test') || c.startsWith('certify'))).toBe(false);
  });

  it('stops at a failed test, with its report (details shown only then)', async () => {
    const failed = report(false);
    const { d, calls } = deps({ test: async () => failed });
    expect(await linkTestAndUse(login, d)).toMatchObject({ ok: false, step: 'test', report: failed });
    expect(calls.some((c) => c.startsWith('certify'))).toBe(false);
  });

  it('asks before using a folder that already holds TrianguLair content, or without the master key', async () => {
    const existing = deps({ test: async () => report(true, true) });
    expect(await linkTestAndUse(login, existing.d)).toMatchObject({ ok: true, certified: false });
    expect(existing.calls.some((c) => c.startsWith('certify'))).toBe(false);
    const noMaster = deps({ certify: undefined });
    expect(await linkTestAndUse(login, noMaster.d)).toMatchObject({ ok: true, certified: false });
  });

  it('uses the login name when the account id cannot be read', async () => {
    const { d, calls } = deps({ userId: async () => Promise.reject(new Error('blocked')) });
    await linkTestAndUse(login, d);
    expect(calls).toContain('share:alice@example.org');
    expect(nextcloudDraft(login, 'alice@example.org', share.url).ncUserId).toBe('');
  });
});
