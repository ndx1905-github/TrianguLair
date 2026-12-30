/**
 * ContactsService: the invitation and access flows of T-208 / T-209, over a `SyncPort` (the sync
 * engine) and a few device-local values (names, verified marks, see local.ts). The screens only
 * talk to this interface; the SyncProvider integration is `engineSyncPort` (port.ts).
 *
 * Inviter: addFriendInvitation / createInvitation (publishes the index that lists it BEFORE the
 * link is handed out) → receiveAnswer (a return link, any text holding one), which accepts it right
 * away when the rules allow (`autoAcceptDecision`: the only answer to a valid link, or scanned face
 * to face; everything shared with friends, both ways) → otherwise answers (warnings: several, late
 * after acceptance, opened after expiry, no address to check) → acceptAnswer (the invitation stops
 * being a recipient and the packs are re-sealed with new pack keys at the publication that follows).
 *
 * Invitee: openInvitation (reads the inviter's index only at the link's address, checks that it
 * lists the link: `checkInvitationIndex`) → answerInvitation (device-signed return link; the
 * inviter becomes a contact I follow, read with the invitation key until my answer is accepted).
 *
 * Contacts: the two switches ("I see their places", "they see my places" with all / some lists /
 * nothing), the safety code (12 × 5 digits or QR) with a local "I compared it" mark, removal
 * (wraps gone and pack keys renewed at the next publication), key-change notices.
 *
 * Pre-accepted links (spec "Pre-accepted links", one-step hosted invitations): an invitation that
 * carries a space on my server is pre-accepted by creating it (vault `ipre`, `invites/<id>.host.bin`
 * says `pre`). The redeemer's app takes the space, answers with my places shared back and publishes
 * its answer in its own new space (`answers/<id>.bin`) with a proof of the link secret. My app asks
 * my server who took the single-use token (`pollPreAccepted`): `redeemed`, with the space's read
 * address; reads the answer there and accepts it by itself when the proof verifies and the answer's
 * certified address is that space (`autoAcceptDecision` with `preAccepted`). No friend request: an
 * information « {name} joined with your link ». Both sides are marked "verified by the link".
 */
import {
  checkInvitationIndex,
  collectInvitationAnswers,
  createInvitation as cryptoCreateInvitation,
  createInvitationResponse,
  ExpiredError,
  indexAnchor,
  invitationFromRecord,
  invitationRecord,
  invitationStatus,
  matchSafetyQr,
  openInvitationResponse,
  parseInvitationLink,
  safetyCode,
  safetyQrPayload,
  type InvitationResponse,
  type KeyPair,
  type OwnerInvitation,
  type ReceivedInvitation as CryptoReceived,
  type SignedIndex,
  type VaultContact,
  type VaultRecords,
} from '@triangulair/crypto';

import {
  cancelledInvitationsOf,
  friendRequestKey,
  friendRequestsOf,
  inviteDropPath,
  inviteHostPath,
  listsReady,
  newInboxFile,
  openInviteDrop,
  sealInviteAnswer,
  sealInviteHost,
  withCancelledInvitation,
  withFriendRequest,
  checkPreAcceptProof,
  linkVerifiedOf,
  openInviteAnswer,
  openInviteHostFile,
  preAcceptProof,
  preAcceptedOf,
  preAnswerPath,
  withLinkVerified,
  withPreAccepted,
  type InviteHost,
  type InviteHostFile,
} from '@triangulair/sync';

import { uploadToDrop } from './dropUpload';
import { releaseHostedInvite, type OfferStatus } from '../hosted/friendHost';
import { buildInvitationLink, buildReturnLink, findLink, LinkKindError, returnLinkBytes, withName } from './links';
import { cleanName, LocalContacts, parseReceived, receivedKeysFor, type LocalKV, type ReceivedInvitation, type SecretKV } from './local';
import {
  answerSet,
  autoAcceptDecision,
  ANSWER_GRACE_MS,
  DAY_MS,
  DEFAULT_SCOPE,
  invitationPhase,
  keyNotices,
  policyOf,
  scopeOf,
  type AnswerSetView,
  type AutoAcceptDecision,
  type InvitationPhase,
  type KeyNotice,
  type OpenedSummary,
  type ShareScope,
} from './model';
import { LinkProblemError } from './problems';
import { isBlocked } from '../privacy/blocked';
import type { SyncPort } from './port';

const MAX_ANSWERS = 16;

export interface ContactView {
  owner: string;
  /** The name I gave them ('' if none yet). */
  name: string;
  /** "I compared the safety code" (this device only). */
  verified: boolean;
  /** Verified by a pre-accepted link (their key came with the link; the link secret proved who redeemed it). */
  viaLink: boolean;
  /** They publish (a certified read address): their index can be checked and their places read. */
  checkable: boolean;
  /** Their certified read address, when they have one. */
  location?: string;
  /** "I see their places". */
  follow: boolean;
  /** "They see my places". */
  share: ShareScope;
  rotation: number;
  lastSuccess: number | null;
}

export interface InvitationView {
  id: string;
  name: string;
  created: number;
  expires: number;
  phase: InvitationPhase;
  responders: number;
  accepted?: string;
  faceToFace: boolean;
  /** Made by "Add a friend" when it opened, and never shared: not shown as "sent". */
  unsent: boolean;
  /** It carries a space on my server for my friend (hosted/friendHost.ts). */
  hosted: boolean;
  /** Pre-accepted: whoever redeems that space becomes my friend without a friend request. */
  preAccepted: boolean;
  /** The guest's first name I typed (prefilled on their first screen). */
  guestName: string;
}

export interface ReceivedAnswer {
  invitationId: string;
  responder: string;
  /** What the rules said (`autoAcceptDecision`). */
  decision: AutoAcceptDecision;
  /** Accepted now (decision 'accept' and the acceptance went through). */
  accepted: boolean;
}

export interface AnswerDetail extends AnswerSetView {
  invitation: InvitationView;
  /** Per responder: safety code groups (to compare with them). */
  safety: Record<string, string[]>;
  /** Suggested names: the invitation's name, or the one already given to a known person. */
  names: Record<string, string>;
  /** Responders already in my contacts. */
  known: Record<string, boolean>;
}

