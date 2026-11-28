'use client';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ItemDto } from '@sbi/schemas';
import { api } from '@/lib/api';
import { ItemCard } from '@/components/ItemCard';

const PAGE = 20;

function Search() {
  const sp = useSearchParams();
  const router = useRouter();
  const q = sp.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [items, setItems] = useState<ItemDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(offset: number) {
    try {
      const r = await api<{ items: ItemDto[]; hasMore: boolean }>(
        `/api/search?q=${encodeURIComponent(q)}&limit=${PAGE}&offset=${offset}`,
      );
      setItems((prev) => (offset ? [...prev, ...r.items] : r.items));
      setHasMore(r.hasMore);
      setSearched(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    setInput(q);
    setItems([]);
    setSearched(false);
    setError(null);
    if (q.trim()) void run(0);
  }, [q]);

  function submit(e: FormEvent) {
    e.preventDefault();
    router.push(`/search?q=${encodeURIComponent(input)}`);
  }

  return (
    <div className="stack">
      <h2 style={{ margin: 0 }}>Search</h2>
      <form className="row" onSubmit={submit} role="search">
        <input aria-label="검색어" placeholder="제목, 작성자, 본문, 메모, 태그" value={input} onChange={(e) => setInput(e.target.value)} autoFocus />
        <button className="primary" type="submit">검색</button>
      </form>
      {error && <div className="error" role="alert">{error}</div>}
      {items.map((i) => <ItemCard key={i.id} item={i} />)}
      {searched && items.length === 0 && <div className="empty">검색 결과가 없어요</div>}
      {hasMore && <button onClick={() => run(items.length)}>더 보기</button>}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense>
      <Search />
    </Suspense>
  );
}
