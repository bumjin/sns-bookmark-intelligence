'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';

interface Collection {
  id: string;
  name: string;
  description: string | null;
  itemCount: number;
}

export default function CollectionsPage() {
  const [list, setList] = useState<Collection[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () => api<{ collections: Collection[] }>('/api/collections').then((r) => setList(r.collections)).catch((e) => setError(e.message)),
    [],
  );
  useEffect(() => void load(), [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api('/api/collections', { method: 'POST', json: { name } });
      setName('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="stack">
      <h2 style={{ margin: 0 }}>Collections</h2>
      <form className="row" onSubmit={create}>
        <input aria-label="새 컬렉션 이름" placeholder="새 컬렉션 이름" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary" disabled={!name.trim()} type="submit">만들기</button>
      </form>
      {error && <div className="error" role="alert">{error}</div>}
      {list.map((c) => (
        <Link key={c.id} href={`/collections/${c.id}`} className="card row" style={{ color: 'inherit' }}>
          <strong>{c.name}</strong>
          <span className="spacer" />
          <span className="muted">{c.itemCount}개</span>
        </Link>
      ))}
      {list.length === 0 && <div className="empty">아직 컬렉션이 없어요</div>}
    </div>
  );
}
