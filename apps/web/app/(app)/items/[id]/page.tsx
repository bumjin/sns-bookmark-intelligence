'use client';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { fallbackTitle } from '@sbi/schemas/share';
import type { ItemDto } from '@sbi/schemas';
import { api } from '@/lib/api';

interface Collection {
  id: string;
  name: string;
}

export default function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [item, setItem] = useState<ItemDto | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [memo, setMemo] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [memoSaved, setMemoSaved] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ item: ItemDto }>(`/api/items/${id}`);
      setItem(r.item);
      return r.item;
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    void refresh().then((i) => i && setMemo(i.memo ?? ''));
    api<{ collections: Collection[] }>('/api/collections').then((r) => setCollections(r.collections)).catch(() => {});
  }, [refresh]);

  useEffect(() => {
    if (!item || (item.status !== 'SAVED' && item.status !== 'EXTRACTING')) return;
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [item, refresh]);

  useEffect(() => {
    const q = tagInput.trim().replace(/^#/, '');
    if (!q) return setSuggestions([]);
    const t = setTimeout(() => {
      api<{ tags: { name: string }[] }>(`/api/tags?q=${encodeURIComponent(q)}`)
        .then((r) => setSuggestions(r.tags.map((x) => x.name)))
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [tagInput]);

  async function run(fn: () => Promise<{ item: ItemDto } | void>) {
    setError(null);
    try {
      const r = await fn();
      if (r && 'item' in r) setItem(r.item);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const patch = (json: object) => run(() => api<{ item: ItemDto }>(`/api/items/${id}`, { method: 'PATCH', json }));

  async function saveMemo(e: FormEvent) {
    e.preventDefault();
    await patch({ memo });
    setMemoSaved(true);
    setTimeout(() => setMemoSaved(false), 2000);
  }

  async function addTag(e: FormEvent) {
    e.preventDefault();
    if (!tagInput.trim()) return;
    await run(() => api<{ item: ItemDto }>(`/api/items/${id}/tags`, { method: 'POST', json: { name: tagInput } }));
    setTagInput('');
  }

  if (!item) return error ? <div className="error" role="alert">{error}</div> : <div className="muted">불러오는 중…</div>;

  const title = item.title || fallbackTitle(item.canonicalUrl);
  return (
    <div className="stack">
      <div className="row">
        <button onClick={() => router.back()}>← 뒤로</button>
        <span className="spacer" />
        <button
          className="danger"
          onClick={async () => {
            if (!confirm('이 항목을 삭제할까요?')) return;
            await run(() => api(`/api/items/${id}`, { method: 'DELETE' }));
            router.push('/inbox');
          }}
        >
          삭제
        </button>
      </div>

      <section className="card stack">
        <div className="row wrap">
          <span className={`badge ${item.sourceType}`}>{item.sourceType}</span>
          <span className={`badge status-${item.status}`}>{item.status}</span>
          {item.authorName &&
            (item.authorUrl ? (
              <a href={item.authorUrl} target="_blank" rel="noopener noreferrer">{item.authorName}</a>
            ) : (
              <span className="muted">{item.authorName}</span>
            ))}
        </div>
        <h2 style={{ margin: 0, wordBreak: 'break-word' }}>{title}</h2>
        <a href={item.originalUrl} target="_blank" rel="noopener noreferrer">원문 열기 ↗</a>
        {item.status === 'FAILED' && (
          <div className="row">
            <span className="error">{item.errorMessage ?? '메타데이터 수집에 실패했어요'}</span>
            <button onClick={() => run(() => api<{ item: ItemDto }>(`/api/items/${id}/retry`, { method: 'POST' }))}>
              다시 시도
            </button>
          </div>
        )}
        <div className="row wrap">
          <button onClick={() => patch({ isRead: !item.isRead })}>{item.isRead ? '안 읽음으로 표시' : '읽음으로 표시'}</button>
          <button onClick={() => patch({ isArchived: !item.isArchived })}>{item.isArchived ? '보관 해제' : '보관'}</button>
          <label className="row">
            <span className="muted">평점</span>
            <select
              aria-label="평점"
              style={{ width: 80 }}
              value={item.rating ?? ''}
              onChange={(e) => patch({ rating: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">-</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>{'★'.repeat(n)}</option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="card stack">
        <strong>태그</strong>
        <div className="row wrap">
          {item.tags.map((t) => (
            <span key={t.id} className="tag">
              #{t.name}
              <button
                aria-label={`${t.name} 태그 제거`}
                onClick={() => run(() => api<{ item: ItemDto }>(`/api/items/${id}/tags/${t.id}`, { method: 'DELETE' }))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <form className="row" onSubmit={addTag}>
          <input aria-label="태그 추가" list="tag-suggestions" placeholder="태그 입력 후 Enter" value={tagInput} onChange={(e) => setTagInput(e.target.value)} />
          <datalist id="tag-suggestions">
            {suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
          <button type="submit">추가</button>
        </form>
      </section>

      <section className="card stack">
        <strong>컬렉션</strong>
        {collections.length === 0 && <span className="muted">컬렉션이 없어요. Collections 메뉴에서 만들 수 있어요.</span>}
        {collections.map((c) => {
          const checked = item.collectionIds.includes(c.id);
          return (
            <label key={c.id} className="row">
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                checked={checked}
                onChange={() =>
                  run(() =>
                    api<{ item: ItemDto }>(`/api/items/${id}/collections/${c.id}`, { method: checked ? 'DELETE' : 'PUT' }),
                  )
                }
              />
              {c.name}
            </label>
          );
        })}
      </section>

      <form className="card stack" onSubmit={saveMemo}>
        <strong>내 메모</strong>
        <textarea aria-label="메모" value={memo} onChange={(e) => setMemo(e.target.value)} />
        <div className="row">
          <button className="primary" type="submit">메모 저장</button>
          {memoSaved && <span className="muted" role="status">저장됨</span>}
        </div>
      </form>

      {error && <div className="error" role="alert">{error}</div>}
    </div>
  );
}
