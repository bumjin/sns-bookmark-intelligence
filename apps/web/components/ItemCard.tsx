'use client';
import Link from 'next/link';
import { fallbackTitle } from '@sbi/schemas/share';
import type { ItemDto } from '@sbi/schemas';

const STATUS_LABEL: Record<string, string> = {
  SAVED: '대기 중',
  EXTRACTING: '분석 중',
  FAILED: '실패',
};

export function ItemCard({ item }: { item: ItemDto }) {
  const title = item.title || fallbackTitle(item.canonicalUrl);
  return (
    <article className="card item" data-testid="item-card">
      <div>
        <div className="row wrap">
          <span className={`badge ${item.sourceType}`}>{item.sourceType}</span>
          {item.status !== 'COMPLETED' && (
            <span className={`badge status-${item.status}`}>{STATUS_LABEL[item.status]}</span>
          )}
          {!item.isRead && <span className="badge">안 읽음</span>}
          {item.authorName && <span className="muted">{item.authorName}</span>}
        </div>
        <h3>
          <Link href={`/items/${item.id}`}>{title}</Link>
        </h3>
        <div className="row wrap">
          {item.tags.map((t) => (
            <span key={t.id} className="tag">#{t.name}</span>
          ))}
        </div>
        <div className="muted" style={{ marginTop: 6 }}>
          {new Date(item.savedAt).toLocaleString()} ·{' '}
          <a href={item.originalUrl} target="_blank" rel="noopener noreferrer">원문 열기</a>
        </div>
      </div>
      {item.thumbnailUrl && (
        <img className="thumb" src={item.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
      )}
    </article>
  );
}
