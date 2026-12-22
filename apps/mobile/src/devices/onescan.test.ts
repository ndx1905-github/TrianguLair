/**
 * Adding a device with one scan (channel.ts "One scan", sessions.ts `DropSender`, `DropReceiver`,
 * `TLDA2:` offers): the state machines on both devices against an in-memory storage, the digits
 * the approver confirms with Yes or No, a second request stopping the transfer, the drop removed.
 */
import { describe, expect, it } from 'vitest';
import { issueDeviceCert, ready, sealVault } from '@triangulair/crypto';
import { MemoryAdapter, ReadOnly, type StorageAdapter } from '@triangulair/storage';
import { ContactBook, VAULT_PATH, inboxPrefix, listsReady, newInboxFile, type DropTarget } from '@triangulair/sync';

import { createIdentity, type CreatedIdentity } from '../identity/create';
import { masterIdentity, rotateStoredSharingKey } from '../storage/certify';
import type { StorageConfig } from '../storage/config';
import type { SharingKey } from '@triangulair/crypto';
import { confirmDigits, deviceFingerprint, encodeDropOffer, newChannelKey, newSlot, parseDropOffer, parseOffer, sealRequest, slotFiles, TRANSFER_WINDOW_MS } from './channel';
import { DropReceiver, DropSender, QrReceiver, QrSender, VALUE_PROFILE, VALUE_STORAGE, type DropUpload, type OldDeviceDeps } from './sessions';

await ready();
await listsReady();

const LOCATION = 'https://anna.example/tl/';

function readOnly(a: StorageAdapter): StorageAdapter {
  return {
    capabilities: { ...a.capabilities, readOnly: true },
    get: (p, o) => a.get(p, o),
    head: (p) => a.head(p),
    put: async (p) => {
      throw new ReadOnly(p);
    },
    delete: async (p) => {
      throw new ReadOnly(p);
    },
    list: (p) => a.list(p),
  };
}

const config: StorageConfig = { kind: 'webdav', flavor: 'generic', url: 'https://dav.example/anna/', username: 'anna', password: 'pw', readUrl: LOCATION, conditionalWrites: true };

interface Anna {
  created: CreatedIdentity;
  sharing: SharingKey;
  storage: MemoryAdapter;
  registered: { device: string; name: string }[];
  deps(extra?: Partial<OldDeviceDeps>): OldDeviceDeps;
}

async function anna(opts: { vault?: boolean } = {}): Promise<Anna> {
  const created = createIdentity({ primary: true });
  const rot = rotateStoredSharingKey(created.record, created.secrets, { location: LOCATION }, { kind: 'primary' });
  const secrets = { ...created.secrets, sharingKey: rot.sealedForThisDevice };
  const storage = new MemoryAdapter();
  if (opts.vault !== false) {
    const book = ContactBook.empty(created.record.owner);
    // Values in the vault are signed (devices review F-01): here by my master key.
    const master = masterIdentity(created.record, secrets, { kind: 'primary' });
    const signer = { id: created.record.owner, secretKey: master.master.secretKey };
    book.setValue(VALUE_STORAGE, config, signer);
    book.setValue(VALUE_PROFILE, { name: 'Anna' }, signer);
    await storage.put(VAULT_PATH, sealVault(book.records, rot.sharing.vaultDataKey));
  }
  const registered: Anna['registered'] = [];
  const a: Anna = {
    created: { ...created, secrets },
    sharing: rot.sharing,
    storage,
    registered,
    deps: (extra = {}) => ({
      storage,
      location: LOCATION,
      sharing: async () => rot.sharing,
      certify: async (pub, master) => {
        const id = masterIdentity(created.record, secrets, master);
        return issueDeviceCert(id, pub);
      },
      register: async (cert, name) => void registered.push({ device: cert.device, name }),
      ...extra,
    }),
  };
  return a;
}

const newDeviceDeps = (a: Anna, now?: () => number) => ({
  readAdapter: (loc: string) => {
    if (loc !== LOCATION) throw new Error('no server');
    return readOnly(a.storage);
  },
  writeAdapter: () => a.storage,
  ...(now && { now }),
});

const files = async (a: Anna) => (await a.storage.list('transfer/')).map((e) => e.path);


const DROP: DropTarget = { kind: 'webdav', url: 'https://dav.example/public.php/dav/files/DropToken1/' };

