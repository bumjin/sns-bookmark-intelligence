/** Browser-safe helpers (no node imports). */

const URL_RE = /https?:\/\/[^\s<>"'`]+/i;

/**
 * Finds the first http(s) URL in free text. Share sheets (notably X) often put
 * the URL inside `text` together with a caption.
 */
export function extractUrl(...candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (!c) continue;
    const m = c.match(URL_RE);
    if (m) return m[0].replace(/[.,;:!?)\]}>」』”’]+$/u, '');
  }
  return null;
}

export interface ShareInput {
  url: string | null;
  title: string | null;
}

/** Interprets Web Share Target query params (`url`, `text`, `title`). */
export function parseShareParams(p: { get(key: string): string | null }): ShareInput {
  const url = extractUrl(p.get('url'), p.get('text'), p.get('title'));
  const rawTitle = (p.get('title') ?? '').trim();
  // Titles that are just the URL carry no information.
  const title = rawTitle && !/^https?:\/\//i.test(rawTitle) ? rawTitle.slice(0, 500) : null;
  return { url, title };
}

/** Display fallback when no title is available yet. */
export function fallbackTitle(canonicalUrl: string): string {
  try {
    const u = new URL(canonicalUrl);
    return u.hostname + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return canonicalUrl;
  }
}
