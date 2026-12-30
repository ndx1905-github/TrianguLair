/**
 * What the contacts screens keep on this device only:
 *
 * - names I gave people (the formats carry no name: an invitation link holds a key, an address
 *   and a secret, a return link a key and certificates), and the name I gave each invitation;
 * - "I compared the safety code" marks: a personal declaration, never sent to anyone (spec
 *   "Optional verification"). Removed when the person's identity moves;
 * - which invitation was made face to face (its answer is then verified automatically);
 * - the last sharing-key rotation seen per contact and the key-change notices not dismissed yet.
 *
 * Plain device settings (`LocalKV`), one versioned JSON value parsed defensively. The invitations
 * I received hold a secret (the invitation key that reads the inviter's places until my answer is
 * accepted): they go to the secret store instead (`SecretKV`, entry `invitations-received`).
 */
import { parseInvitationLink, type KeyPair } from '@triangulair/crypto';

import type { KeyNotice, KeySnapshot } from './model';

export interface LocalKV {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface SecretKV {
  get(key: 'invitations-received'): Promise<string | null>;
  set(key: 'invitations-received', value: string): Promise<void>;
}

export interface InvitationLabel {
  name: string;
  faceToFace?: boolean;
  /** Owner of the answer received face to face (verified automatically on acceptance). */
  faceToFaceOwner?: string;
  /** Made by "Add a friend" when the screen opened (reused until it is sent or answered). */
  auto?: boolean;
  /** Its link was shared or copied ("Invitation sent — waiting"). */
  sent?: boolean;
  /** The space it carries on my server (hosted/friendHost.ts): kept to give it back if I cancel. */
  host?: { server: string; token: string };
  /** The guest's first name I typed for a pre-accepted link (prefilled on their first screen). */
  guest?: string;
}

export interface LocalState {
  v: 1;
  names: Record<string, string>;
  verified: Record<string, true>;
  labels: Record<string, InvitationLabel>;
  keys: KeySnapshot;
  notices: KeyNotice[];
  /** My answers to pre-accepted links, in my storage (`answers/<id>.bin`): removed once no longer read (`until`, ms). */
  preAnswers?: { id: string; until: number }[];
}

export interface ReceivedInvitation {
  /** The invitation link (holds the secret). */
  link: string;
  owner: string;
  expires: number;
}

const KEY = 'contacts-local';
const EMPTY: LocalState = { v: 1, names: {}, verified: {}, labels: {}, keys: { rotations: {} }, notices: [] };
const MAX_NAME = 80;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function strings(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (isObj(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'string') out[k] = v.slice(0, MAX_NAME);
  return out;
}

export function parseLocal(s: string | null): LocalState {
  if (!s) return structuredCloneish(EMPTY);
  try {
    const o = JSON.parse(s) as unknown;
    if (!isObj(o) || o['v'] !== 1) return structuredCloneish(EMPTY);
    const verified: Record<string, true> = {};
    if (isObj(o['verified'])) for (const [k, v] of Object.entries(o['verified'])) if (v === true) verified[k] = true;
    const labels: Record<string, InvitationLabel> = {};
    if (isObj(o['labels'])) {
      for (const [k, v] of Object.entries(o['labels'])) {
        if (!isObj(v) || typeof v['name'] !== 'string') continue;
        labels[k] = { name: v['name'].slice(0, MAX_NAME), ...(v['faceToFace'] === true && { faceToFace: true }), ...(typeof v['faceToFaceOwner'] === 'string' && { faceToFaceOwner: v['faceToFaceOwner'] }), ...(v['auto'] === true && { auto: true }), ...(v['sent'] === true && { sent: true }), ...(isObj(v['host']) && typeof v['host']['server'] === 'string' && typeof v['host']['token'] === 'string' && { host: { server: v['host']['server'], token: v['host']['token'] } }), ...(typeof v['guest'] === 'string' && v['guest'] && { guest: v['guest'].slice(0, MAX_NAME) }) };
      }
    }
    const rotations: Record<string, number> = {};
    const keys = o['keys'];
    if (isObj(keys) && isObj(keys['rotations'])) for (const [k, v] of Object.entries(keys['rotations'])) if (Number.isSafeInteger(v) && (v as number) >= 0) rotations[k] = v as number;
    const notices: KeyNotice[] = Array.isArray(o['notices'])
      ? (o['notices'] as unknown[]).filter((n): n is KeyNotice => isObj(n) && typeof n['owner'] === 'string' && (n['kind'] === 'key-changed' || n['kind'] === 'identity-moved' || n['kind'] === 'accepted' || n['kind'] === 'joined') && typeof n['at'] === 'number').slice(-50)
      : [];
    const unlocated: Record<string, true> = {};
    if (isObj(keys) && isObj(keys['unlocated'])) for (const [k, v] of Object.entries(keys['unlocated'])) if (v === true) unlocated[k] = true;
    const preAnswers = Array.isArray(o['preAnswers'])
      ? (o['preAnswers'] as unknown[]).filter((p): p is { id: string; until: number } => isObj(p) && typeof p['id'] === 'string' && /^[A-Za-z0-9_-]{8,32}$/.test(p['id']) && Number.isSafeInteger(p['until'])).slice(-50)
      : [];
    return { v: 1, names: strings(o['names']), verified, labels, keys: { rotations, ...(Object.keys(unlocated).length && { unlocated }) }, notices, ...(preAnswers.length && { preAnswers }) };
  } catch {
    return structuredCloneish(EMPTY);
  }
}

function structuredCloneish(s: LocalState): LocalState {
  return JSON.parse(JSON.stringify(s)) as LocalState;
}

export class LocalContacts {
  private s: LocalState;
  constructor(private readonly kv: LocalKV) {
    this.s = parseLocal(kv.get(KEY));
  }
  get state(): Readonly<LocalState> {
    return this.s;
  }
  update(fn: (s: LocalState) => void): void {
    const next = structuredCloneish(this.s);
    fn(next);
    this.s = next;
    this.kv.set(KEY, JSON.stringify(next));
  }
}

export function parseReceived(s: string | null, now: number): ReceivedInvitation[] {
  if (!s) return [];
  try {
    const a = JSON.parse(s) as unknown;
    if (!Array.isArray(a)) return [];
    return a.filter((r): r is ReceivedInvitation => isObj(r) && typeof r['link'] === 'string' && typeof r['owner'] === 'string' && typeof r['expires'] === 'number' && (r['expires'] as number) > now);
  } catch {
    return [];
  }
}

/** A name typed by the user: trimmed, single line, bounded. */
export function cleanName(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

/** Memory-only settings (tests). */
export function memoryKV(): LocalKV {
  const m = new Map<string, string>();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) };
}

/** Memory-only secrets (tests). */
export function memorySecrets(): SecretKV {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
}

/**
 * The invitation keys of links I answered that still read `owner`'s places (not expired). Also used
 * by the SyncProvider straight from the secret store (`invitations-received`), so that every pass
 * reads with them, even before this service exists.
 */
export function receivedKeysFor(received: readonly ReceivedInvitation[], owner: string, now: number): KeyPair[] {
  const out: KeyPair[] = [];
  for (const r of received) {
    if (r.owner !== owner || r.expires <= now) continue;
    try {
      out.push(parseInvitationLink(r.link, { now: new Date(now) }).keyPair);
    } catch {
      // Expired or damaged: dropped at the next save.
    }
  }
  return out;
}
