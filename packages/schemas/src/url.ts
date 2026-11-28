import { createHash } from 'node:crypto';

export type SourceType = 'X' | 'THREADS' | 'WEB' | 'YOUTUBE' | 'GITHUB' | 'OTHER';

export interface NormalizedUrl {
  originalUrl: string;
  canonicalUrl: string;
  sourceType: SourceType;
  sourceId: string | null;
  contentHash: string;
}

const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com']);
const THREADS_HOSTS = new Set(['threads.net', 'threads.com']);

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'igsh',
  'ref_src',
  'ref_url',
  'xmt',
  'slof',
  '_hsenc',
  '_hsmi',
]);

export class InvalidUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidUrlError';
  }
}

function stripTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

export function normalizeUrl(raw: string): NormalizedUrl {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new InvalidUrlError('Invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new InvalidUrlError('Only http/https URLs are supported');
  }

  let host = u.hostname.toLowerCase().replace(/^www\./, '');
  u.hash = '';

  let sourceType: SourceType = 'WEB';
  let sourceId: string | null = null;
  let canonicalUrl: string;

  if (X_HOSTS.has(host)) {
    sourceType = 'X';
    const m = u.pathname.match(/^\/(?:i\/(?:web\/)?|([^/]+)\/)status(?:es)?\/(\d+)/i);
    if (m) {
      sourceId = m[2];
      const user = m[1];
      canonicalUrl = `https://x.com/${user ?? 'i'}/status/${sourceId}`;
    } else {
      canonicalUrl = `https://x.com${stripTrailingSlash(u.pathname)}`;
    }
  } else if (THREADS_HOSTS.has(host)) {
    sourceType = 'THREADS';
    const m = u.pathname.match(/^\/(@[^/]+)\/post\/([A-Za-z0-9_-]+)/);
    const short = u.pathname.match(/^\/t\/([A-Za-z0-9_-]+)/);
    if (m) {
      sourceId = m[2];
      canonicalUrl = `https://threads.com/${m[1]}/post/${sourceId}`;
    } else if (short) {
      sourceId = short[1];
      canonicalUrl = `https://threads.com/t/${sourceId}`;
    } else {
      canonicalUrl = `https://threads.com${stripTrailingSlash(u.pathname)}`;
    }
  } else {
    if (u.port === '80' && u.protocol === 'http:') u.port = '';
    if (u.port === '443' && u.protocol === 'https:') u.port = '';
    const params = [...u.searchParams.entries()].filter(
      ([k]) => !k.toLowerCase().startsWith('utm_') && !TRACKING_PARAMS.has(k.toLowerCase()),
    );
    params.sort(([a], [b]) => a.localeCompare(b));
    const qs = new URLSearchParams(params).toString();
    host = u.port ? `${host}:${u.port}` : host;
    canonicalUrl = `${u.protocol}//${host}${stripTrailingSlash(u.pathname)}${qs ? `?${qs}` : ''}`;
  }

  const contentHash = createHash('sha256').update(canonicalUrl).digest('hex');
  return { originalUrl: raw.trim(), canonicalUrl, sourceType, sourceId, contentHash };
}
