'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export default function SettingsPage() {
  const [email, setEmail] = useState('');

  useEffect(() => {
    api<{ user: { email: string } }>('/api/auth/me').then((r) => setEmail(r.user.email)).catch(() => {});
  }, []);

  return (
    <div className="stack">
      <h2 style={{ margin: 0 }}>Settings</h2>
      <div className="card stack">
        <div>
          <span className="muted">계정</span>
          <div>{email}</div>
        </div>
        <button
          onClick={async () => {
            await api('/api/auth/logout', { method: 'POST' });
            location.assign('/login');
          }}
        >
          로그아웃
        </button>
      </div>
      <div className="card stack">
        <strong>Android에서 공유하기</strong>
        <p className="muted" style={{ margin: 0 }}>
          HTTPS로 접속한 Chrome에서 이 앱을 “홈 화면에 추가/설치”하면, X·Threads·Chrome의 공유 메뉴에
          “SNS Bookmark Intelligence”가 나타납니다.
        </p>
      </div>
    </div>
  );
}
