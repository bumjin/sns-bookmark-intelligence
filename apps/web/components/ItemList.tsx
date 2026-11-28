'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ItemDto } from '@sbi/schemas';
import { api, ApiClientError } from '@/lib/api';
import { ItemCard } from './ItemCard';
import { SaveBar } from './SaveBar';

interface Props {
  filters?: Record<string, string>;
  showSave?: boolean;
  emptyText?: string;
}

const PENDING = new Set(['SAVED', 'EXTRACTING']);

export function ItemList({ filters = {}, showSave = false, emptyText = '항목이 없어요' }: Props) {
  const [items, setItems] = useState<ItemDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const filterKey = JSON.stringify(filters);
  const generation = useRef(0);

  const load = useCallback(
    async (after: string | null) => {
      const gen = generation.current;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ ...(JSON.parse(filterKey) as Record<string, string>), limit: '20' });
        if (after) qs.set('cursor', after);
        const r = await api<{ items: ItemDto[]; nextCursor: string | null }>(`/api/items?${qs}`);
        if (gen !== generation.current) return;
        setItems((prev) => (after ? [...prev, ...r.items.filter((n) => !prev.some((p) => p.id === n.id))] : r.items));
        setCursor(r.nextCursor);
        setLoaded(true);
      } catch (e) {
        if (gen === generation.current) setError((e as Error).message);
      } finally {
        if (gen === generation.current) setLoading(false);
      }
    },
    [filterKey],
  );

  useEffect(() => {
    generation.current += 1;
    setItems([]);
    setCursor(null);
    setLoaded(false);
    void load(null);
  }, [load]);

  // infinite scroll
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && !loading) void load(cursor);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, loading, load]);

  // poll items that are still being processed
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    const t = setInterval(async () => {
      const pending = itemsRef.current.filter((i) => PENDING.has(i.status));
      if (pending.length === 0) return;
      const gone = new Set<string>();
      const updated = await Promise.all(
        pending.map((p) =>
          api<{ item: ItemDto }>(`/api/items/${p.id}`)
            .then((r) => r.item)
            .catch((e) => {
              // 404: the worker merged this item into an existing duplicate.
              if (e instanceof ApiClientError && e.status === 404) gone.add(p.id);
              return null;
            }),
        ),
      );
      setItems((prev) =>
        prev.filter((i) => !gone.has(i.id)).map((i) => updated.find((u) => u && u.id === i.id) ?? i),
      );
    }, 3000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="stack">
      {showSave && (
        <SaveBar
          onSaved={(item, created) =>
            setItems((prev) => (created ? [item, ...prev.filter((p) => p.id !== item.id)] : prev))
          }
        />
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {items.map((i) => (
        <ItemCard key={i.id} item={i} />
      ))}
      {loaded && items.length === 0 && !error && <div className="empty">{emptyText}</div>}
      {loading && <div className="muted">불러오는 중…</div>}
      <div ref={sentinel} style={{ height: 1 }} />
    </div>
  );
}
