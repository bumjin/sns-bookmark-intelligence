import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/plugin.js';
import { parse } from '../errors.js';
import { ITEM_COLUMNS, toItemDto } from '../items/sql.js';

const query = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(1000).default(0),
  archived: z.enum(['true', 'false', 'all']).default('all'),
  status: z.enum(['SAVED', 'EXTRACTING', 'COMPLETED', 'FAILED']).optional(),
  collectionId: z.string().uuid().optional(),
  tagId: z.string().uuid().optional(),
});

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

export async function searchRoutes(app: FastifyInstance) {
  const { pool } = app.deps;
  app.addHook('preHandler', requireAuth);

  app.get('/api/search', async (req) => {
    const user = currentUser(req);
    const q = parse(query, req.query);
    const tokens = (q.q.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8);
    if (tokens.length === 0) return { items: [], hasMore: false };

    const tsq = tokens.map((t) => `${t}:*`).join(' & ');
    const params: unknown[] = [user.id, tsq, tokens, q.q];
    // One ILIKE per token (not ILIKE ALL) so the planner can use the trigram GIN index.
    const likeConds = tokens.map((t) => {
      params.push(`%${escapeLike(t)}%`);
      return `i.search_text ILIKE $${params.length}`;
    });
    const where = [
      'i.user_id = $1',
      `(i.search_vector @@ qq.tsq
        OR (${likeConds.join(' AND ')})
        OR EXISTS (SELECT 1 FROM item_tags itx JOIN tags tx ON tx.id = itx.tag_id
                    WHERE itx.item_id = i.id AND tx.normalized_name = ANY($3::text[])))`,
    ];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.archived !== 'all') add('i.is_archived = ?', q.archived === 'true');
    if (q.status) add('i.status = ?', q.status);
    if (q.collectionId) {
      add('EXISTS (SELECT 1 FROM item_collections ic WHERE ic.item_id = i.id AND ic.collection_id = ?)', q.collectionId);
    }
    if (q.tagId) {
      add('EXISTS (SELECT 1 FROM item_tags itg WHERE itg.item_id = i.id AND itg.tag_id = ?)', q.tagId);
    }
    params.push(q.limit + 1, q.offset);

    const r = await pool.query(
      `SELECT ${ITEM_COLUMNS},
              (ts_rank_cd(i.search_vector, qq.tsq) + word_similarity($4, i.search_text) * 0.5) AS score
         FROM content_items i, to_tsquery('simple', $2) AS qq(tsq)
        WHERE ${where.join(' AND ')}
        ORDER BY score DESC, i.saved_at DESC, i.id DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: r.rows.slice(0, q.limit).map(toItemDto), hasMore: r.rows.length > q.limit };
  });
}
