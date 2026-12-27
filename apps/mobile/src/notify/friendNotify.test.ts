import { describe, expect, it } from 'vitest';
import { NOTIFY_DROPS_PREF, notifyBody, parseLists } from '@triangulair/sync';

import type { StorageConfig } from '../storage/config';
import { choicesJson, notifyBlock, parseChoices, planDrops, storageTakesPings, wanted } from './friendNotify';

const nc = { kind: 'webdav', flavor: 'nextcloud', url: 'https://cloud.example/remote.php/dav/files/me/TrianguLair/', username: 'me', password: 'x' } as unknown as StorageConfig;
const plainDav = { kind: 'webdav', url: 'https://dav.example/me/', username: 'me', password: 'x' } as unknown as StorageConfig;
const s3 = { kind: 's3', endpoint: 'https://s3.example', bucket: 'b', prefix: '', region: 'eu', accessKeyId: 'k', secretAccessKey: 's' } as unknown as StorageConfig;
const hosted = { kind: 'hosted', url: 'https://cloud.example/index.php/apps/triangulair/hosted/g/files/', token: 't' } as unknown as StorageConfig;
const DROP = { kind: 'webdav' as const, url: 'https://cloud.example/public.php/dav/files/AbCdEf0123456789/' };

describe('« Me prévenir de ses nouveautés »', () => {
  it('switch states: off by default, my choice per friend, else the default', () => {
    const none = parseChoices(null);
    expect(none).toEqual({ default: false, on: {} });
    expect(wanted(none, 'anna')).toBe(false);
    const c = parseChoices(choicesJson({ default: true, on: { bob: false, anna: true } }));
    expect([wanted(c, 'anna'), wanted(c, 'bob'), wanted(c, 'carol')]).toEqual([true, false, true]);
    expect(parseChoices('{"default":"yes","on":{"a":1,"b":true}}')).toEqual({ default: false, on: { b: true } });
    expect(parseChoices('nope')).toEqual({ default: false, on: {} });
  });

  it('offered only for a friend I share with, and with a Nextcloud storage', () => {
    expect(storageTakesPings(nc)).toBe(true);
    for (const c of [plainDav, s3, hosted, null]) expect(storageTakesPings(c)).toBe(false);
    expect(notifyBlock(nc, { share: true })).toBeNull();
    expect(notifyBlock(nc, { share: { lists: ['l1'] } })).toBeNull();
    expect(notifyBlock(nc, { share: false })).toBe('notShared');
    expect(notifyBlock(nc, { share: true, removed: true })).toBe('notShared');
    expect(notifyBlock(s3, { share: true })).toBe('needsNextcloud');
  });

  it('plans one drop per friend who wants one; the others go', () => {
    const contacts = [
      { owner: 'anna', share: true },
      { owner: 'bob', share: false },
      { owner: 'carol', share: true },
      { owner: 'dan', share: true, removed: true },
    ];
    const choices = { default: false, on: { anna: true, bob: true, carol: false, dan: true } };
    const drops = { carol: { id: 'abcdefgh0001', drop: DROP }, bob: { id: 'abcdefgh0002', drop: DROP } };
    expect(planDrops({ choices, contacts, drops, storageOk: true })).toEqual({ create: ['anna'], remove: ['bob', 'carol'] });
    // The default turns it on for whoever I did not choose for.
    expect(planDrops({ choices: { default: true, on: { carol: false } }, contacts, drops: {}, storageOk: true })).toEqual({ create: ['anna'], remove: [] });
    // A storage that cannot take pings: every drop goes, none is made.
    expect(planDrops({ choices, contacts, drops, storageOk: false })).toEqual({ create: [], remove: ['bob', 'carol'] });
  });

  it('what is published for the friend: the drop only, no name, no key, no share id', () => {
    const body = new TextDecoder().decode(notifyBody({ ...DROP, share: '42' } as never));
    expect(JSON.parse(body).triangulair.notify_drop).toEqual(DROP);
    expect(body).not.toMatch(/x25519|ed25519|anna|"share"/);
    expect(parseLists(new TextEncoder().encode(body)).notifyDrop).toEqual(DROP);
    expect(NOTIFY_DROPS_PREF).toBe('notify-friends.drops');
  });
});
