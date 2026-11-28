'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { parseShareParams } from '@sbi/schemas/share';
import { api } from '@/lib/api';

type State =
  | { kind: 'saving' }
  | { kind: 'done'; created: boolean }
  | { kind: 'error'; message: string };

function Share() {
  const sp = useSearchParams();
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'saving' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke guard
    started.current = true;
    const { url, title } = parseShareParams(sp);
    if (!url) {
      setState({ kind: 'error', message: '공유된 내용에서 URL을 찾지 못했어요' });
      return;
    }
    api<{ created: boolean }>('/api/items', { method: 'POST', json: { url, title: title ?? undefined } })
      .then((r) => {
        setState({ kind: 'done', created: r.created });
        setTimeout(() => router.replace('/inbox'), 1200);
      })
      .catch((e: Error) => setState({ kind: 'error', message: e.message }));
  }, [sp, router]);

  return (
    <div className="card center stack" role="status">
      {state.kind === 'saving' && <strong>저장 중…</strong>}
      {state.kind === 'done' && (
        <>
          <strong>{state.created ? '저장 완료' : '이미 저장된 항목이에요'}</strong>
          <Link href="/inbox">Inbox로 이동</Link>
        </>
      )}
      {state.kind === 'error' && (
        <>
          <strong className="error">저장하지 못했어요</strong>
          <span>{state.message}</span>
          <Link href="/inbox">Inbox로 이동</Link>
        </>
      )}
    </div>
  );
}

export default function SharePage() {
  return (
    <Suspense>
      <Share />
    </Suspense>
  );
}
