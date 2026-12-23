/**
 * One way to open any TrianguLair link (spec "Opening any link"): "Open a link", every paste field
 * that used to want one kind of link, and the deep link routes all call `open(text)`. It recognizes
 * the link (classify.ts), decides where it goes (plan.ts) and goes there; what cannot be opened
 * right away comes back as a notice that the screen explains (notice.ts, OpenNoticeView).
 *
 * Nothing changes in what a link may do: the invitation is still checked against the inviter's
 * index on its own screen, a list link still waits for a tap before anything is downloaded (review
 * L-07), the device link and code still need the 6 words and the 4 digits, and links travel in
 * memory only (never in a URL query: the secret part stays out of history and server logs).
 */
import { useCallback } from 'react';
import { Platform } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { useContacts } from '../contacts/ContactsProvider';
import { setPendingLink } from '../contacts/pending';
import { linkProblemOf } from '../contacts/problems';
import { deliverDeviceRequest } from '../devices/requestInbox';
import { useIdentity } from '../identity/IdentityProvider';
import { buildViewerLink } from '../viewer/link';
import { communityPageLink } from '../viewer/community';
import { takeContributeFlag } from '../community/contributeFlag';
import { setPendingViewerFile } from '../viewer/pending';
import type { OpenNotice } from './notice';
import { linkOrigin } from './origin';
import { planOpen, type Setup } from './plan';

export interface OpenOptions {
  /** Scanned face to face (an invitation or an answer then counts as verified). */
  faceToFace?: boolean;
  /** Replace the current screen (deep link routes) instead of pushing the next one. */
  replace?: boolean;
}

export function useOpenLink(): {
  /** Opens the link in `text`: null once on its way, else what to tell the user. */
  open: (text: string, opts?: OpenOptions) => Promise<OpenNotice | null>;
  /** Whether my identity is still loading (wait before opening). */
  loading: boolean;
} {
  const router = useRouter();
  const identity = useIdentity();
  const svc = useContacts();
  const state = identity.state;
  const secrets = identity.secrets;

  const open = useCallback(
    async (text: string, opts: OpenOptions = {}): Promise<OpenNotice | null> => {
      const go = (href: string) => (opts.replace ? router.replace(href as Href) : router.push(href as Href));
      const setup: Setup = state.kind !== 'ready' ? { kind: 'none' } : state.onboarding === 'done' ? { kind: 'ready' } : { kind: 'onboarding', step: state.onboarding };
      const web = Platform.OS === 'web';
      const plan = planOpen(text, setup, { web, contribute: web && takeContributeFlag() });
      switch (plan.do) {
        case 'notice':
          return plan.notice;
        case 'go':
          if (plan.pending) setPendingLink(plan.pending, !!opts.faceToFace);
          go(plan.href);
          return null;
        case 'keep-invitation':
          if (secrets) await secrets.set('pending-invitation', plan.link);
          go(plan.href);
          return null;
        case 'viewer':
          // Web: a full page load, so the public page runs without identity or data (app/_layout.tsx).
          if (Platform.OS === 'web' && typeof globalThis.location?.assign === 'function') {
            globalThis.location.assign(buildViewerLink(plan.fileUrl, linkOrigin()));
          } else {
            setPendingViewerFile(plan.fileUrl);
            go('/v');
          }
          return null;
        case 'community-page':
          // A full page load: the public page runs without identity or data (app/_layout.tsx).
          globalThis.location.assign(communityPageLink(plan.fragment, linkOrigin()));
          return null;
        case 'keep-community':
          if (secrets) await secrets.set('pending-community', plan.link);
          go(plan.href);
          return null;
        case 'answer':
          if (!svc) return { kind: 'not-ready' };
          try {
            const r = await svc.receiveAnswer(plan.link, opts.faceToFace ? { faceToFace: true } : {});
            go(`/invite/answers?id=${encodeURIComponent(r.invitationId)}`);
            return null;
          } catch (e) {
            return { kind: 'problem', link: 'return', problem: linkProblemOf(e) };
          }
        case 'device-request': {
          const where = await deliverDeviceRequest(plan.text);
          if (!where) return { kind: 'device-request-lost' };
          if (where === 'other-tab') return { kind: 'device-request-sent' };
          // Back to the "Add a device" screen that waits for it (under this one in the stack).
          router.dismissTo('/devices/add');
          return null;
        }
      }
    },
    [router, secrets, state, svc],
  );

  return { open, loading: state.kind === 'loading' };
}
