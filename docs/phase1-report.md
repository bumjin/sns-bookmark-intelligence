# Phase 1 작업 기록

검증 일시: 2026-11-28 · 환경: Windows, Node 26, Python 3.13, Docker Desktop

| Task | 주요 변경 파일 | 구현 내용 | 테스트 결과 |
| --- | --- | --- | --- |
| 1 저장소/환경 | `package.json`, `pnpm-workspace.yaml`, `docker-compose.yml`, `.env.example`, `apps/api/src/{app,db,config,server}.ts` | pnpm 모노레포, Compose(pgvector:pg16, 영속 볼륨, healthcheck), `/health` DB ping | `health.test.ts` 통과 |
| 2 마이그레이션 | `database/migrations/*.sql` | 8개 테이블, unique/부분 unique 제약, tsvector 생성 컬럼 + GIN, trigram 인덱스, `sbi_worker` 최소 권한 롤 | up→down→up, 제약 위반 테스트 통과 |
| 3 URL 정규화 | `packages/schemas/src/{url,extract}.ts` | URL 추출, x.com 통일, 추적 파라미터 제거, X/Threads/WEB, SHA-256 | 단위 14개 통과 |
| 4 인증 | `apps/api/src/auth/*`, `routes/auth.ts`, `scripts/reset-password.ts` | Argon2id, 해시 저장 세션 쿠키, 슬라이딩 만료, `ALLOW_SIGNUP`, rate limit | 9개 통과(만료/가입 차단/원문 미저장/429 포함) |
| 5 항목 API | `routes/items.ts`, `items/sql.ts` | 트랜잭션 저장+Job, 3단계 중복 판정(동시성 안전), 커서 페이지네이션, PATCH/DELETE/retry | 13개 통과(동시 5건 저장→1건, 롤백, 타 사용자 404) |
| 6 Worker | `workers/ai-worker/worker/*` | SKIP LOCKED, lease 재획득, 지수 백오프, X oEmbed/Threads/Web 어댑터, SSRF 방어 fetcher | pytest 48개 통과 + 실제 example.com / X oEmbed 확인 |
| 7 Web 골격 | `apps/web/{app,components,lib,middleware.ts}` | 로그인/가입, 가드, 사이드바 레이아웃, `/api` 동일 오리진 프록시 | `next build` 성공, e2e 통과 |
| 8 Inbox/상세 | `components/{ItemList,ItemCard,SaveBar}.tsx`, `items/[id]` | 즉시 카드, 처리 중 폴링, 무한 스크롤, 메모/읽음/보관/평점/재시도 | e2e 통과 |
| 9 컬렉션/태그 | `routes/organize.ts`, collections/tags 화면 | CRUD, 다중 컬렉션, 태그 정규화(NFKC, `#` 제거, 소문자), 자동완성 | 통합 테스트 통과 |
| 10 검색 | `routes/search.ts`, search 화면 | tsvector prefix + trigram ILIKE + 태그, 결합 랭킹, 필터 | 한/영/부분/메모/작성자/태그, 격리, EXPLAIN 인덱스 확인 통과 |
| 11 PWA | `public/{manifest.webmanifest,sw.js,icons}`, `app/share` | GET share target, text 안 URL 추출, 미로그인 복귀 | 단위 + e2e 통과, 실기기는 미검증 |
| 12 E2E/문서/백업 | `e2e/*`, `scripts/{backup,restore}.ps1`, `scripts/smoke.mjs`, `docs/*` | Playwright 6개, Compose 스모크, pg_dump 백업/복구 | e2e 6/6, Compose 스모크 통과, 백업→복구 행 수 일치 |

## 남은 TODO

- `sbi_worker` 롤로 Worker 실제 구동 확인(권한 부여는 마이그레이션에 있으나 LOGIN 활성화 후 미검증)
- 병합된 중복 항목은 기존 항목의 원래 저장 위치에 남음(재공유해도 Inbox 맨 위로 올라오지 않음)

## Android 실기기 테스트 (2026-11-28, Galaxy SM-S942N, Android 17, Chrome 158)

연결: USB + `adb reverse tcp:3000 tcp:3000`. 폰 Chrome이 `localhost`를 보안 컨텍스트로 취급해서 터널 없이 PWA 설치가 됩니다. 스크립트는 `scripts/android/`에 있습니다.

| 시나리오 | 결과 |
| --- | --- |
| PWA 설치, 공유 시트에 "Bookmarks" 표시 | 통과 |
| X 앱 → 공유 → Bookmarks | 통과, 몇 초 뒤 제목/작성자 채워짐 |
| 같은 X 게시물 재공유 | 통과, 기존 항목 반환 |
| Threads 앱 공유 (`/share/` 단축 링크) | 통과, 실제 주소로 교체됨 |
| 같은 Threads 글 재공유 (새 단축 링크) | 통과, 기존 항목에 병합됨 |
| Chrome 페이지 공유 | 통과 (UA 수정 후 GeekNews 403 해결) |
| 로그아웃 상태 공유 → 로그인 → 저장 | 통과 |

테스트에서 발견해 수정한 문제:
1. 모바일 레이아웃 넘침
2. 봇 UA를 쓰는 사이트에서 403
3. Threads 단축 링크가 중복으로 잡히지 않음
4. X 제목 끝에 붙는 `pic.twitter.com` 링크
- CI 파이프라인 미구성(명령은 README 표 참조)
- Phase 2: content_analysis / embeddings / relations, AI job 단계 연결
- 원본 지시서의 Supabase 잔재 정리 및 파일명 변경(승인 필요)
