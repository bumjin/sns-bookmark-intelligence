'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Tag {
  id: string;
  name: string;
  itemCount: number;
}

export default function TagsPage() {
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ tags: Tag[] }>('/api/tags').then((r) => setTags(r.tags)).catch((e) => setError(e.message));
  }, []);

  return (
    <div className="stack">
      <h2 style={{ margin: 0 }}>Tags</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="row wrap">
        {tags?.map((t) => (
          <Link key={t.id} href={`/inbox?tag=${t.id}&archived=all`} className="tag">
            #{t.name} <span className="muted">{t.itemCount}</span>
          </Link>
        ))}
      </div>
      {tags && tags.length === 0 && <div className="empty">항목 상세에서 태그를 추가해 보세요</div>}
    </div>
  );
}
