'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ItemList } from '@/components/ItemList';

function Inbox() {
  const sp = useSearchParams();
  const filters: Record<string, string> = {};
  if (sp.get('tag')) filters.tagId = sp.get('tag')!;
  if (sp.get('read')) filters.read = sp.get('read')!;
  if (sp.get('archived')) filters.archived = sp.get('archived')!;
  const archived = sp.get('archived') === 'true';

  return (
    <div className="stack">
      <form action="/search" role="search" className="row">
        <input name="q" aria-label="Inbox 검색" placeholder="저장한 항목 검색" />
        <button type="submit">검색</button>
      </form>
      <div className="row filters">
        <h2 style={{ margin: 0 }}>{archived ? '보관함' : 'Inbox'}</h2>
        <span className="spacer" />
        <a href="/inbox?read=false">안 읽음</a>
        <a href="/inbox?archived=true">보관함</a>
        <a href="/inbox">전체</a>
      </div>
      <ItemList filters={filters} showSave={!archived} emptyText="저장한 항목이 없어요. 위에 URL을 붙여넣어 보세요." />
    </div>
  );
}

export default function InboxPage() {
  return (
    <Suspense>
      <Inbox />
    </Suspense>
  );
}
