import { beforeAll, describe, expect, it } from 'vitest';
import { fromB64Url, ready } from '@triangulair/crypto';

import { buildInvitationLink, buildReturnLink, findLink, invitePrefix, LinkKindError, linkName, MAX_NAME_HINT_CHARS, returnLinkBytes, returnPrefix, shareMessage, withName } from './links';
import { linkProblemOf } from './problems';

beforeAll(async () => {
  await ready();
});

describe('name hints', () => {
  it('adds and reads the sender\'s name after the fragment, capped and cleaned', () => {
    const link = buildInvitationLink('SQUAbc_-');
    expect(withName(link, ' Léa ')).toBe(`${link}~L%C3%A9a`);
    expect(withName(link, '')).toBe(link);
    expect(linkName(`Léa invites you: ${withName(link, 'Léa')} see you`)).toBe('Léa');
    expect(linkName(link)).toBe('');
    const long = withName(link, 'Maximilian-Alexander von Bergen');
    expect(long.length - link.length - 1).toBeLessThanOrEqual(MAX_NAME_HINT_CHARS);
    expect(linkName(long)).toBe('Maximilian-Alexander v');
    expect(linkName(`${link}~%E0%A4`)).toBe(''); // broken encoding: no name
    expect(linkName(`${link}~%E2%80%AEevil`)).toBe('evil'); // direction overrides removed
  });

  it('is invisible to the link itself: the fragment, the canonical link and the return bytes are unchanged', () => {
    const link = buildInvitationLink('SQUAbc_-');
    expect(findLink(withName(link, 'Sam'))).toEqual({ kind: 'invitation', fragment: 'SQUAbc_-', link, name: 'Sam' });
    const bytes = Uint8Array.of(0x52, 4, 1, 2, 255);
    expect(returnLinkBytes(withName(buildReturnLink(bytes), 'Sam'))).toEqual(bytes);
    // What a version without name hints reads (its pattern ends the fragment at the first non-base64url character).
    const OLD_RE = /(?:https?:\/\/[A-Za-z0-9.-]+(?::\d+)?\/(?:[A-Za-z0-9._~-]+\/)*|triangulair:\/\/\/?)([irl])\/?#([A-Za-z0-9_-]+)/i;
    expect(OLD_RE.exec(withName(link, 'Léa'))![2]).toBe('SQUAbc_-');
  });
});

describe('links', () => {
  it('builds the canonical invitation and return links', () => {
    expect(buildInvitationLink('SQUAbc_-')).toBe('https://example.org/i#SQUAbc_-');
    expect(() => buildInvitationLink('not base64!')).toThrow();
    const bytes = Uint8Array.of(0x52, 4, 1, 2, 255);
    const link = buildReturnLink(bytes);
    expect(link.startsWith(returnPrefix())).toBe(true);
    expect(returnLinkBytes(link)).toEqual(bytes);
  });

  it('finds the link inside a pasted message, a scheme link or with trailing text', () => {
    const msg = shareMessage('Marie invites you to see her places on TrianguLair:', `${invitePrefix()}SQUAAA`);
    expect(findLink(msg)).toEqual({ kind: 'invitation', fragment: 'SQUAAA', link: 'https://example.org/i#SQUAAA' });
    expect(findLink('triangulair://r#UgQx.')!.link).toBe('https://example.org/r#UgQx');
    expect(findLink('see HTTPS://www.TrianguLair.app/l/#abc then')!.kind).toBe('list');
    expect(findLink('https://example.org/x#SQUAAA')).toBeNull();
    expect(findLink('see https://cloud.example.net/triangulair/i#SQUAAA here')?.fragment).toBe('SQUAAA');
    expect(findLink('')).toBeNull();
    expect(findLink('https://example.org/i')).toBeNull();
  });

  it('refuses another kind of link where an answer is expected, and oversized fragments', () => {
    expect(() => returnLinkBytes(`${invitePrefix()}SQUAAA`)).toThrow(LinkKindError);
    expect(linkProblemOf(captured(() => returnLinkBytes(`${invitePrefix()}SQUAAA`)))).toBe('wrong-kind');
    expect(linkProblemOf(captured(() => returnLinkBytes('hello')))).toBe('malformed');
    expect(linkProblemOf(captured(() => returnLinkBytes(returnPrefix() + 'A'.repeat(13_000))))).toBe('malformed');
  });

  it('decodes base64url strictly', () => {
    expect(() => fromB64Url('A', 'x')).toThrow();
  });
});

function captured(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a throw');
}
