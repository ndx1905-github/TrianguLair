import { describe, expect, it } from 'vitest';

import { MAX_LINK_CHARS, hasLink, linkify, safeHref, shortLink } from './linkify';

const links = (s: string) => linkify(s).flatMap((p) => (p.kind === 'link' ? [p.href] : []));

describe('linkify (links in comments)', () => {
  it('finds http and https addresses, keeps the text around them', () => {
    expect(linkify('Menu: https://example.com/menu and http://foo.org')).toEqual([
      { kind: 'text', text: 'Menu: ' },
      { kind: 'link', text: 'https://example.com/menu', href: 'https://example.com/menu', display: 'https://example.com/menu' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'http://foo.org', href: 'http://foo.org', display: 'http://foo.org' },
    ]);
    expect(links('HTTPS://Example.com/A?b=1#c')).toEqual(['HTTPS://Example.com/A?b=1#c']);
  });

  it('bare www. addresses open as https', () => {
    expect(linkify('see www.example.com.')).toEqual([
      { kind: 'text', text: 'see ' },
      { kind: 'link', text: 'www.example.com', href: 'https://www.example.com', display: 'www.example.com' },
      { kind: 'text', text: '.' },
    ]);
    expect(links('www.')).toEqual([]);
    expect(links('foo.www.example.com')).toEqual([]);
  });

  it('trims the sentence’s punctuation, keeps balanced brackets', () => {
    expect(links('Go to https://a.com/x.')).toEqual(['https://a.com/x']);
    expect(links('(https://a.com/x), yes!')).toEqual(['https://a.com/x']);
    expect(links('https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
    expect(links('(see https://en.wikipedia.org/wiki/Foo_(bar)).')).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
    expect(links('https://a.com?!;:,')).toEqual(['https://a.com']);
    expect(links('“https://a.com/q”')).toEqual(['https://a.com/q']);
  });

  it('never makes a link of another scheme', () => {
    expect(links('javascript:alert(1)')).toEqual([]);
    expect(links('data:text/html,<b>x</b>')).toEqual([]);
    expect(links('javascript:https://a.com')).toEqual([]);
    expect(links('xhttps://a.com')).toEqual([]);
    expect(links('ftp://a.com file:///etc/passwd mailto:a@b.c')).toEqual([]);
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://')).toBeNull();
    expect(safeHref('http://nodot')).toBeNull();
  });

  it('a text with no link is one plain part; an empty one none', () => {
    expect(linkify('Great coffee.')).toEqual([{ kind: 'text', text: 'Great coffee.' }]);
    expect(linkify('')).toEqual([]);
    expect(hasLink('Great coffee.')).toBe(false);
    expect(hasLink('at https://a.com')).toBe(true);
  });

  it('shows a very long address shortened, keeps all of it in the link', () => {
    const long = `https://example.com/${'a'.repeat(100)}/end`;
    const [part] = linkify(long);
    expect(part).toMatchObject({ kind: 'link', href: long });
    const display = part!.kind === 'link' ? part!.display : '';
    expect(display.length).toBe(MAX_LINK_CHARS);
    expect(display).toContain('…');
    expect(display.startsWith('https://example.com/')).toBe(true);
    expect(display.endsWith('/end')).toBe(true);
    expect(shortLink('https://a.com')).toBe('https://a.com');
  });

  it('keeps line breaks and several links on several lines', () => {
    expect(linkify('a\nhttps://a.com\nb https://b.com').map((p) => p.text)).toEqual(['a\n', 'https://a.com', '\nb ', 'https://b.com']);
  });
});
