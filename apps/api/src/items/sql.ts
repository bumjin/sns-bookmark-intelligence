import type { ItemDto } from '@sbi/schemas';

/** Shared projection for item list/detail/search. Always join with a user_id filter. */
export const ITEM_COLUMNS = `
  i.id, i.source_type, i.source_id, i.original_url, i.canonical_url, i.title, i.author_name,
  i.author_url, i.thumbnail_url, i.status, i.error_message, i.memo, i.is_read, i.is_archived,
  i.rating, i.saved_at,
  to_char(i.saved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS saved_at_cursor,
  COALESCE((SELECT json_agg(json_build_object('id', t.id, 'name', t.name) ORDER BY t.name)
              FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id), '[]') AS tags,
  COALESCE((SELECT json_agg(ic.collection_id) FROM item_collections ic WHERE ic.item_id = i.id), '[]')
    AS collection_ids`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toItemDto(r: any): ItemDto {
  return {
    id: r.id,
    sourceType: r.source_type,
    sourceId: r.source_id,
    originalUrl: r.original_url,
    canonicalUrl: r.canonical_url,
    title: r.title,
    authorName: r.author_name,
    authorUrl: r.author_url,
    thumbnailUrl: r.thumbnail_url,
    status: r.status,
    errorMessage: r.error_message,
    memo: r.memo,
    isRead: r.is_read,
    isArchived: r.is_archived,
    rating: r.rating,
    savedAt: new Date(r.saved_at).toISOString(),
    tags: r.tags,
    collectionIds: r.collection_ids,
  };
}

export const encodeCursor = (savedAt: string, id: string) =>
  Buffer.from(`${savedAt}|${id}`).toString('base64url');

export function decodeCursor(c: string): { savedAt: string; id: string } | null {
  try {
    const [savedAt, id] = Buffer.from(c, 'base64url').toString().split('|');
    if (!savedAt || !id || Number.isNaN(Date.parse(savedAt))) return null;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return { savedAt, id };
  } catch {
    return null;
  }
}
