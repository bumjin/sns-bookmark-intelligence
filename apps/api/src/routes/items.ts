import { extractUrl, InvalidUrlError, normalizeUrl } from '@sbi/schemas';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/plugin.js';
import { withTx } from '../db.js';
import { ApiError, notFound, parse } from '../errors.js';
import { decodeCursor, encodeCursor, ITEM_COLUMNS, toItemDto } from '../items/sql.js';

const idParam = z.object({ id: z.string().uuid() });

const createBody = z
  .object({
    url: z.string().max(4000).optional(),
    text: z.string().max(10000).optional(),
    title: z.string().trim().max(500).optional(),
  })
  .refine((b) => b.url || b.text, 'url or text is required');

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(200).optional(),
  order: z.enum(['desc', 'asc']).default('desc'),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  read: z.enum(['true', 'false']).optional(),
  status: z.enum(['SAVED', 'EXTRACTING', 'COMPLETED', 'FAILED']).optional(),
  collectionId: z.string().uuid().optional(),
  tagId: z.string().uuid().optional(),
});

const patchBody = z
  .object({
    memo: z.string().max(20000).nullable(),
    isRead: z.boolean(),
    isArchived: z.boolean(),
    rating: z.number().int().min(1).max(5).nullable(),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'No fields to update');

async function fetchItem(db: Pick<PoolClient, 'query'>, userId: string, id: string) {
  const r = await db.query(`SELECT ${ITEM_COLUMNS} FROM content_items i WHERE i.id = $1 AND i.user_id = $2`, [
    id,
    userId,
  ]);
  return r.rows[0] ? toItemDto(r.rows[0]) : null;
}

export async function itemRoutes(app: FastifyInstance) {
  const { pool } = app.deps;
  app.addHook('preHandler', requireAuth);

  app.post('/api/items', async (req, reply) => {
    const user = currentUser(req);
    const body = parse(createBody, req.body);
    const url = extractUrl(body.url, body.text);
    if (!url) throw new ApiError(400, 'INVALID_URL', 'No URL found in input');
    let n;
    try {
      n = normalizeUrl(url);
    } catch (e) {
      if (e instanceof InvalidUrlError) throw new ApiError(400, 'INVALID_URL', e.message);
      throw e;
    }

    const result = await withTx(pool, async (db) => {
      const findExisting = async () => {
        const r = await db.query(
          `SELECT id FROM content_items WHERE user_id = $1 AND (
             canonical_url = $2
             OR metadata->'aliases' ? $2  -- short links the worker resolved (e.g. Threads /share/)
             OR ($3::text IS NOT NULL AND source_type = $4 AND source_id = $3)
             OR content_hash = $5)
           LIMIT 1`,
          [user.id, n.canonicalUrl, n.sourceId, n.sourceType, n.contentHash],
        );
        return r.rows[0]?.id as string | undefined;
      };

      const existing = await findExisting();
      if (existing) return { id: existing, created: false };

      // Savepoint so a concurrent duplicate insert doesn't abort the transaction.
      await db.query('SAVEPOINT ins');
      try {
        const ins = await db.query(
          `INSERT INTO content_items
             (user_id, source_type, source_id, original_url, canonical_url, title, content_hash)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [
            user.id,
            n.sourceType,
            n.sourceId,
            n.originalUrl,
            n.canonicalUrl,
            body.title || null,
            n.contentHash,
          ],
        );
        const id = ins.rows[0].id as string;
        await db.query(
          `INSERT INTO processing_jobs (content_item_id, job_type) VALUES ($1, 'EXTRACT_CONTENT')`,
          [id],
        );
        await db.query('RELEASE SAVEPOINT ins');
        return { id, created: true };
      } catch (e) {
        if ((e as { code?: string }).code !== '23505') throw e;
        await db.query('ROLLBACK TO SAVEPOINT ins');
        const again = await findExisting();
        if (!again) throw e;
        return { id: again, created: false };
      }
    });

    const item = await fetchItem(pool, user.id, result.id);
    return reply.code(result.created ? 201 : 200).send({ created: result.created, item });
  });

  app.get('/api/items', async (req) => {
    const user = currentUser(req);
    const q = parse(listQuery, req.query);
    const params: unknown[] = [user.id];
    const where = ['i.user_id = $1'];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };

    if (q.archived !== 'all') add('i.is_archived = ?', q.archived === 'true');
    if (q.read) add('i.is_read = ?', q.read === 'true');
    if (q.status) add('i.status = ?', q.status);
    if (q.collectionId) {
      add('EXISTS (SELECT 1 FROM item_collections ic WHERE ic.item_id = i.id AND ic.collection_id = ?)', q.collectionId);
    }
    if (q.tagId) {
      add('EXISTS (SELECT 1 FROM item_tags itg WHERE itg.item_id = i.id AND itg.tag_id = ?)', q.tagId);
    }
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      if (!c) throw new ApiError(400, 'INVALID_CURSOR', 'Invalid cursor');
      params.push(c.savedAt, c.id);
      const op = q.order === 'desc' ? '<' : '>';
      where.push(`(i.saved_at, i.id) ${op} ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);
    const dir = q.order === 'desc' ? 'DESC' : 'ASC';
    const r = await pool.query(
      `SELECT ${ITEM_COLUMNS} FROM content_items i
        WHERE ${where.join(' AND ')}
        ORDER BY i.saved_at ${dir}, i.id ${dir}
        LIMIT $${params.length}`,
      params,
    );
    const rows = r.rows.slice(0, q.limit);
    const last = rows[rows.length - 1];
    return {
      items: rows.map(toItemDto),
      nextCursor:
        r.rows.length > q.limit && last ? encodeCursor(last.saved_at_cursor, last.id) : null,
    };
  });

  app.get('/api/items/:id', async (req) => {
    const user = currentUser(req);
    const { id } = parse(idParam, req.params);
    const item = await fetchItem(pool, user.id, id);
    if (!item) throw notFound('Item');
    return { item };
  });

  app.patch('/api/items/:id', async (req) => {
    const user = currentUser(req);
    const { id } = parse(idParam, req.params);
    const b = parse(patchBody, req.body);
    const sets: string[] = [];
    const params: unknown[] = [id, user.id];
    const set = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if ('memo' in b) set('memo', b.memo === '' ? null : b.memo);
    if ('isArchived' in b) set('is_archived', b.isArchived);
    if ('rating' in b) set('rating', b.rating);
    if ('isRead' in b) {
      set('is_read', b.isRead);
      sets.push(b.isRead ? 'read_at = COALESCE(read_at, now())' : 'read_at = NULL');
    }
    const r = await pool.query(
      `UPDATE content_items SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING id`,
      params,
    );
    if (r.rowCount === 0) throw notFound('Item');
    return { item: await fetchItem(pool, user.id, id) };
  });

  app.delete('/api/items/:id', async (req, reply) => {
    const user = currentUser(req);
    const { id } = parse(idParam, req.params);
    const r = await pool.query('DELETE FROM content_items WHERE id = $1 AND user_id = $2', [
      id,
      user.id,
    ]);
    if (r.rowCount === 0) throw notFound('Item');
    return reply.code(204).send();
  });

  app.post('/api/items/:id/retry', async (req) => {
    const user = currentUser(req);
    const { id } = parse(idParam, req.params);
    await withTx(pool, async (db) => {
      const r = await db.query(
        `UPDATE content_items SET status = 'SAVED', error_message = NULL
          WHERE id = $1 AND user_id = $2 RETURNING id`,
        [id, user.id],
      );
      if (r.rowCount === 0) throw notFound('Item');
      await db.query(
        `INSERT INTO processing_jobs (content_item_id, job_type) VALUES ($1, 'EXTRACT_CONTENT')
         ON CONFLICT (content_item_id, job_type) WHERE status IN ('PENDING','RUNNING','RETRY')
         DO NOTHING`,
        [id],
      );
    });
    return { item: await fetchItem(pool, user.id, id) };
  });
}
