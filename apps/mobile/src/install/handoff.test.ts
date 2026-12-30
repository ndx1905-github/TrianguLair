import { describe, expect, it } from 'vitest';

import { createHandoff, handoffManifestUrl, handoffParams, handoffStartUrl, openHandoff, sealHandoff, takeHandoff } from './handoff';

const LINK = 'https://cloud.example/index.php/apps/triangulair/web/i#SQUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA~Dominique';
const WEB = 'https://cloud.example/index.php/apps/triangulair/web';

/** A server that keeps sealed bytes once (the Nextcloud app's handoff routes). */
function server() {
  const kept = new Map<string, string>();
  const bodies: string[] = [];
  const f = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { blob?: string; id?: string };
    bodies.push(String(init?.body));
    if (String(url).endsWith('/handoff')) {
      const id = 'H'.repeat(40);
      kept.set(id, body.blob!);
      return new Response(JSON.stringify({ id }), { status: 201 });
    }
    const blob = kept.get(body.id ?? '');
    kept.delete(body.id ?? '');
    return blob ? new Response(JSON.stringify({ blob }), { status: 200 }) : new Response('{"error":"notFound"}', { status: 404 });
  };
  return { f, bodies };
}

describe('carrying an invitation into the installed app', () => {
  it('sealed with a key that never goes to the server with the sealed bytes; opened only with it', async () => {
    const { key, sealed } = await sealHandoff(`Dominique invites you: ${LINK}`);
    expect(sealed).not.toContain('SQUA');
    expect(await openHandoff(sealed, key)).toContain(LINK);
    const other = (await sealHandoff(LINK)).key;
    expect(await openHandoff(sealed, other)).toBeNull();
    expect(await openHandoff(sealed.slice(0, -4) + 'AAAA', key)).toBeNull();
    await expect(sealHandoff('no link here')).rejects.toThrow();
  });

  it('left with the server, taken once from the installed app\'s start address', async () => {
    const s = server();
    const h = (await createHandoff(`${WEB.replace('/web', '/api/v1')}`, LINK, s.f))!;
    expect(h.id).toHaveLength(40);
    expect(s.bodies[0]).not.toContain(h.key);
    const start = handoffStartUrl(WEB, h);
    expect(start).toBe(`${WEB}/i?h=${h.id}&k=${h.key}`);
    expect(handoffManifestUrl(WEB, h)).toBe(`${WEB}/invite.webmanifest?h=${h.id}&k=${h.key}`);
    expect(handoffParams(new URL(start).search)).toEqual(h);
    expect(await takeHandoff(WEB.replace('/web', '/api/v1'), h, s.f)).toBe(LINK);
    // Single use.
    expect(await takeHandoff(WEB.replace('/web', '/api/v1'), h, s.f)).toBeNull();
  });

  it('refuses malformed start addresses', () => {
    expect(handoffParams('?h=short&k=x')).toBeNull();
    expect(handoffParams('')).toBeNull();
    expect(handoffParams(`?h=${'a'.repeat(40)}&k=${'b'.repeat(43)}`)).toEqual({ id: 'a'.repeat(40), key: 'b'.repeat(43) });
  });
});