/** The drop as the Nextcloud app serves it: an upload into `inbox/<slot>/` of my storage, size-capped. */
function dropInto(a: Anna, slot: () => string): DropUpload {
  return async (drop, file, bytes) => {
    if (drop.kind !== 'webdav' || drop.url !== DROP.url || bytes.length > 8192) return false;
    await a.storage.put(inboxPrefix(slot()) + file, bytes);
    return true;
  };
}

function withDrop(a: Anna, removed: string[] = []) {
  let slot = '';
  const deps = a.deps({
    makeDrop: async (s) => {
      slot = s;
      return { ...DROP, share: '7' };
    },
    removeDrop: async (d) => void removed.push(d.share ?? ''),
  });
  return { deps, slot: () => slot, removed };
}

describe('digits to confirm', () => {
  it('are the last 8 digits of the number, the same on both screens', () => {
    const fp = deviceFingerprint('ed25519:' + 'A'.repeat(43));
    expect(confirmDigits(fp)).toMatch(/^\d{4} \d{4}$/);
    expect(confirmDigits(fp)).toBe(fp.slice(5));
  });
});

describe('one scan: the old device shows its code (drop)', () => {
  it('the new device scans it and drops its request; Yes approves; keys only then; the drop goes', async () => {
    const a = await anna();
    const d = withDrop(a);
    const sender = new DropSender(d.deps);
    await sender.start();
    const shown = sender.state;
    if (shown.phase !== 'showing') throw new Error(shown.phase);
    const offer = parseDropOffer(shown.code);
    expect(offer.location).toBe(LOCATION);
    expect(offer.drop).toEqual(DROP); // the share id stays on my side
    expect(shown.code.length).toBeLessThan(400);
    const receiver = new DropReceiver({ ...newDeviceDeps(a), upload: dropInto(a, d.slot) }, 'Laptop');
    await receiver.scanned('nonsense');
    expect(receiver.state).toMatchObject({ phase: 'scan', error: 'bad-code' });
    await receiver.scanned(shown.code);
    const w = receiver.state;
    if (w.phase !== 'waiting') throw new Error(w.phase);
    // Nothing was given yet.
    await receiver.poll();
    expect(receiver.state.phase).toBe('waiting');
    await sender.poll();
    const c = sender.state;
    if (c.phase !== 'confirm') throw new Error(c.phase);
    expect(c.device.name).toBe('Laptop');
    expect(confirmDigits(c.device.fingerprint)).toBe(confirmDigits(w.fingerprint));
    expect(a.registered).toEqual([]);
    await sender.approve({ kind: 'primary' });
    expect(sender.state.phase).toBe('sent');
    expect(d.removed).toEqual(['7']);
    expect(await a.storage.list(inboxPrefix(d.slot()))).toEqual([]);
    await receiver.poll();
    const r = receiver.state;
    if (r.phase !== 'approved') throw new Error(r.phase);
    expect(r.joined.sharing.cert.key).toBe(a.sharing.cert.key);
    expect(r.joined.storage).toEqual(config);
    expect(r.joined.profileName).toBe('Anna');
    await sender.poll();
    expect(sender.state.phase).toBe('done');
    expect(a.registered.map((x) => x.name)).toEqual(['Laptop']);
    expect(await a.storage.head(slotFiles(d.slot()).approval)).toBeNull();
  });

  it('No: nothing certified, the drop goes; a second device answering the same code stops it', async () => {
    const a = await anna();
    const d = withDrop(a);
    const sender = new DropSender(d.deps);
    await sender.start();
    const s = sender.state;
    if (s.phase !== 'showing') throw new Error(s.phase);
    const mine = new DropReceiver({ ...newDeviceDeps(a), upload: dropInto(a, d.slot) }, 'Mine');
    await mine.scanned(s.code);
    await sender.poll();
    await sender.refuse();
    expect(sender.state.phase).toBe('refused');
    expect(d.removed).toEqual(['7']);
    expect(await a.storage.list(inboxPrefix(d.slot()))).toEqual([]);

    // Someone who saw the code drops a request too, before Yes: the transfer stops, nothing given.
    const d2 = withDrop(a);
    const sender2 = new DropSender(d2.deps);
    await sender2.start();
    const s2 = sender2.state;
    if (s2.phase !== 'showing') throw new Error(s2.phase);
    const real = new DropReceiver({ ...newDeviceDeps(a), upload: dropInto(a, d2.slot) }, 'Mine');
    await real.scanned(s2.code);
    await sender2.poll();
    expect(sender2.state.phase).toBe('confirm');
    const thief = new DropReceiver({ ...newDeviceDeps(a), upload: dropInto(a, d2.slot) }, 'Mine');
    await thief.scanned(s2.code);
    await sender2.approve({ kind: 'primary' });
    expect(sender2.state.phase).toBe('conflict');
    expect(a.registered).toEqual([]);
    expect(await a.storage.head(slotFiles(d2.slot()).approval)).toBeNull();
    // Junk in the drop is deleted and ignored.
    const d3 = withDrop(a);
    const sender3 = new DropSender(d3.deps);
    await sender3.start();
    await a.storage.put(inboxPrefix(d3.slot()) + newInboxFile(), new Uint8Array(200));
    await a.storage.put(inboxPrefix(d3.slot()) + newInboxFile(), sealRequest({ device: thief.deviceKeys.id, box: 'x25519:' + 'A'.repeat(43), name: 'x' }, newChannelKey(), d3.slot()));
    await sender3.poll();
    expect(sender3.state.phase).toBe('showing');
    expect(await a.storage.list(inboxPrefix(d3.slot()))).toEqual([]);
  });

  it('without a drop, the other way; expired: everything removed', async () => {
    const a = await anna();
    const none = new DropSender(a.deps({ makeDrop: async () => null }));
    await none.start();
    expect(none.state.phase).toBe('no-drop');
    let now = 1_000_000;
    const d = withDrop(a);
    const sender = new DropSender({ ...d.deps, now: () => now });
    await sender.start();
    const s = sender.state;
    if (s.phase !== 'showing') throw new Error(s.phase);
    now += TRANSFER_WINDOW_MS;
    await sender.poll();
    expect(sender.state.phase).toBe('expired');
    expect(d.removed).toEqual(['7']);
    // A code with a damaged drop is refused by the new device.
    expect(() => parseDropOffer(encodeDropOffer({ slot: newSlot(), key: newChannelKey(), location: LOCATION, drop: { kind: 'webdav', url: 'javascript:x' } as DropTarget }))).toThrow();
  });
});

