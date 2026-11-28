import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { currentUser, requireAuth } from '../auth/plugin.js';
import { withTx } from '../db.js';
import { ApiError, notFound, parse } from '../errors.js';
import { ITEM_COLUMNS, toItemDto } from '../items/sql.js';

const uuid = z.string().uuid();
const collectionBody = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).nullable().optional(),
});
const tagBody = z.object({ name: z.string().max(100) });

export function normalizeTagName(raw: string): { name: string; normalized: string } {
  const name = raw.normalize('NFKC').trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 50) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Tag must be 1-50 characters');
  }
  return { name, normalized: name.toLowerCase() };
}

type Db = Pick<PoolClient, 'query'>;

async function upsertTag(db: Db, userId: string, rawName: string) {
  const { name, normalized } = normalizeTagName(rawName);
  const r = await db.query(
    `INSERT INTO tags (user_id, name, normalized_name) VALUES ($1,$2,$3)
     ON CONFLICT (user_id, normalized_name) DO UPDATE SET normalized_name = EXCLUDED.normalized_name
     RETURNING id, name`,
    [userId, name, normalized],
  );
  return r.rows[0] as { id: string; name: string };
}

async function assertItem(db: Db, userId: string, itemId: string) {
  const r = await db.query('SELECT 1 FROM content_items WHERE id = $1 AND user_id = $2', [itemId, userId]);
  if (r.rowCount === 0) throw notFound('Item');
}

