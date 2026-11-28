# SNS Bookmark Intelligence (Phase 1 MVP)

X / Threads / 웹 URL을 저장하고 Inbox, 컬렉션, 태그, 검색으로 관리하는 개인용 지식 저장소입니다.
저장 API는 즉시 응답하고, Python Worker가 비동기로 제목·작성자·썸네일을 수집합니다.

- Web: Next.js 15 (App Router, PWA + Web Share Target)
- API: Fastify 5 + TypeScript, node-pg (raw SQL), zod
- DB: PostgreSQL 16 + pgvector (`pgvector/pgvector:pg16`), node-pg-migrate (SQL migrations)
- Worker: Python 3.13, psycopg 3, httpx (SSRF-safe fetcher)

문서: [architecture](docs/architecture.md) · [database](docs/database.md) · [operations](docs/operations.md) · [android share](docs/android-share.md) · [작업 기록](docs/phase1-report.md)

## 빠른 시작 (Docker Compose)

```powershell
Copy-Item .env.example .env      # POSTGRES_PASSWORD, DATABASE_URL 비밀번호를 바꾸세요
docker compose up -d --build     # postgres, api(시작 시 migration 자동 적용), web, ai-worker
```

- Web: http://localhost:3000 → 회원가입 후 `.env`에서 `ALLOW_SIGNUP=false`로 바꾸고 `docker compose up -d api`
- API health: http://localhost:4000/health → `{"status":"ok","db":"ok"}`
- 전체 흐름 점검: `node scripts/smoke.mjs http://localhost:3000`

## 로컬 개발

```powershell
pnpm install
docker compose up -d postgres
pnpm db:migrate                   # .env의 DATABASE_URL에 적용
pnpm dev:api                      # :4000
pnpm dev:web                      # :3000 (/api/* 는 API로 프록시)

cd workers/ai-worker
python -m venv .venv; .\.venv\Scripts\pip install -r requirements-dev.txt
.\.venv\Scripts\python -m worker.main
```

## 테스트

| 명령 | 내용 | 필요 조건 |
| --- | --- | --- |
| `pnpm test` | URL 정규화 단위 + API 통합 테스트 (37) | Postgres (`sbi_test` DB 자동 생성/마이그레이션) |
| `cd workers/ai-worker; .\.venv\Scripts\python -m pytest -q` | SSRF, 파서, Job 큐 (48) | Postgres, `pnpm db:migrate:test` 1회 |
| `pnpm e2e` | Playwright: 가입→저장→Worker→태그/컬렉션→검색→Share Target | Postgres, worker venv, 인터넷 |
| `pnpm lint` | ESLint | - |

## 비밀번호 재설정 (단일 사용자)

```powershell
pnpm user:reset-password -- me@example.com   # 새 비밀번호 입력, 기존 세션 모두 폐기
```