describe('one scan: the new device shows its code (TLDA2)', () => {
  it('knowing my read address, it fetches its package itself after Yes: no answer code', async () => {
    const a = await anna();
    const receiver = new QrReceiver(newDeviceDeps(a), 'Mac', { location: LOCATION });
    const shown = receiver.state;
    if (shown.phase !== 'showing') throw new Error(shown.phase);
    expect(shown.offer.startsWith('TLDA2:')).toBe(true);
    expect(parseOffer(shown.offer)).toMatchObject({ finds: true, name: 'Mac' });
    const sender = new QrSender(a.deps());
    sender.scanned(shown.offer);
    await receiver.poll(); // nothing yet
    expect(receiver.state.phase).toBe('showing');
    await sender.approve({ kind: 'primary' }); // Yes
    const sh = sender.state;
    if (sh.phase !== 'showing') throw new Error(sh.phase);
    expect(sh.finds).toBe(true);
    await receiver.poll();
    const r = receiver.state;
    if (r.phase !== 'approved') throw new Error(JSON.stringify(r));
    expect(r.joined.storage).toEqual(config);
    await sender.poll();
    expect(sender.state.phase).toBe('done');
  });

  it('without my read address it stays the side-by-side code (TLDA1), answered by the old device', async () => {
    const a = await anna();
    const receiver = new QrReceiver(newDeviceDeps(a), 'Phone');
    const shown = receiver.state;
    if (shown.phase !== 'showing') throw new Error(shown.phase);
    expect(shown.offer.startsWith('TLDA1:')).toBe(true);
    const sender = new QrSender(a.deps());
    sender.scanned(shown.offer);
    await sender.approve({ kind: 'primary' });
    const sh = sender.state;
    if (sh.phase !== 'showing') throw new Error(sh.phase);
    expect(sh.finds).toBeUndefined();
    await receiver.scanned(sh.reply);
    expect(receiver.state.phase).toBe('approved');
  });
});
