'use client';
import { useState, type FormEvent } from 'react';
import type { ItemDto } from '@sbi/schemas';
import { api } from '@/lib/api';

export function SaveBar({ onSaved }: { onSaved: (item: ItemDto, created: boolean) => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ created: boolean; item: ItemDto }>('/api/items', {
        method: 'POST',
        json: { text: value.trim() },
      });
      onSaved(r.item, r.created);
      setValue('');
      setMsg({ text: r.created ? '저장했어요' : '이미 저장된 항목이에요' });
    } catch (err) {
      setMsg({ text: (err as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div className="row">
        <input
          aria-label="저장할 URL"
          placeholder="X / Threads / 웹 URL을 붙여넣으세요"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className="primary" disabled={busy || !value.trim()} type="submit">저장</button>
      </div>
      {msg && <div className={msg.error ? 'error' : 'muted'} role="status">{msg.text}</div>}
    </form>
  );
}