export interface OpenedInvitation extends OpenedSummary {
  /** Handle for answerInvitation (the token of the link). */
  token: string;
  /** Safety code between us (12 × 5 digits). */
  safety: string[];
  /** Name I already gave them, if known. */
  name: string;
  faceToFace: boolean;
  /** A space on the inviter's server comes with it (hosted/friendHost.ts): redeemed or given back when answering. */
  hosted?: InviteHost;
  /** A pre-accepted link: taking that space makes us friends both ways, nothing to confirm on either side. */
  preAccepted?: boolean;
  /** My first name as the inviter typed it (prefill). */
  guestName?: string;
  /** Its space was already taken and the answer accepted: the link was used. */
  used?: boolean;
}

/** "Sam wants to be your friend": an answer from afar to one of my invitations, not accepted nor refused yet. */
export interface FriendRequest {
  invitationId: string;
  owner: string;
  /** Their name hint, the name I gave them, or my invitation's name ('' if none). */
  name: string;
  /** When they answered (ms). */
  at: number;
}

export interface AcceptChoice {
  name: string;
  share: ShareScope;
  follow: boolean;
  /** Face to face, or after comparing the safety code. */
  verified?: boolean;
}

export interface AnswerChoice {
  name: string;
  /** Let them see my places too (needs a storage). */
  shareBack: boolean;
  verified?: boolean;
  /** My first name, as a hint in the return link ("Sam accepted"). */
  from?: string;
  /**
   * Answer a pre-accepted link as such (my space on the inviter's server is connected): my answer
   * goes to that space with the proof of the link secret, and the inviter is "verified by the link".
   */
  preAccepted?: boolean;
}

export interface ContactsService {
  readonly owner: string;
  /** A storage is connected: inviting is possible. */
  canInvite(): boolean;
  subscribe(listener: () => void): () => void;
  /** Bumped after every change (for React memoization). */
  version(): number;

  // Inviter.
  createInvitation(opts?: { name?: string; faceToFace?: boolean; from?: string; auto?: boolean; host?: HostMint | null }): Promise<{ id: string; link: string; expires: number }>;
  /**
   * The invitation of "Add a friend": the one this screen made earlier in this session while it was
   * never shared nor answered and has more than a day left, else a new one (`from`: my name hint).
   */
  addFriendInvitation(from: string, host?: HostMint | null): Promise<{ id: string; link: string; expires: number }>;
  /** Adds (a mint) or takes back (null) the space an open invitation of mine carries; true when it carries one. */
  setInvitationHost(id: string, host: HostMint | null): Promise<boolean>;
  /** The first name of the guest of a pre-accepted invitation of mine (prefilled on their screen). */
  setGuestName(id: string, name: string): Promise<void>;
  /** Its link was shared or copied: the next "Add a friend" makes a new one. */
  markSent(id: string): void;
  invitations(): InvitationView[];
  cancelInvitation(id: string): Promise<void>;
  receiveAnswer(text: string, opts?: { faceToFace?: boolean }): Promise<ReceivedAnswer>;
  answers(invitationId: string): AnswerDetail | null;
  acceptAnswer(invitationId: string, responder: string, choice: AcceptChoice): Promise<void>;
  /** The responder whose answer was scanned face to face for this invitation (verified automatically). */
  faceToFaceOwner(invitationId: string): string | undefined;

  // Invitee.
  openInvitation(text: string, opts?: { faceToFace?: boolean }): Promise<OpenedInvitation>;
  /** `delivered`: the answer was dropped in their storage (no link to send back); `preAccepted`: answered as a pre-accepted link (nothing to wait for). */
  answerInvitation(token: string, choice: AnswerChoice): Promise<{ link: string; delivered: boolean; preAccepted: boolean }>;
  /** Invitation keys that still read `owner`'s places (until my answer is accepted or the link expires). */
  invitationKeysFor(owner: string): KeyPair[];
  /** The name I gave an invitation of mine (for the sync's "Your pending invitations were cancelled"). */
  invitationName(id: string): string | undefined;

  // Friend requests (answers from afar), the same on all my devices (vault).
  friendRequests(): FriendRequest[];
  acceptRequest(invitationId: string, owner: string): Promise<void>;
  refuseRequest(invitationId: string, owner: string): Promise<void>;
  /**
   * Reads the answers to my pre-accepted links (accepted by themselves), then the inboxes of my
   * invitations (answers dropped in my storage) into friend requests.
   */
  pollRequests(): Promise<number>;

  // Contacts.
  contacts(): ContactView[];
  contact(owner: string): ContactView | undefined;
  rename(owner: string, name: string): void;
  /** A name from my vault (given on another device, or before a restore): taken only when I gave none here. */
  adoptName(owner: string, name: string): void;
  setFollow(owner: string, on: boolean): Promise<void>;
  setShare(owner: string, scope: ShareScope): Promise<void>;
  setVerified(owner: string, on: boolean): void;
  removeContact(owner: string): Promise<void>;
  safetyCode(owner: string): string[];
  safetyQr(owner: string): string;
  matchSafetyQr(owner: string, scanned: string): boolean;
  notices(): KeyNotice[];
  dismissNotice(owner: string): void;
  /** Re-reads the vault for key changes (call on focus and after a sync pass). */
  refresh(): void;
  /** The vault changed outside the service (a sync pass): re-render the screens. */
  changed(): void;
}

/** Gets one hosted-guest invitation from my server for the friend I invite (null: none). */
export type HostMint = () => Promise<InviteHost | null>;

export interface ContactsServiceOptions {
  port: SyncPort;
  local: LocalKV;
  secrets: SecretKV;
  now?: () => number;
  /** A contact got a name (people table, so their places show it). */
  onName?: (owner: string, name: string) => void;
  /** Uploads an answer to the inviter's drop (default: contacts/dropUpload.ts). */
  upload?: (drop: Parameters<typeof uploadToDrop>[0], file: string, bytes: Uint8Array) => Promise<boolean>;
  /** Gives an unused hosted invitation back (default: hosted/friendHost.ts). */
  releaseHost?: (h: InviteHost) => Promise<void>;
  /** Who took the space a pre-accepted link of mine carries (my server; null: it cannot say now). */
  offerStatus?: (h: InviteHost) => Promise<OfferStatus | null>;
  /** A pre-accepted link of mine was redeemed and its answer accepted (What's new « {name} joined with your link »). */
  onJoined?: (owner: string) => void;
}

