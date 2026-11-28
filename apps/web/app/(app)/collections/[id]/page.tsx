'use client';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ItemList } from '@/components/ItemList';

export default function CollectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ collections: { id: string; name: string }[] }>('/api/collections')
      .then((r) => setName(r.collections.find((c) => c.id === id)?.name ?? ''))
      .catch((e) => setError(e.message));
  }, [id]);

  async function rename() {
    try {
      await api(`/api/collections/${id}`, { method: 'PATCH', json: { name } });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack">
      <div className="row">
        {editing ? (
          <>
            <input aria-label="컬렉션 이름" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="primary" onClick={rename}>저장</button>
          </>
        ) : (
          <>
            <h2 style={{ margin: 0 }}>{name || 'Collection'}</h2>
            <button onClick={() => setEditing(true)}>이름 변경</button>
          </>
        )}
        <span className="spacer" />
        <button
          className="danger"
          onClick={async () => {
            if (!confirm('컬렉션을 삭제할까요? (항목은 유지됩니다)')) return;
            await api(`/api/collections/${id}`, { method: 'DELETE' });
            router.push('/collections');
          }}
        >
          삭제
        </button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <ItemList filters={{ collectionId: id, archived: 'all' }} emptyText="이 컬렉션에 항목이 없어요" />
    </div>
  );
}