export async function organizeRoutes(app: FastifyInstance) {
  const { pool } = app.deps;
  app.addHook('preHandler', requireAuth);

  // ---- collections ----
  app.get('/api/collections', async (req) => {
    const user = currentUser(req);
    const r = await pool.query(
      `SELECT c.id, c.name, c.description, c.created_at,
              (SELECT count(*)::int FROM item_collections ic WHERE ic.collection_id = c.id) AS item_count
         FROM collections c WHERE c.user_id = $1 ORDER BY lower(c.name)`,
      [user.id],
    );
    return {
      collections: r.rows.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        itemCount: c.item_count,
        createdAt: c.created_at,
      })),
    };
  });

  app.post('/api/collections', async (req, reply) => {
    const user = currentUser(req);
    const b = parse(collectionBody, req.body);
    try {
      const r = await pool.query(
        'INSERT INTO collections (user_id, name, description) VALUES ($1,$2,$3) RETURNING id, name, description',
        [user.id, b.name, b.description ?? null],
      );
      return reply.code(201).send({ collection: { ...r.rows[0], itemCount: 0 } });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ApiError(409, 'DUPLICATE', 'A collection with this name already exists');
      }
      throw e;
    }
  });

  app.patch('/api/collections/:id', async (req) => {
    const user = currentUser(req);
    const id = parse(uuid, (req.params as { id: string }).id);
    const b = parse(collectionBody.partial(), req.body);
    try {
      const r = await pool.query(
        `UPDATE collections SET name = COALESCE($3, name),
                description = CASE WHEN $4::boolean THEN $5 ELSE description END
          WHERE id = $1 AND user_id = $2 RETURNING id, name, description`,
        [id, user.id, b.name ?? null, 'description' in b, b.description ?? null],
      );
      if (r.rowCount === 0) throw notFound('Collection');
      return { collection: r.rows[0] };
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new ApiError(409, 'DUPLICATE', 'A collection with this name already exists');
      }
      throw e;
    }
  });

  app.delete('/api/collections/:id', async (req, reply) => {
    const user = currentUser(req);
    const id = parse(uuid, (req.params as { id: string }).id);
    const r = await pool.query('DELETE FROM collections WHERE id = $1 AND user_id = $2', [id, user.id]);
    if (r.rowCount === 0) throw notFound('Collection');
    return reply.code(204).send();
  });

  const itemCollectionParams = z.object({ id: uuid, collectionId: uuid });

  app.put('/api/items/:id/collections/:collectionId', async (req) => {
    const user = currentUser(req);
    const { id, collectionId } = parse(itemCollectionParams, req.params);
    await withTx(pool, async (db) => {
      await assertItem(db, user.id, id);
      const c = await db.query('SELECT 1 FROM collections WHERE id = $1 AND user_id = $2', [collectionId, user.id]);
      if (c.rowCount === 0) throw notFound('Collection');
      await db.query(
        'INSERT INTO item_collections (item_id, collection_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [id, collectionId],
      );
    });
    return { item: await getItem(user.id, id) };
  });

  app.delete('/api/items/:id/collections/:collectionId', async (req) => {
    const user = currentUser(req);
    const { id, collectionId } = parse(itemCollectionParams, req.params);
    await assertItem(pool, user.id, id);
    await pool.query(
      `DELETE FROM item_collections ic USING collections c
        WHERE ic.item_id = $1 AND ic.collection_id = $2 AND c.id = ic.collection_id AND c.user_id = $3`,
      [id, collectionId, user.id],
    );
    return { item: await getItem(user.id, id) };
  });

  // ---- tags ----
  app.get('/api/tags', async (req) => {
    const user = currentUser(req);
    const q = parse(z.object({ q: z.string().max(50).optional() }), req.query).q;
    const params: unknown[] = [user.id];
    let filter = '';
    if (q) {
      params.push(`${q.normalize('NFKC').toLowerCase().replace(/[%_\\]/g, '\\$&')}%`);
      filter = `AND t.normalized_name LIKE $2`;
    }
    const r = await pool.query(
      `SELECT t.id, t.name, (SELECT count(*)::int FROM item_tags it WHERE it.tag_id = t.id) AS item_count
         FROM tags t WHERE t.user_id = $1 ${filter} ORDER BY t.normalized_name LIMIT 200`,
      params,
    );
    return { tags: r.rows.map((t) => ({ id: t.id, name: t.name, itemCount: t.item_count })) };
  });

  app.post('/api/tags', async (req, reply) => {
    const user = currentUser(req);
    const b = parse(tagBody, req.body);
    const tag = await upsertTag(pool, user.id, b.name);
    return reply.code(201).send({ tag });
  });

  app.delete('/api/tags/:id', async (req, reply) => {
    const user = currentUser(req);
    const id = parse(uuid, (req.params as { id: string }).id);
    const r = await pool.query('DELETE FROM tags WHERE id = $1 AND user_id = $2', [id, user.id]);
    if (r.rowCount === 0) throw notFound('Tag');
    return reply.code(204).send();
  });

  app.post('/api/items/:id/tags', async (req) => {
    const user = currentUser(req);
    const id = parse(uuid, (req.params as { id: string }).id);
    const b = parse(tagBody, req.body);
    await withTx(pool, async (db) => {
      await assertItem(db, user.id, id);
      const tag = await upsertTag(db, user.id, b.name);
      await db.query(
        `INSERT INTO item_tags (item_id, tag_id, source) VALUES ($1,$2,'USER')
         ON CONFLICT (item_id, tag_id) DO UPDATE SET source = 'USER', confidence = NULL`,
        [id, tag.id],
      );
    });
    return { item: await getItem(user.id, id) };
  });

  app.delete('/api/items/:id/tags/:tagId', async (req) => {
    const user = currentUser(req);
    const { id, tagId } = parse(z.object({ id: uuid, tagId: uuid }), req.params);
    await assertItem(pool, user.id, id);
    await pool.query(
      `DELETE FROM item_tags it USING tags t
        WHERE it.item_id = $1 AND it.tag_id = $2 AND t.id = it.tag_id AND t.user_id = $3`,
      [id, tagId, user.id],
    );
    return { item: await getItem(user.id, id) };
  });

  async function getItem(userId: string, id: string) {
    const r = await pool.query(`SELECT ${ITEM_COLUMNS} FROM content_items i WHERE i.id = $1 AND i.user_id = $2`, [
      id,
      userId,
    ]);
    return toItemDto(r.rows[0]);
  }
}