/** Loads the received invitations from the secret store, then builds the service. */
export async function createContactsService(o: ContactsServiceOptions): Promise<ContactsService> {
  const now = o.now ?? (() => Date.now());
  const received = parseReceived(await o.secrets.get('invitations-received'), now());
  return new Service(o, received, now);
}

export { receivedKeysFor };

/** Opened invitations waiting for an answer (memory only: the confirmed object is needed). */
interface Pending {
  received: CryptoReceived;
  index: SignedIndex;
  link: string;
  faceToFace: boolean;
  /** `invites/<id>.host.bin` as the inviter published it (a space, pre-accepted, used). */
  host?: InviteHostFile;
}

class Service implements ContactsService {
  private readonly local: LocalContacts;
  private readonly listeners = new Set<() => void>();
  private v = 0;
  private readonly pending = new Map<string, Pending>();
  /** The last invitation "Add a friend" made (memory only: the link holds the invitation secret). */
  private lastAuto: { id: string; link: string; expires: number } | null = null;

  constructor(
    private readonly o: ContactsServiceOptions,
    private received: ReceivedInvitation[],
    private readonly now: () => number,
  ) {
    this.local = new LocalContacts(o.local);
    this.refresh();
  }

  private get port(): SyncPort {
    return this.o.port;
  }

  get owner(): string {
    return this.port.owner;
  }

