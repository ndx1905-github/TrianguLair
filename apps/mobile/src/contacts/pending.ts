/**
 * A link on its way to a screen (deep link, scanned QR, first launch, "Open a link"): kept in
 * memory, never in a URL query (the invitation secret must not end up in the browser history or a
 * server log). The first launch keeps it in the secret store instead (`pending-invitation`), see
 * PendingInvitation.
 */
import type { OpenNotice } from '../links/notice';

export interface PendingLink {
  text: string;
  faceToFace: boolean;
  /** Why "Open a link" got it (a deep link that could not be opened right away): shown there. */
  notice?: OpenNotice;
  /** Already accepted (the one-screen first launch's "Accept"): answer without asking again. */
  accept?: boolean;
}

let pending: PendingLink | null = null;

export function setPendingLink(text: string, faceToFace = false, notice?: OpenNotice, accept = false): void {
  pending = { text, faceToFace, ...(notice && { notice }), ...(accept && { accept: true }) };
}

let acceptOnOpen = false;

/** The first launch's "Accept" was tapped: the kept invitation is answered as soon as the app is set up. */
export function setAcceptOnOpen(on: boolean): void {
  acceptOnOpen = on;
}

export function takeAcceptOnOpen(): boolean {
  const a = acceptOnOpen;
  acceptOnOpen = false;
  return a;
}

/** The link waiting for a screen, once. */
export function takePendingLink(): PendingLink | null {
  const p = pending;
  pending = null;
  return p;
}
