import { describe, expect, it } from 'vitest';
import { extractUrl, InvalidUrlError, normalizeUrl, parseShareParams } from '../src';

describe('extractUrl', () => {
  it('finds URL embedded in share text', () => {
    expect(extractUrl(undefined, 'Check this out https://x.com/foo/status/123?s=20 wow')).toBe(
      'https://x.com/foo/status/123?s=20',
    );
  });
  it('strips trailing punctuation', () => {
    expect(extractUrl('see https://example.com/a.')).toBe('https://example.com/a');
  });
  it('prefers earlier candidates and returns null when none', () => {
    expect(extractUrl('https://a.com', 'https://b.com')).toBe('https://a.com');
    expect(extractUrl('nothing', null)).toBeNull();
  });
});

describe('parseShareParams', () => {
  const p = (o: Record<string, string>) => new URLSearchParams(o);
  it('reads url param', () => {
    expect(parseShareParams(p({ url: 'https://a.com/x', title: 'Page' }))).toEqual({
      url: 'https://a.com/x',
      title: 'Page',
    });
  });
  it('finds a URL that only exists in text (X app)', () => {
    const r = parseShareParams(p({ text: 'Interesting thread https://x.com/foo/status/9?s=20' }));
    expect(r.url).toBe('https://x.com/foo/status/9?s=20');
    expect(r.title).toBeNull();
  });
  it('ignores url-like titles and returns null url when nothing found', () => {
    expect(parseShareParams(p({ title: 'https://a.com/x' })).title).toBeNull();
    expect(parseShareParams(p({ title: 'hello' })).url).toBeNull();
  });
});

describe('normalizeUrl', () => {
  it('maps twitter.com and mobile to x.com and drops params', () => {
    const r = normalizeUrl('https://mobile.twitter.com/Foo/status/1234567890?s=20&t=abc#x');
    expect(r.canonicalUrl).toBe('https://x.com/Foo/status/1234567890');
    expect(r.sourceType).toBe('X');
    expect(r.sourceId).toBe('1234567890');
  });
  it('handles /i/web/status form', () => {
    const r = normalizeUrl('https://x.com/i/web/status/99');
    expect(r.canonicalUrl).toBe('https://x.com/i/status/99');
    expect(r.sourceId).toBe('99');
  });
  it('ignores photo suffix on X', () => {
    expect(normalizeUrl('https://x.com/a/status/5/photo/1').canonicalUrl).toBe(
      'https://x.com/a/status/5',
    );
  });
  it('normalizes Threads', () => {
    const r = normalizeUrl('https://www.threads.net/@user/post/Cabc123?xmt=1');
    expect(r.sourceType).toBe('THREADS');
    expect(r.sourceId).toBe('Cabc123');
    expect(r.canonicalUrl).toBe('https://threads.com/@user/post/Cabc123');
  });
  it('removes tracking params, sorts, trims slash and lowercases host for web', () => {
    const r = normalizeUrl('HTTPS://WWW.Example.com/Path/?b=2&utm_source=x&a=1&fbclid=z#frag');
    expect(r.canonicalUrl).toBe('https://example.com/Path?a=1&b=2');
    expect(r.sourceType).toBe('WEB');
    expect(r.sourceId).toBeNull();
  });
  it('keeps meaningful params like t on web', () => {
    expect(normalizeUrl('https://example.com/v?t=30').canonicalUrl).toBe(
      'https://example.com/v?t=30',
    );
  });
  it('produces identical hash for equivalent URLs', () => {
    const a = normalizeUrl('https://twitter.com/a/status/1?s=1');
    const b = normalizeUrl('https://x.com/a/status/1');
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('rejects invalid and non-http URLs', () => {
    expect(() => normalizeUrl('not a url')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow(InvalidUrlError);
    expect(() => normalizeUrl('ftp://example.com')).toThrow(InvalidUrlError);
  });
});
