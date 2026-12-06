import { describe, expect, it } from 'vitest';

import { buildViewerLink, encodeViewerFragment } from '../viewer/link';
import { classifyLink, hasTrianguLairLink, sniffFragment } from './classify';

const b64 = (bytes: number[]) => Buffer.from(Uint8Array.from(bytes)).toString('base64url');
const fill = (n: number, v = 7) => Array.from({ length: n }, () => v);

// Shapes of the real formats (docs/format/invitation-link.md, return-link.md, sync lists.ts, devices/channel.ts).
const INVITATION = b64([0x49, 5, ...fill(80)]);
const RETURN = b64([0x52, 4, ...fill(120)]);
const LIST = b64([1, 1, ...fill(80)]);
const DEVICE = b64([1, ...fill(16, 9), ...new TextEncoder().encode('https://friends.example.net/pub/')]);
const REQUEST = b64([2, ...fill(16, 9), ...fill(90)]);
const FILE = 'https://cloud.example.net/pub/public/lists.geojson';

describe('classifyLink: every kind', () => {
  it('recognizes invitations, answers and lists by their route', () => {
    expect(classifyLink(`https://example.org/i#${INVITATION}`)).toEqual({ kind: 'invitation', fragment: INVITATION });
    expect(classifyLink(`https://example.org/r#${RETURN}`)).toEqual({ kind: 'return', fragment: RETURN });
    expect(classifyLink(`https://example.org/l#${LIST}`)).toEqual({ kind: 'list', fragment: LIST });
  });

  it('tells the link to a new device from its answer', () => {
    expect(classifyLink(`https://app.example.net/d#${DEVICE}`)).toEqual({ kind: 'device', text: `https://app.example.net/d#${DEVICE}` });
    expect(classifyLink(`https://app.example.net/d#${REQUEST}`)).toEqual({ kind: 'device-request', text: `https://app.example.net/d#${REQUEST}` });
  });

  it('recognizes the device QR codes', () => {
    expect(classifyLink('TLDA1:abcDEF_-123')).toEqual({ kind: 'device-offer', text: 'TLDA1:abcDEF_-123' });
    expect(classifyLink('code: TLDB1:xyz')).toEqual({ kind: 'device-reply', text: 'TLDB1:xyz' });
  });

  it('recognizes the public page, in base64url or as a plain address', () => {
    const page = buildViewerLink(FILE, 'https://app.example.net/triangulair');
    expect(classifyLink(page)).toEqual({ kind: 'viewer', fileUrl: FILE });
    expect(classifyLink(`https://app.example.net/v#${encodeURIComponent(FILE)}`)).toEqual({ kind: 'viewer', fileUrl: FILE });
    expect(classifyLink(`See https://app.example.net/v#${FILE}.`)).toEqual({ kind: 'viewer', fileUrl: FILE });
  });

  it('recognizes the plain web address of a public lists file', () => {
    expect(classifyLink(`My places: ${FILE}`)).toEqual({ kind: 'public-file', fileUrl: FILE });
    expect(classifyLink(`(${FILE}).`)).toEqual({ kind: 'public-file', fileUrl: FILE });
    expect(classifyLink('https://example.net/map.GEOJSON?v=2')).toEqual({ kind: 'public-file', fileUrl: 'https://example.net/map.GEOJSON?v=2' });
    // Any other web address is not a TrianguLair link; credentials are refused.
    expect(classifyLink('https://example.net/page.html')).toBeNull();
    expect(classifyLink('https://me:pw@example.net/lists.geojson')).toBeNull();
  });
});

describe('classifyLink: in messages and other forms', () => {
  it('finds the link inside a message and stops at its end', () => {
    expect(classifyLink(`Marie invites you to see her places on TrianguLair:\nhttps://example.org/i#${INVITATION}\nSee you!`)).toEqual({ kind: 'invitation', fragment: INVITATION });
    expect(classifyLink(`answer: https://example.org/r#${RETURN}, thanks`)).toEqual({ kind: 'return', fragment: RETURN });
  });

  it('accepts sub-paths, ports, a slash before # and the app scheme', () => {
    expect(classifyLink(`https://cloud.example.net/triangulair/l#${LIST}`)?.kind).toBe('list');
    expect(classifyLink(`http://127.0.0.1:8080/l/#${LIST}`)?.kind).toBe('list');
    expect(classifyLink(`triangulair://i#${INVITATION}`)?.kind).toBe('invitation');
    expect(classifyLink(`triangulair:///r#${RETURN}`)?.kind).toBe('return');
    expect(classifyLink(`HTTPS://EXAMPLE.ORG/L#${LIST}`)?.kind).toBe('list');
  });

  it('takes the first TrianguLair link of the text', () => {
    expect(classifyLink(`https://example.org/l#${LIST} and https://example.org/i#${INVITATION}`)?.kind).toBe('list');
    // A broken public page is skipped for the next link.
    expect(classifyLink(`https://example.org/v#!!! https://example.org/i#${INVITATION}`)?.kind).toBe('invitation');
  });

  it('returns null for text without any TrianguLair link', () => {
    for (const t of ['', 'hello', 'https://example.org/', 'https://example.org/i#', 'https://example.org/x#AAAA', 'tlsafe1:AAAA', 'https://example.org/v#bm90IGEgdXJs']) {
      expect([t, classifyLink(t)]).toEqual([t, null]);
      expect(hasTrianguLairLink(t)).toBe(false);
    }
    expect(classifyLink(undefined as unknown as string)).toBeNull();
  });
});

describe('wrong route: the bytes win for invitations and answers', () => {
  it('sniffs the first bytes', () => {
    expect(sniffFragment(INVITATION)).toBe('invitation');
    expect(sniffFragment(RETURN)).toBe('return');
    expect(sniffFragment(LIST)).toBeNull();
    expect(sniffFragment(DEVICE)).toBeNull();
    expect(sniffFragment('SQ')).toBeNull();
    // The truncated invitations of the error-case tests still look like one.
    expect(sniffFragment('SQUAAAAA')).toBe('invitation');
  });

  it('opens an invitation sent as an answer link, and the reverse', () => {
    expect(classifyLink(`https://example.org/r#${INVITATION}`)).toEqual({ kind: 'invitation', fragment: INVITATION });
    expect(classifyLink(`https://example.org/i#${RETURN}`)).toEqual({ kind: 'return', fragment: RETURN });
    expect(classifyLink(`https://example.org/l#${INVITATION}`)?.kind).toBe('invitation');
    expect(classifyLink(`https://example.org/d#${RETURN}`)?.kind).toBe('return');
  });

  it('keeps the route for lists and devices (their first bytes are not unique)', () => {
    expect(classifyLink(`https://example.org/l#${DEVICE}`)?.kind).toBe('list');
    expect(classifyLink(`https://example.org/d#${LIST}`)?.kind).toBe('device');
  });

  it('never reads a viewer fragment as an invitation', () => {
    expect(classifyLink(`https://example.org/v#${encodeViewerFragment(FILE)}`)?.kind).toBe('viewer');
  });
});