  canInvite(): boolean {
    return this.port.canPublish();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  version(): number {
    return this.v;
  }

  private emit(): void {
    this.v++;
    for (const l of [...this.listeners]) l();
  }

  private date(): Date {
    return new Date(this.now());
  }

  private name(owner: string): string {
    return this.local.state.names[owner] ?? '';
  }

  private setName(owner: string, name: string): void {
    const n = cleanName(name);
    if (!n) return;
    this.local.update((s) => {
      s.names[owner] = n;
    });
    this.o.onName?.(owner, n);
  }

  // ------------------------------------------------------------------ inviter

  async createInvitation(opts: { name?: string; faceToFace?: boolean; from?: string; auto?: boolean; host?: HostMint | null } = {}): Promise<{ id: string; link: string; expires: number }> {
    if (!this.port.canPublish()) throw new LinkProblemError('needs-storage');
    const { invitation, fragment } = cryptoCreateInvitation(this.port.device(), this.port.sharingCert(), { now: this.date() });
    this.port.addInvitation(invitation);
    this.local.update((s) => {
      s.labels[invitation.id] = { name: cleanName(opts.name ?? ''), ...(opts.faceToFace && { faceToFace: true }), ...(opts.auto && { auto: true }) };
    });
    // A space for my friend makes the link pre-accepted: recorded before the publication, so the
    // vault it publishes tells all my devices (best effort: without it, today's invitation).
    if (opts.host) await this.attachHost(invitation.id, invitation.keyPair.publicKey, opts.host);
    try {
      // Spec: the index that lists the invitation is published before the link is shared.
      await this.port.publish();
    } catch (e) {
      await this.detachHost(invitation.id);
      this.dropInvitation(invitation.id);
      this.local.update((s) => {
        delete s.labels[invitation.id];
      });
      throw e;
    }
    // Where the answer drops by itself (best effort: without it, the friend sends the return link).
    try {
      await this.port.makeInviteDrop?.(invitation.id, invitation.keyPair.publicKey, Date.parse(invitation.expires));
    } catch {
      // no drop
    }
    this.emit();
    return { id: invitation.id, link: withName(buildInvitationLink(fragment), opts.from ?? ''), expires: Date.parse(invitation.expires) };
  }

  async addFriendInvitation(from: string, host: HostMint | null = null): Promise<{ id: string; link: string; expires: number }> {
    const last = this.lastAuto;
    if (last && last.expires - this.now() > DAY_MS && !this.local.state.labels[last.id]?.sent) {
      const v = this.invitations().find((i) => i.id === last.id);
      if (v && v.phase === 'waiting' && v.responders === 0) {
        if (!!host !== v.hosted) await this.setInvitationHost(last.id, host);
        return last;
      }
    }
    const r = await this.createInvitation({ from, auto: true, host });
    this.lastAuto = r;
    return r;
  }

  /**
   * Mints the space and publishes it sealed to the invitation key, pre-accepted (spec "Pre-accepted
   * links"); best effort (without it: today's invitation).
   */
  private async attachHost(id: string, publicKey: Uint8Array, mint: HostMint): Promise<boolean> {
    if (!this.port.putInviteHost) return false;
    let h: InviteHost | null = null;
    const guest = this.local.state.labels[id]?.guest ?? '';
    try {
      h = await mint();
      if (!h) return false;
      await listsReady();
      await this.port.putInviteHost(id, sealInviteHost(h, publicKey, { pre: true, name: guest }));
    } catch {
      if (h) await this.releaseHost(h);
      return false;
    }
    const host = h;
    this.local.update((s) => {
      s.labels[id] = { ...(s.labels[id] ?? { name: '' }), host };
    });
    // Every device of mine accepts the redeemer by itself (my vault).
    this.port.updateRecords((r) => withPreAccepted(r, id, { host, ...(guest && { name: guest }) }, this.now()));
    return true;
  }

  /** The space a pre-accepted invitation of mine carries (my vault: the same on all my devices). */
  private preOf(id: string): { host: InviteHost; name?: string } | undefined {
    return preAcceptedOf(this.records())[id];
  }

  async setGuestName(id: string, name: string): Promise<void> {
    const n = cleanName(name).slice(0, 40);
    if ((this.local.state.labels[id]?.guest ?? '') === n) return;
    this.local.update((s) => {
      if (!s.labels[id]) return;
      if (n) s.labels[id] = { ...s.labels[id]!, guest: n };
      else delete s.labels[id]!.guest;
    });
    const pre = this.preOf(id);
    const x = this.opened().find((o) => o.invitation.id === id);
    if (!pre || !x || !this.port.putInviteHost) return;
    await listsReady();
    await this.port.putInviteHost(id, sealInviteHost(pre.host, x.invitation.keyPair.publicKey, { pre: true, name: n })).catch(() => undefined);
    this.port.updateRecords((r) => withPreAccepted(r, id, { host: pre.host, ...(n && { name: n }) }, this.now()));
    this.emit();
  }

  private async releaseHost(h: InviteHost): Promise<void> {
    await (this.o.releaseHost ?? releaseHostedInvite)(h).catch(() => undefined);
  }

  /** The file taken down and the token given back (switch off, cancelled); no longer pre-accepted. */
  private async detachHost(id: string): Promise<void> {
    const h = this.local.state.labels[id]?.host ?? preAcceptedOf(this.records())[id]?.host;
    if (!h) return;
    await this.port.removeInviteHost?.(id).catch(() => undefined);
    await this.releaseHost(h);
    this.local.update((s) => {
      if (s.labels[id]) {
        const { host: _h, ...rest } = s.labels[id]!;
        s.labels[id] = rest;
      }
    });
    this.port.updateRecords((r) => withPreAccepted(r, id, null, this.now()));
  }

  async setInvitationHost(id: string, host: HostMint | null): Promise<boolean> {
    const had = !!this.local.state.labels[id]?.host;
    if (!host) {
      await this.detachHost(id);
      this.emit();
      return false;
    }
    if (had) return true;
    const x = this.opened().find((o) => o.invitation.id === id);
    if (!x) return false;
    const ok = await this.attachHost(id, x.invitation.keyPair.publicKey, host);
    this.emit();
    // My other devices learn it is pre-accepted with my vault.
    if (ok && this.port.canPublish()) await this.port.publish().catch(() => undefined);
    return ok;
  }

  markSent(id: string): void {
    if (!this.local.state.labels[id] || this.local.state.labels[id]!.sent) return;
    this.local.update((s) => {
      s.labels[id] = { ...s.labels[id]!, sent: true };
    });
    this.emit();
  }

  private records(): VaultRecords {
    return this.port.records();
  }

  private opened(): { invitation: OwnerInvitation; answers: Uint8Array[]; accepted?: string }[] {
    const out: { invitation: OwnerInvitation; answers: Uint8Array[]; accepted?: string }[] = [];
    const cancelled = cancelledInvitationsOf(this.records());
    for (const rec of this.records().invitations) {
      if (rec.id in cancelled) continue; // cancelled on a device of mine: hidden even before the next merge
      try {
        out.push(invitationFromRecord(rec, this.owner));
      } catch {
        // Invalid record (planted, damaged): never listed by signIndex, not shown.
      }
    }
    return out;
  }

  private collect(x: { invitation: OwnerInvitation; answers: Uint8Array[]; accepted?: string }): { answers: InvitationResponse[]; rejected: number; over: boolean } {
    try {
      const r = collectInvitationAnswers(x.invitation, x.answers, { now: this.date(), ...(x.accepted !== undefined && { acceptedOwner: x.accepted }) });
      return { answers: r.answers, rejected: r.rejected, over: false };
    } catch (e) {
      if (e instanceof ExpiredError) return { answers: [], rejected: 0, over: true };
      return { answers: [], rejected: x.answers.length, over: false };
    }
  }

  private view(x: { invitation: OwnerInvitation; answers: Uint8Array[]; accepted?: string }, answers: InvitationResponse[]): InvitationView {
    const inv = x.invitation;
    const label = this.local.state.labels[inv.id];
    let status: ReturnType<typeof invitationStatus>;
    try {
      status = invitationStatus(inv, this.port.sharingCert(), this.date());
    } catch {
      status = 'invalid';
    }
    const expires = Date.parse(inv.expires);
    const others = answers.filter((a) => a.owner !== x.accepted).length;
    const phase = invitationPhase({ status, expires, now: this.now(), accepted: x.accepted, responders: answers.length, others });
    return {
      id: inv.id,
      name: label?.name ?? '',
      created: Date.parse(inv.created),
      expires,
      phase,
      responders: answers.length,
      ...(x.accepted !== undefined && { accepted: x.accepted }),
      faceToFace: !!label?.faceToFace,
      unsent: !!label?.auto && !label.sent,
      hosted: !!label?.host || !!this.preOf(inv.id),
      preAccepted: !!this.preOf(inv.id),
      guestName: label?.guest ?? this.preOf(inv.id)?.name ?? '',
    };
  }

  invitations(): InvitationView[] {
    return this.opened()
      .map((x) => this.view(x, this.collect(x).answers.filter((a) => !isBlocked(a.owner))))
      .sort((a, b) => b.created - a.created);
  }

  private dropInvitation(id: string): void {
    this.port.updateRecords((r) => ({ ...r, invitations: r.invitations.filter((i) => i.id !== id) }));
  }

  async cancelInvitation(id: string): Promise<void> {
    // The space it carried: given back (it no longer counts against my credits).
    await this.detachHost(id);
    // The drop: removed now, or at a later pass if this fails (`poll`).
    await this.port.removeInviteDrop?.(id).catch(() => undefined);
    // Withdrawn: no longer listed, so the link stops working, and no longer a recipient (the
    // packs it could open are re-sealed for the others at this publication). A tombstone in my
    // vault keeps it cancelled on all my devices: one that still has it does not bring it back.
    this.port.updateRecords((r) => withCancelledInvitation(r, id, this.now()));
    this.local.update((s) => {
      delete s.labels[id];
    });
    this.emit();
    if (this.port.canPublish()) await this.port.publish();
  }

  async receiveAnswer(text: string, opts: { faceToFace?: boolean } = {}): Promise<ReceivedAnswer> {
    return this.receiveBytes(returnLinkBytes(text), findLink(text)?.name ?? '', opts);
  }

  /**
   * An answer, from a return link or dropped in my storage (`hint`: their name, a label only).
   * `pre`: read from the space that took a pre-accepted link of mine (`pollPreAccepted`), with the
   * proof of the link secret already checked, and that space's read address.
   */
  private async receiveBytes(bytes: Uint8Array, hint: string, opts: { faceToFace?: boolean; pre?: { readUrl: string } } = {}): Promise<ReceivedAnswer> {
    let expired = false;
    for (const x of this.opened()) {
      let resp: InvitationResponse;
      try {
        resp = openInvitationResponse(bytes, x.invitation, { now: this.date() });
      } catch (e) {
        if (e instanceof ExpiredError) expired = true;
        continue;
      }
      if (resp.owner === this.owner) throw new LinkProblemError('own-link');
      if (isBlocked(resp.owner)) throw new LinkProblemError('blocked');
      const id = x.invitation.id;
      // The same answer again (read once more, or from another way in): stored once.
      if (!x.answers.some((a) => sameBytes(a, bytes))) {
        this.port.updateRecords((r) => ({
          ...r,
          invitations: r.invitations.map((rec) => {
            if (rec.id !== id) return rec;
            const all = [...x.answers, bytes];
            const kept = all.length > MAX_ANSWERS ? all.slice(all.length - MAX_ANSWERS) : all;
            return invitationRecord(x.invitation, { answers: kept, ...(x.accepted !== undefined && { accepted: x.accepted }) });
          }),
        }));
      }
      if (opts.faceToFace) {
        this.local.update((s) => {
          s.labels[id] = { ...(s.labels[id] ?? { name: '' }), faceToFace: true, faceToFaceOwner: resp.owner };
        });
      }
      this.emit();
      // Pre-accepted: my link is, and the answer comes from the very space its token made (its
      // certified address), with the proof of the link secret (checked by the caller).
      // The vault entry is unsigned (any device of mine writes it): it counts only for an
      // invitation listed under my current certificate, never one a declaration of loss cancelled.
      const pre = opts.pre !== undefined && !!this.preOf(id) && this.listed(x.invitation) && resp.location !== undefined && sameAddress(resp.location, opts.pre.readUrl);
      const decision = this.decide(id, resp.owner, !!opts.faceToFace, pre);
      // A friend request on all my devices (vault), with their name hint, until I answer it.
      if (decision !== 'accept' && decision !== 'already') this.port.updateRecords((r) => withFriendRequest(r, id, resp.owner, { name: cleanName(hint) }, this.now()));
      if (decision === 'accept') {
        try {
          const name = this.name(resp.owner) || cleanName(hint) || this.local.state.labels[id]?.name || this.preOf(id)?.name || '';
          const checkable = this.collect(this.opened().find((i) => i.invitation.id === id)!).answers.find((a) => a.owner === resp.owner)?.location !== undefined;
          // Verified by the link: my key came with it, and they proved they hold it.
          if (pre) this.port.updateRecords((r) => withLinkVerified(r, resp.owner, true, this.now()));
          // acceptAnswer publishes (the answer goes to the vault with it).
          await this.acceptAnswer(id, resp.owner, { name, share: DEFAULT_SCOPE, follow: checkable, verified: !!opts.faceToFace || pre });
          const kind = pre ? 'joined' : 'accepted';
          this.local.update((s) => {
            s.notices = [...s.notices.filter((n) => !(n.owner === resp.owner && (n.kind === 'accepted' || n.kind === 'joined'))), { owner: resp.owner, kind, at: this.now() }];
          });
          if (pre) await this.afterPreAccepted(id, resp.owner);
          this.emit();
          return { invitationId: id, responder: resp.owner, decision, accepted: true };
        } catch {
          // Their index unreachable now, or the publication failed: the answer stays, accepted with one tap.
          if (pre) this.port.updateRecords((r) => withLinkVerified(r, resp.owner, false, this.now()));
        }
      }
      // Spec: answers live in the recovery vault, so that every device of mine sees them.
      if (this.port.canPublish()) {
        try {
          await this.port.publish();
        } catch {
          // Kept locally; the next sync pushes the vault.
        }
      }
      return { invitationId: id, responder: resp.owner, decision, accepted: false };
    }
    throw new LinkProblemError(expired ? 'expired' : 'not-mine');
  }

  /**
   * A pre-accepted link was redeemed and its answer accepted: single use (the drop goes, the host
   * file says `used`, so a later opener is told at once), What's new, and their places now.
   */
  private async afterPreAccepted(id: string, owner: string): Promise<void> {
    await this.port.removeInviteDrop?.(id).catch(() => undefined);
    const pre = this.preOf(id);
    const x = this.opened().find((o) => o.invitation.id === id);
    if (pre && x && this.port.putInviteHost) {
      await this.port.putInviteHost(id, sealInviteHost(pre.host, x.invitation.keyPair.publicKey, { pre: true, used: true })).catch(() => undefined);
    }
    this.o.onJoined?.(owner);
    const c = this.port.contacts().find((k) => k.owner === owner);
    if (c?.sharingCert.location && c.policy.follow) {
      try {
        await this.port.readFriend({ owner, location: c.sharingCert.location, anchor: c.anchor });
      } catch {
        // Read at the next sync.
      }
    }
  }

  /** Listed in my index now: made under my current certificate by a device not declared lost, not expired. */
  private listed(inv: OwnerInvitation): boolean {
    try {
      return invitationStatus(inv, this.port.sharingCert(), this.date()) === 'listed';
    } catch {
      return false;
    }
  }

  /** The automatic-acceptance rules for an answer just stored (model.ts `autoAcceptDecision`). */
  private decide(invitationId: string, responder: string, faceToFace: boolean, preAccepted = false): AutoAcceptDecision {
    const x = this.opened().find((i) => i.invitation.id === invitationId);
    if (!x) return 'confirm-expired';
    const answers = this.collect(x).answers.filter((a) => !isBlocked(a.owner));
    const mine = answers.find((a) => a.owner === responder);
    return autoAcceptDecision({
      responder,
      responders: [...new Set(answers.map((a) => a.owner))],
      accepted: x.accepted,
      openedAfterExpiry: mine ? mine.openedAfterExpiry : true,
      expires: Date.parse(x.invitation.expires),
      now: this.now(),
      faceToFace,
      preAccepted,
    });
  }

  answers(invitationId: string): AnswerDetail | null {
    const x = this.opened().find((i) => i.invitation.id === invitationId);
    if (!x) return null;
    const all = this.collect(x);
    // Answers from someone I blocked are not shown (gap #6).
    const c = { ...all, answers: all.answers.filter((a) => !isBlocked(a.owner)) };
    const set = answerSet(
      c.answers.map((a) => ({ owner: a.owner, created: Date.parse(a.created), openedAfterExpiry: a.openedAfterExpiry, location: a.location })),
      x.accepted,
      c.rejected,
    );
    const label = this.local.state.labels[invitationId];
    const safety: Record<string, string[]> = {};
    const names: Record<string, string> = {};
    const known: Record<string, boolean> = {};
    const contacts = new Set(this.port.contacts().map((k) => k.owner));
    for (const a of c.answers) {
      safety[a.owner] = safetyCode(this.owner, a.owner);
      // The invitation's name fits only a single answer: with several, it would name strangers too.
      names[a.owner] = this.name(a.owner) || (c.answers.length === 1 ? label?.name ?? '' : '');
      known[a.owner] = contacts.has(a.owner);
    }
    return { ...set, invitation: this.view(x, c.answers), safety, names, known };
  }

  /** Was this answer received face to face (scanned from their screen)? */
  faceToFaceOwner(invitationId: string): string | undefined {
    return this.local.state.labels[invitationId]?.faceToFaceOwner;
  }

  async acceptAnswer(invitationId: string, responder: string, choice: AcceptChoice): Promise<void> {
    const x = this.opened().find((i) => i.invitation.id === invitationId);
    if (!x) throw new LinkProblemError('no-longer-works');
    if (isBlocked(responder)) throw new LinkProblemError('blocked');
    const answer = this.collect(x).answers.find((a) => a.owner === responder);
    if (!answer) throw new LinkProblemError('not-mine');
    const existing = this.port.contacts().find((c) => c.owner === responder);
    const verified = !!choice.verified || this.local.state.labels[invitationId]?.faceToFaceOwner === responder;
    if (answer.location !== undefined) {
      // Their index at their certified address: freshness of the certificate in the answer, and
      // the device that signed it is not revoked there. Never resets an existing contact's anchor.
      const index = await this.port.fetchIndex(answer.location, responder, existing?.anchor);
      checkInvitationIndex(answer, index, { now: this.date(), ...(existing?.anchor && { lastSeen: existing.anchor }) });
      this.port.addContact(index, { share: policyOf(choice.share), follow: choice.follow, verified });
    } else {
      // No storage yet: nothing to check their device against (shown "cannot be checked" until
      // the safety code is compared, crypto THREATS.md). Their key is kept as a contact without anchor.
      if (!existing) {
        const rec: VaultContact = { owner: responder, sharing_cert: answer.cert, verified };
        this.port.updateRecords((r) => ({ ...r, contacts: [...r.contacts.filter((c) => c.owner !== responder), rec].sort((a, b) => (a.owner < b.owner ? -1 : 1)) }));
      }
      this.port.setPolicy(responder, { share: policyOf(choice.share), follow: false });
    }
    this.port.updateRecords((r) => ({
      ...r,
      invitations: r.invitations.map((rec) => (rec.id === invitationId ? invitationRecord(x.invitation, { answers: x.answers, accepted: responder }) : rec)),
    }));
    this.setName(responder, choice.name);
    if (verified) this.markVerified(responder, true);
    this.emit();
    // The invitation key stops being a recipient; their key becomes one: new pack keys.
    await this.port.publish();
  }

  // ------------------------------------------------------------------ invitee

  async openInvitation(text: string, opts: { faceToFace?: boolean } = {}): Promise<OpenedInvitation> {
    const f = findLink(text);
    if (!f || f.kind !== 'invitation') throw new LinkKindError(f?.kind ?? null, 'invitation');
    const received = parseInvitationLink(f.link, { now: this.date() });
    if (received.owner === this.owner) throw new LinkProblemError('own-link');
    if (isBlocked(received.owner)) throw new LinkProblemError('blocked');
    const existing = this.port.contacts().find((c) => c.owner === received.owner);
    const index = await this.port.fetchIndex(received.location, received.owner, existing?.anchor);
    checkInvitationIndex(received, index, { now: this.date(), ...(existing?.anchor && { lastSeen: existing.anchor }) });
    const host = await this.hostOffer(received);
    this.pending.set(received.token, { received, index, link: f.link, faceToFace: !!opts.faceToFace, ...(host && { host }) });
    return {
      token: received.token,
      owner: received.owner,
      expires: Date.parse(received.expires),
      known: !!existing,
      safety: safetyCode(this.owner, received.owner),
      name: this.name(received.owner) || f.name || '',
      faceToFace: !!opts.faceToFace,
      ...(host && { hosted: host.host }),
      ...(host?.pre && { preAccepted: true }),
      ...(host?.name && { guestName: host.name }),
      ...(host?.used && { used: true }),
    };
  }

  /** The space this invitation carries on the inviter's server (`invites/<id>.host.bin`), or undefined. */
  private async hostOffer(received: CryptoReceived): Promise<InviteHostFile | undefined> {
    if (!this.port.readFile) return undefined;
    try {
      const file = await this.port.readFile(received.location, inviteHostPath(received.id), 4096);
      if (!file) return undefined;
      await listsReady();
      return openInviteHostFile(file, received.keyPair);
    } catch {
      return undefined;
    }
  }

  async answerInvitation(token: string, choice: AnswerChoice): Promise<{ link: string; delivered: boolean; preAccepted: boolean }> {
    const p = this.pending.get(token);
    if (!p) throw new LinkProblemError('no-longer-works');
    const bytes = createInvitationResponse(p.received, this.port.device(), this.port.sharingCert(), { now: this.date() });
    const owner = p.received.owner;
    // A pre-accepted link answered from the space it carries (my storage now): the answer goes there.
    const pre = !!choice.preAccepted && !!p.host?.pre && !p.host.used && this.port.canPublish() && !!this.port.putPreAnswer;
    // Without a storage yet, sharing back is recorded now and starts with my first publication
    // (« Les vôtres lui seront visibles quand vous aurez connecté un stockage »).
    const shareBack = choice.shareBack;
    // Verified by the link: their key came with it, read and checked at their certified address.
    const verified = !!choice.verified || p.faceToFace || pre;
    this.port.addContact(p.index, { follow: true, ...(shareBack && { share: true }), verified });
    this.setName(owner, choice.name);
    if (verified) this.markVerified(owner, true);
    if (pre && !p.faceToFace && !choice.verified) this.port.updateRecords((r) => withLinkVerified(r, owner, true, this.now()));
    // Keep the invitation key (secret store) to read their places until they accept my answer.
    const expires = Date.parse(p.received.expires);
    this.received = [...this.received.filter((r) => r.link !== p.link), { link: p.link, owner, expires }];
    await this.o.secrets.set('invitations-received', JSON.stringify(this.received));
    this.pending.delete(token);
    this.emit();
    // Their places right away (spec: "sees my content"), best effort: the next sync retries.
    try {
      await this.port.readFriend({ owner, location: p.index.sharing_cert.location!, anchor: indexAnchor(p.index), extraKeys: this.invitationKeysFor(owner) });
    } catch {
      // Unreachable now: shown at the next sync.
    }
    // The return link carries my certified address when I have a storage: the inviter checks my
    // index there before accepting, so it must exist (and, with shareBack, wrap to them).
    if (this.port.canPublish()) {
      try {
        await this.port.publish();
      } catch {
        // The next sync publishes; the inviter sees "unreachable" and retries meanwhile.
      }
    }
    // After my publication: the inviter checks my index when accepting. A pre-accepted answer
    // first, in my own new space (with the proof of the link secret); the drop as well, so an
    // inviter's app that cannot ask its server still gets it (as a friend request).
    const preDelivered = pre ? await this.publishPreAnswer(p.received, bytes, choice.from ?? '') : false;
    const delivered = (await this.dropAnswer(p.received, bytes, choice.from ?? '')) || preDelivered;
    this.emit();
    return { link: withName(buildReturnLink(bytes), choice.from ?? ''), delivered, preAccepted: preDelivered };
  }

  /** My answer to a pre-accepted link, in my own storage (`answers/<id>.bin`, invite-inbox.ts). */
  private async publishPreAnswer(received: CryptoReceived, response: Uint8Array, from: string): Promise<boolean> {
    try {
      await listsReady();
      const proof = preAcceptProof(received.keyPair.secretKey, response);
      await this.port.putPreAnswer!(received.id, sealInviteAnswer({ response, from, proof }, received.keyPair.publicKey));
      // Taken down once the inviter no longer reads answers to it (`poll`).
      const until = Date.parse(received.expires) + ANSWER_GRACE_MS;
      this.local.update((s) => {
        s.preAnswers = [...(s.preAnswers ?? []).filter((a) => a.id !== received.id), { id: received.id, until }];
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Drops my answer in the inviter's storage when their invitation has a drop (invite-inbox.ts). */
  private async dropAnswer(received: CryptoReceived, response: Uint8Array, from: string): Promise<boolean> {
    if (!this.port.readFile) return false;
    try {
      const file = await this.port.readFile(received.location, inviteDropPath(received.id), 4096);
      if (!file) return false;
      const drop = openInviteDrop(file, received.keyPair);
      const sealed = sealInviteAnswer({ response, from }, received.keyPair.publicKey);
      return await (this.o.upload ?? uploadToDrop)(drop, newInboxFile(this.now()), sealed);
    } catch {
      return false; // the return link instead
    }
  }

  // ------------------------------------------------------------------ friend requests

  friendRequests(): FriendRequest[] {
    const marks = friendRequestsOf(this.records());
    const out: FriendRequest[] = [];
    for (const x of this.opened()) {
      if (x.accepted !== undefined) continue;
      const label = this.local.state.labels[x.invitation.id];
      for (const a of this.collect(x).answers) {
        if (isBlocked(a.owner) || a.owner === this.owner) continue;
        const m = marks[friendRequestKey(x.invitation.id, a.owner)];
        if (m?.refused) continue;
        out.push({ invitationId: x.invitation.id, owner: a.owner, name: this.name(a.owner) || m?.name || label?.name || '', at: Date.parse(a.created) });
      }
    }
    return out.sort((a, b) => a.at - b.at || (a.owner < b.owner ? -1 : 1));
  }

  async acceptRequest(invitationId: string, owner: string): Promise<void> {
    const r = this.friendRequests().find((q) => q.invitationId === invitationId && q.owner === owner);
    if (!r) throw new LinkProblemError('no-longer-works');
    const x = this.opened().find((i) => i.invitation.id === invitationId);
    const checkable = !!x && this.collect(x).answers.find((a) => a.owner === owner)?.location !== undefined;
    await this.acceptAnswer(invitationId, owner, { name: r.name, share: DEFAULT_SCOPE, follow: checkable });
    // Single use: the drop goes (later answers would only be warnings).
    await this.port.removeInviteDrop?.(invitationId).catch(() => undefined);
    this.emit();
  }

  async refuseRequest(invitationId: string, owner: string): Promise<void> {
    this.port.updateRecords((r) => withFriendRequest(r, invitationId, owner, { refused: true }, this.now()));
    this.emit();
    // In the vault: my other devices drop the banner at their next sync.
    if (this.port.canPublish()) await this.port.publish().catch(() => undefined);
  }

  private polling: Promise<number> | null = null;

  pollRequests(): Promise<number> {
    if (!this.polling) this.polling = this.poll().finally(() => (this.polling = null));
    return this.polling;
  }

  /**
   * The answers to my pre-accepted links: my server says who took each one's space (`redeemed`,
   * with its read address); the answer is read there (`answers/<id>.bin`), its proof of the link
   * secret checked, and accepted by itself (receiveBytes, `pre`). An answer whose proof does not
   * verify is handled as any other (a friend request).
   */
  private async pollPreAccepted(): Promise<number> {
    const status = this.o.offerStatus;
    if (!status || !this.port.readFile) return 0;
    let n = 0;
    for (const x of this.opened()) {
      const id = x.invitation.id;
      const pre = this.preOf(id);
      if (!pre || x.accepted !== undefined || this.now() >= Date.parse(x.invitation.expires) + ANSWER_GRACE_MS) continue;
      const s = await status(pre.host).catch(() => null);
      if (s?.state !== 'redeemed') continue;
      let file: Uint8Array | null = null;
      try {
        file = await this.port.readFile(s.readUrl, preAnswerPath(id), 9000);
      } catch {
        continue; // not there yet, or unreachable now
      }
      if (!file) continue;
      try {
        await listsReady();
        const a = openInviteAnswer(file, x.invitation.keyPair, { pre: true });
        const proved = checkPreAcceptProof(x.invitation.keyPair.secretKey, a.response, a.proof);
        await this.receiveBytes(a.response, a.from, proved ? { pre: { readUrl: s.readUrl } } : {});
        n++;
      } catch {
        // Not an answer to this link, expired, blocked: left as it is (never accepted).
      }
    }
    return n;
  }

  private async poll(): Promise<number> {
    const p = this.port;
    // My answers to pre-accepted links that nobody reads any more: removed from my storage.
    const old = (this.local.state.preAnswers ?? []).filter((a) => a.until <= this.now());
    if (old.length && p.removePreAnswer) {
      for (const a of old) await p.removePreAnswer(a.id).catch(() => undefined);
      this.local.update((s) => {
        s.preAnswers = (s.preAnswers ?? []).filter((a) => a.until > this.now());
      });
    }
    // Pre-accepted links first: an answer that came both ways is accepted, not asked.
    const pre = await this.pollPreAccepted().catch(() => 0);
    if (pre) this.emit();
    if (!p.inviteDropIds || !p.readInviteInbox || !p.dropInviteFile) return pre;
    const ids = new Set(p.inviteDropIds());
    // Drops of invitations cancelled (on any of my devices) that could not be removed then: again.
    const cancelled = cancelledInvitationsOf(this.records());
    for (const id of ids) {
      if (!(id in cancelled)) continue;
      ids.delete(id);
      await p.removeInviteDrop?.(id).catch(() => undefined);
    }
    let n = 0;
    for (const x of this.opened()) {
      const id = x.invitation.id;
      if (!ids.has(id)) continue;
      let answers;
      try {
        answers = await p.readInviteInbox(id, x.invitation.keyPair);
      } catch {
        continue; // unreachable now
      }
      for (const a of answers) {
        try {
          await this.receiveBytes(a.response, a.from);
          n++;
        } catch {
          // not for this invitation, expired, blocked: dropped
        }
        await p.dropInviteFile(id, a.file).catch(() => undefined);
      }
    }
    if (n) this.emit();
    return n + pre;
  }

  invitationKeysFor(owner: string): KeyPair[] {
    return receivedKeysFor(this.received, owner, this.now());
  }

  invitationName(id: string): string | undefined {
    return this.local.state.labels[id]?.name || undefined;
  }

  // ------------------------------------------------------------------ contacts

  contacts(): ContactView[] {
    const loc = this.local.state;
    const viaLink = linkVerifiedOf(this.records());
    return this.port
      .contacts()
      .map((c) => ({
        owner: c.owner,
        name: loc.names[c.owner] ?? '',
        // The mark is also in the vault record (my other devices, a device restored with the kit).
        verified: !!loc.verified[c.owner] || c.verified,
        viaLink: viaLink.has(c.owner),
        checkable: c.sharingCert.location !== undefined,
        ...(c.sharingCert.location !== undefined && { location: c.sharingCert.location }),
        follow: c.policy.follow,
        share: scopeOf(c.policy.share),
        rotation: c.sharingCert.rotation,
        lastSuccess: this.port.lastSuccess(c.owner),
      }))
      .sort((a, b) => (a.name || '￿').localeCompare(b.name || '￿') || (a.owner < b.owner ? -1 : 1));
  }

  contact(owner: string): ContactView | undefined {
    return this.contacts().find((c) => c.owner === owner);
  }

  rename(owner: string, name: string): void {
    this.setName(owner, name);
    this.emit();
  }

  adoptName(owner: string, name: string): void {
    if (this.name(owner) || !cleanName(name)) return;
    this.setName(owner, name);
    this.emit();
  }

  async setFollow(owner: string, on: boolean): Promise<void> {
    this.port.setPolicy(owner, { follow: on });
    this.emit();
    if (on) {
      const c = this.port.contacts().find((k) => k.owner === owner);
      if (c?.sharingCert.location) {
        try {
          await this.port.readFriend({ owner, location: c.sharingCert.location, anchor: c.anchor, extraKeys: this.invitationKeysFor(owner) });
        } catch {
          // Read at the next sync.
        }
        this.emit();
      }
    }
  }

  async setShare(owner: string, scope: ShareScope): Promise<void> {
    this.port.setPolicy(owner, { share: policyOf(scope) });
    this.emit();
    // Less access: their wraps go and the pack keys they held are renewed at this publication.
    if (this.port.canPublish()) await this.port.publish();
  }

  private markVerified(owner: string, on: boolean): void {
    this.local.update((s) => {
      if (on) s.verified[owner] = true;
      else delete s.verified[owner];
    });
    // And in the vault record, so that my other devices and a restore with the kit keep it.
    const rec = this.port.records().contacts.find((c) => c.owner === owner);
    if (rec && rec.verified !== on) this.port.updateRecords((r) => ({ ...r, contacts: r.contacts.map((c) => (c.owner === owner ? { ...c, verified: on } : c)) }));
  }

  setVerified(owner: string, on: boolean): void {
    this.markVerified(owner, on);
    // Compared by hand (or withdrawn): no longer only "by the link".
    this.port.updateRecords((r) => withLinkVerified(r, owner, false, this.now()));
    this.emit();
  }

  async removeContact(owner: string): Promise<void> {
    this.port.removeContact(owner);
    this.markVerified(owner, false);
    this.port.updateRecords((r) => withLinkVerified(r, owner, false, this.now()));
    this.received = this.received.filter((r) => r.owner !== owner);
    await this.o.secrets.set('invitations-received', JSON.stringify(this.received));
    this.emit();
    if (this.port.canPublish()) await this.port.publish();
  }

  safetyCode(owner: string): string[] {
    return safetyCode(this.owner, owner);
  }

  safetyQr(owner: string): string {
    return safetyQrPayload(this.owner, owner);
  }

  matchSafetyQr(owner: string, scanned: string): boolean {
    try {
      return matchSafetyQr(scanned.trim(), this.owner, owner);
    } catch {
      return false;
    }
  }

  notices(): KeyNotice[] {
    return this.local.state.notices;
  }

  dismissNotice(owner: string): void {
    this.local.update((s) => {
      s.notices = s.notices.filter((n) => n.owner !== owner);
    });
    this.emit();
  }

  changed(): void {
    this.refresh();
    this.emit();
  }

  refresh(): void {
    const contacts = this.port.contacts().map((c) => ({ owner: c.owner, rotation: c.sharingCert.rotation, located: c.sharingCert.location !== undefined }));
    const r = keyNotices(this.local.state.keys, contacts, this.records().retired_owners, this.now());
    const changed = JSON.stringify(r.next) !== JSON.stringify(this.local.state.keys) || r.notices.length > 0;
    if (!changed) return;
    this.local.update((s) => {
      s.keys = r.next;
      for (const n of r.notices) {
        s.notices = [...s.notices.filter((m) => !(m.owner === n.owner && m.kind === n.kind)), n];
        // Spec: "If a verified contact's identity changes, the mark is removed and the badge comes back."
        if (n.kind === 'identity-moved') delete s.verified[n.owner];
      }
    });
    if (r.notices.length) this.emit();
  }
}

export type { KeyNotice, ShareScope };

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Two read addresses are the same space (a trailing slash aside). */
function sameAddress(a: string, b: string): boolean {
  const n = (x: string) => x.replace(/\/+$/, '');
  return n(a) === n(b);
}
