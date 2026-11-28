# SNS Bookmark Intelligence — PostgreSQL 자체 구축 개발 지시서

## 1. 프로젝트 목표

X(Twitter), Threads 및 일반 웹에서 사용자가 저장한 글/링크를 하나의 개인 지식 저장소로 모아 관리한다.

핵심 흐름:

```text
저장
  ↓
내용 분석
  ↓
자동 분류
  ↓
요약
  ↓
관련 자료 연결
  ↓
검색 / 탐색 / 재활용
```

단순 Bookmark Manager가 아니라, 저장한 자료를 AI가 분석하고 서로 연결하는 **개인 Knowledge Engine**을 목표로 한다.

---

## 2. 핵심 개발 원칙

### 2.1 Backend 구성

Supabase, Firebase 등 Backend-as-a-Service는 사용하지 않는다. PostgreSQL을 직접 설치·운영하고, 애플리케이션 서버가 PostgreSQL에 연결하는 자체 구축형 구조로 개발한다.

Spring Boot는 사용하지 않는다.

권장 기본 스택:

- Web: Next.js + TypeScript
- API: Fastify + TypeScript
- Database: PostgreSQL
- Vector Search: pgvector extension
- AI Worker: Python
- Job Queue: PostgreSQL 기반 `processing_jobs` 테이블과 `FOR UPDATE SKIP LOCKED`
- Authentication: API에서 세션/JWT를 관리하는 자체 인증 모듈 또는 PostgreSQL을 지원하는 인증 라이브러리
- File Storage: 초기에는 URL/메타데이터 중심. 파일 보관이 필요해지면 로컬 볼륨 또는 S3 호환 스토리지(MinIO 등)를 별도 추가

```text
Web / Mobile
      │
      ▼
 Next.js Web / Android App
      │
      ▼
 Fastify API
      │
      ├─────────────── PostgreSQL
      │                  ├── 사용자/권한
      │                  ├── 콘텐츠/컬렉션/태그
      │                  ├── AI 분석 결과
      │                  ├── processing_jobs
      │                  └── pgvector
      │
      └─────────────── AI Worker (Python)
                         ├── Content Extraction
                         ├── Summary / Classification
                         ├── Embedding
                         └── Related Content
```

PostgreSQL은 데이터 저장, 트랜잭션, 전문 검색, 작업 큐 및 벡터 검색을 담당한다. Supabase 전용 기능(PostgREST, Supabase Auth, Supabase Storage, Edge Functions)에 의존하지 않는다.

### 2.2 AI 처리

AI 처리는 API 요청과 분리된 Worker 구조로 설계한다. 저장 API는 콘텐츠와 작업 레코드를 트랜잭션으로 기록한 뒤 즉시 응답한다.

```text
Fastify API
    │
    ├── PostgreSQL: content_items 저장
    └── PostgreSQL: processing_jobs 등록
                         │
                         ▼
                  Python AI Worker
                         │
              ┌──────────┼──────────┐
              ▼          ▼          ▼
             LLM      Embedding   Extractor
```

Worker는 PostgreSQL에서 `FOR UPDATE SKIP LOCKED`를 사용해 작업을 안전하게 가져간다. 초기에는 Redis, RabbitMQ, Kafka를 추가하지 않는다. 처리량이나 운영 요구가 커지면 별도 Queue 도입을 검토한다.

AI Worker는 Python을 우선 사용하되, AI Provider는 특정 업체에 강하게 종속되지 않도록 Adapter 구조로 만든다.

예:

```text
LLMProvider
 ├── OpenAI
 ├── Anthropic
 └── Google
```

---

# 3. 지원 플랫폼

초기:

- X / Twitter
- Threads
- 일반 Web URL

향후 확장:

- YouTube
- GitHub
- Reddit
- 뉴스
- 블로그
- 기타 URL 기반 콘텐츠

플랫폼별 수집 로직을 Backend 핵심 로직과 분리한다.

```text
ContentSource
 ├── XSource
 ├── ThreadsSource
 ├── WebSource
 ├── YouTubeSource
 └── GitHubSource
```

공식 API가 제공하지 않는 개인 Saved/Bookmark 목록을 무리하게 직접 수집하는 구조를 기본 전제로 하지 않는다.

초기 저장 방식은 OS Share 기능을 우선한다.

```text
X
 └── Share
      ↓
   SNS Bookmark Intelligence

Threads
 └── Share
      ↓
   SNS Bookmark Intelligence

Chrome
 └── Share
      ↓
   SNS Bookmark Intelligence
```

---

# 4. 전체 아키텍처

```text
                    ┌─────────────────────┐
                    │      Web App        │
                    │    Next.js/React    │
                    └──────────┬──────────┘
                               │
                    ┌──────────▼──────────┐
                    │    Mobile App       │
                    │ Android / iOS       │
                    │ Share Target        │
                    └──────────┬──────────┘
                               │
                               ▼
                     ┌──────────────────┐
                     │     Supabase     │
                     │                  │
                     │ Auth             │
                     │ PostgreSQL       │
                     │ pgvector         │
                     │ Storage          │
                     │ RLS              │
                     └────────┬─────────┘
                              │
                     Processing Jobs
                              │
                              ▼
                     ┌──────────────────┐
                     │    AI Worker     │
                     │                  │
                     │ Content Extract  │
                     │ Summary          │
                     │ Classification   │
                     │ Tagging          │
                     │ Embedding        │
                     │ Relation         │
                     └────────┬─────────┘
                              │
                    ┌─────────┴─────────┐
                    ▼                   ▼
                 LLM API          Embedding API
```

---

# 5. 핵심 사용자 흐름

## 5.1 저장

사용자가 X/Threads/브라우저에서 공유한다.

```text
사용자
 ↓
공유
 ↓
앱 선택
 ↓
URL 전달
 ↓
Supabase 저장
 ↓
즉시 "저장 완료"
```

사용자는 AI 분석이 끝날 때까지 기다리지 않는다.

저장 직후:

```text
status = SAVED
```

이후 비동기 분석:

```text
SAVED
 ↓
EXTRACTING
 ↓
ANALYZING
 ↓
EMBEDDING
 ↓
RELATED
 ↓
COMPLETED
```

---

# 6. 데이터 모델

다음 테이블을 기본으로 설계한다.

## users

자체 사용자 테이블을 사용한다. 비밀번호는 안전한 password hashing(Argon2id 권장)으로 저장하고, 세션 또는 JWT를 구현한다. 인증 토큰·세션의 만료, 갱신, 로그아웃 및 비밀번호 재설정 흐름을 구현한다. 비밀번호 원문은 절대 저장하지 않는다.

```text
profiles
- id
- display_name
- avatar_url
- created_at
- updated_at
```

---

## content_items

플랫폼 원본 콘텐츠.

```text
content_items
- id UUID PK
- user_id UUID
- source_type
- source_id
- original_url
- canonical_url
- title
- author_name
- author_url
- published_at
- raw_text
- language
- thumbnail_url
- content_hash
- metadata JSONB
- status
- created_at
- updated_at
```

source_type 예:

```text
X
THREADS
WEB
YOUTUBE
GITHUB
OTHER
```

---

## user_items

사용자의 개인적인 상태와 메모.

원본 콘텐츠와 사용자 상태를 분리한다.

```text
user_items
- id UUID PK
- user_id UUID
- content_item_id UUID
- memo
- is_read
- is_archived
- rating
- saved_at
- read_at
- created_at
- updated_at
```

---

## collections

```text
collections
- id UUID PK
- user_id UUID
- name
- description
- created_at
- updated_at
```

예:

```text
AI
AI Agent
Claude
MCP
개발
읽을거리
```

---

## item_collections

```text
item_collections
- item_id
- collection_id
```

---

## tags

```text
tags
- id UUID PK
- user_id UUID
- name
- normalized_name
- created_at
```

---

## item_tags

```text
item_tags
- item_id
- tag_id
- source
- confidence
- created_at
```

source:

```text
USER
AI
```

---

# 7. AI 분석 데이터

## content_analysis

```text
content_analysis
- id UUID PK
- content_item_id UUID
- summary
- short_summary
- topics JSONB
- keywords JSONB
- entities JSONB
- sentiment
- importance_score
- model
- prompt_version
- created_at
- updated_at
```

AI 결과는 원문 데이터와 분리한다.

LLM을 변경해도 원본 콘텐츠를 다시 저장할 필요가 없어야 한다.

---

# 8. Embedding

pgvector를 사용한다.

```text
content_embeddings
- id UUID PK
- content_item_id UUID
- chunk_index
- content_text
- embedding vector
- model
- created_at
```

처음에는 콘텐츠 전체를 하나의 embedding으로 처리해도 된다.

긴 문서나 긴 게시물 지원이 필요해지면 chunk 단위로 확장한다.

---

# 9. 관련 자료 연결

## content_relations

```text
content_relations
- id UUID PK
- from_content_id UUID
- to_content_id UUID
- relation_type
- score
- reason
- created_at
```

relation_type 예:

```text
SIMILAR
RELATED
SAME_TOPIC
SAME_AUTHOR
SAME_ENTITY
FOLLOW_UP
```

예:

```text
Claude Code
   │
   ├── related → MCP 소개
   ├── related → MCP 구현 예제
   └── related → Claude Code 보안 글
```

---

# 10. AI Processing Job

비동기 처리를 위한 Job 테이블을 둔다.

```text
processing_jobs
- id UUID PK
- content_item_id UUID
- job_type
- status
- priority
- retry_count
- error_message
- started_at
- completed_at
- created_at
- updated_at
```

job_type:

```text
EXTRACT_CONTENT
GENERATE_SUMMARY
CLASSIFY
GENERATE_TAGS
GENERATE_EMBEDDING
FIND_RELATIONS
```

status:

```text
PENDING
RUNNING
COMPLETED
FAILED
RETRY
```

Worker는 idempotent하게 구현한다.

같은 Job이 두 번 실행되어도 데이터가 망가지지 않아야 한다.

---

# 11. AI Pipeline

콘텐츠 하나가 저장되면 다음 Pipeline을 실행한다.

```text
                Content Saved
                     │
                     ▼
             Content Extraction
                     │
                     ▼
                Language Detect
                     │
                     ▼
              AI Classification
                     │
            ┌────────┴────────┐
            ▼                 ▼
         Summary             Tags
            │                 │
            └────────┬────────┘
                     ▼
                 Embedding
                     │
                     ▼
              Related Search
                     │
                     ▼
                  Complete
```

각 단계를 독립적인 Job으로 처리한다.

---

# 12. AI Prompt 설계

AI 결과는 가능한 한 JSON Schema 기반 Structured Output으로 받는다.

예:

```json
{
  "summary": "Claude Code에서 MCP 서버를 연결하는 방법을 설명한다.",
  "topics": [
    "AI Agent",
    "MCP",
    "Claude Code"
  ],
  "keywords": [
    "MCP",
    "Claude Code",
    "AI Agent"
  ],
  "importance_score": 0.82
}
```

Prompt는 코드에 하드코딩하지 말고 버전 관리한다.

예:

```text
prompts/
  summary-v1.md
  classification-v1.md
  tagging-v1.md
  relation-v1.md
```

AI 결과에 `prompt_version`을 저장한다.

---

# 13. 검색

검색은 세 가지를 결합한다.

## 13.1 일반 검색

PostgreSQL Full Text Search.

```text
Claude Code MCP
```

---

## 13.2 Semantic Search

pgvector.

```text
"AI 코딩 에이전트에서 MCP를 사용하는 방법"
```

→ 정확한 키워드가 없어도 관련 자료 검색.

---

## 13.3 Hybrid Search

최종 검색:

```text
Keyword Score
       +
Vector Similarity
       +
Metadata Score
       +
User Preference
       ↓
Final Ranking
```

초기에는 PostgreSQL + pgvector만 사용한다.

별도의 Elasticsearch/Qdrant는 필요할 때 도입한다.

---

# 14. 자동 분류

AI가 다음을 자동으로 결정한다.

```text
Category
Tags
Topics
Importance
```

예:

```text
콘텐츠:
"Claude Code에서 MCP 서버를 연결하는 방법"

Category:
AI Agent

Tags:
Claude
Claude Code
MCP
Coding Agent

Importance:
0.87
```

사용자가 AI 분류를 수정할 수 있어야 한다.

사용자 수정 결과를 AI 결과보다 우선한다.

---

# 15. 관련 자료 연결

새로운 콘텐츠가 들어오면 embedding similarity를 사용하여 기존 자료를 검색한다.

```text
새 콘텐츠
   │
   ▼
Embedding
   │
   ▼
pgvector similarity search
   │
   ▼
Top N
   │
   ▼
AI 재평가
   │
   ▼
Related Content
```

처음에는 Top 10 정도로 제한한다.

관련 자료 연결 기준은 다음을 조합한다.

```text
semantic similarity
+
same topic
+
same tags
+
same entities
```

---

# 16. 중복 처리

동일 URL을 여러 번 저장해도 중복 콘텐츠가 생성되지 않도록 한다.

우선순위:

```text
canonical_url
    ↓
source + source_id
    ↓
content_hash
```

단, 사용자가 동일 콘텐츠를 여러 컬렉션에 저장하는 것은 허용한다.

```text
Content
   │
   ├── Collection A
   ├── Collection B
   └── Collection C
```

---

# 17. 보안

모든 사용자 소유 데이터에 `user_id`를 두고 API 계층에서 소유권을 검증한다. PostgreSQL RLS를 추가 방어 계층으로 적용할 수 있지만, Supabase의 `auth.uid()` 함수가 기본 제공된다고 가정하지 않는다. RLS를 적용한다면 API가 트랜잭션별 사용자 ID를 안전하게 설정하고 정책에서 이를 검증하도록 구현한다.

사용자는 자신의:

- content
- collection
- tag
- memo
- analysis
- relation

만 조회할 수 있어야 한다.

Service Role Key는 Client에 절대 노출하지 않는다.

AI Worker가 DB를 직접 접근해야 한다면 최소 권한 원칙을 적용한다.

---

# 18. API

Fastify API를 사용한다. PostgreSQL을 직접 노출하지 않으며 Client에서 DB에 직접 접속하지 않는다.

예:

```text
POST   /api/items
GET    /api/items
GET    /api/items/:id
POST   /api/items/:id/retry
GET    /api/items/:id/relations
GET    /api/search
POST   /api/collections
POST   /api/tags
```

인증·권한·입력 검증·속도 제한을 API 계층에서 처리한다. SQL은 parameterized query를 사용한다.

복잡한 비즈니스 로직이 필요할 때만 Edge Function 또는 Worker로 분리한다.

---

# 19. Frontend

## PC

Next.js + React를 기본 후보로 한다.

주요 화면:

```text
Dashboard
Inbox
Collections
Tags
Search
Item Detail
Related Items
AI Summary
Settings
```

Item Detail:

```text
┌──────────────────────────────────────────┐
│ 제목                                     │
│ X · @author                              │
│ 원문 열기                                │
├──────────────────────────────────────────┤
│ AI Summary                               │
│ ...                                      │
├──────────────────────────────────────────┤
│ Topics                                   │
│ AI Agent · MCP · Claude                  │
├──────────────────────────────────────────┤
│ Related                                  │
│ ├── MCP 관련 글                          │
│ ├── Claude Code 관련 글                  │
│ └── 구현 예제                             │
├──────────────────────────────────────────┤
│ 내 메모                                  │
└──────────────────────────────────────────┘
```

---

# 20. Mobile

Android/iOS 모두 고려한다.

핵심 기능은 Share Target / Share Extension이다.

```text
X
 ↓
Share
 ↓
SNS Bookmark Intelligence
 ↓
저장
```

모바일에서는 복잡한 관리 기능보다 다음을 우선한다.

```text
저장
검색
읽기
메모
태그
원문 열기
```

---

# 21. 초기 개발 범위

## Phase 1 — MVP

반드시 구현:

- PostgreSQL 개발/운영 환경 구성
- DB Migration 도구 및 스키마
- 사용자 인증/세션
- 사용자별 권한 검사 및 필요 시 RLS
- Next.js Web
- Android Share Target
- URL 저장
- X / Threads / Web 구분
- 제목/메타데이터 저장
- Inbox
- Collections
- Tags
- 검색
- Item Detail
- 원문 링크

AI는 아직 최소화한다.

---

## Phase 2 — AI

추가:

- 본문 추출
- AI Summary
- AI Classification
- AI Tags
- Embedding
- Semantic Search
- Related Content

---

## Phase 3 — Intelligence

추가:

- Hybrid Search
- 중요도 점수
- 중복 감지
- 관련 자료 그래프
- 개인 관심 주제 분석
- 주간 요약
- "내가 저장한 자료 기반 질문/검색"

---

# 22. 개발 시 반드시 지킬 것

### 하지 말 것

- Spring Boot 추가
- 처음부터 Kafka 도입
- 처음부터 별도 Vector DB 도입
- 플랫폼별 DB 생성
- X/Threads API에 전체 시스템을 종속
- AI 처리 때문에 저장 API를 기다리게 만들기
- 원문과 AI 결과를 하나의 테이블에 섞기
- Service Role Key를 Frontend에 넣기

### 할 것

- PostgreSQL 중심
- RLS 적용
- pgvector부터 사용
- AI Worker 분리
- Processing Job 관리
- AI 결과 versioning
- Provider Adapter
- Platform Adapter
- idempotent worker
- canonical URL / content hash
- 사용자 데이터와 원본 콘텐츠 분리

---

# 23. 권장 Repository 구조

```text
sns-bookmark-intelligence/
│
├── apps/
│   ├── web/
│   │   └── Next.js
│   │
│   └── android/
│       └── Android Share Target
│
├── workers/
│   └── ai-worker/
│       ├── extraction/
│       ├── classification/
│       ├── summary/
│       ├── embedding/
│       └── relation/
│
├── database/
│   ├── migrations/
│   ├── seed/
│   └── init/
│
├── prompts/
│   ├── summary/
│   ├── classification/
│   ├── tagging/
│   └── relation/
│
├── packages/
│   ├── types/
│   ├── schemas/
│   └── ai-client/
│
└── docs/
    ├── architecture.md
    ├── database.md
    └── ai-pipeline.md
```

---

# 24. PostgreSQL 자체 운영 및 배포

Docker Compose 기반 개발 환경을 제공한다.

초기 서비스 구성:

```text
docker compose
 ├── web          (Next.js)
 ├── api          (Fastify)
 ├── ai-worker    (Python)
 └── postgres     (PostgreSQL + pgvector)
```

Redis, Kafka, 별도 Vector DB는 초기 구성에 포함하지 않는다.

필수 운영 항목:

- PostgreSQL 데이터 영속 볼륨
- 정기 백업 및 복구 절차
- Migration 자동화 및 롤백 전략
- DB connection pooling
- 인덱스 및 slow query 점검
- Secret은 환경변수/Secret 관리 도구로 주입
- 개발/테스트/운영 환경 분리
- PostgreSQL과 pgvector 버전 고정 및 업그레이드 절차 문서화

초기에는 PostgreSQL의 Full Text Search와 pgvector를 사용한다. 검색 부하가 커질 때만 별도 검색 엔진을 검토한다.

파일 자체를 보관해야 하는 경우 PostgreSQL에 대용량 파일을 무조건 넣지 않는다. 초기에는 URL과 메타데이터만 저장하고, 이후 MinIO 또는 S3 호환 Object Storage를 추가한다.

---

# 24. 구현 순서

에이전트는 다음 순서로 개발한다.

```text
1. Repository 초기화
2. PostgreSQL 연결 및 Migration 환경 구성
3. DB Migration 작성
4. RLS 작성
5. Auth 구현
6. Web 기본 UI
7. Item 저장
8. Collection / Tag
9. Search
10. Android Share Target
11. Processing Job
12. AI Worker
13. Content Extraction
14. Summary
15. Classification
16. Tagging
17. Embedding
18. Related Content
19. Hybrid Search
20. 테스트
21. Docker / 배포 문서
```

각 단계마다 실행 가능한 상태를 유지한다.

---

# 26. 완료 기준

MVP는 다음 시나리오가 실제로 동작해야 한다.

```text
Android에서 X 게시물 공유
        ↓
앱에서 저장
        ↓
Supabase에 Content 생성
        ↓
사용자 Inbox에서 확인
        ↓
AI Worker 실행
        ↓
본문/메타데이터 분석
        ↓
AI Summary 생성
        ↓
Category 생성
        ↓
Tags 생성
        ↓
Embedding 생성
        ↓
기존 저장글 검색
        ↓
관련 자료 표시
        ↓
PC Web에서 검색
        ↓
해당 자료 및 관련 자료 확인
```

---

# 27. 테스트

최소한 다음을 자동화한다.

### Unit Test

- URL normalization
- content hash
- classification parser
- AI JSON schema validation
- similarity calculation

### Integration Test

- PostgreSQL DB
- 사용자별 권한 검사 및 RLS(적용 시)
- Job 생성
- Worker 처리
- AI 결과 저장
- Embedding 저장
- Related Content 생성

### E2E

```text
Share URL
 ↓
Save
 ↓
AI Processing
 ↓
Search
 ↓
Related Content
```

전체 흐름을 테스트한다.

---

# 28. 개발 에이전트 운영 방식

에이전트는 한 번에 전체 프로젝트를 구현하지 않는다.

각 Phase를 독립적인 작업 단위로 처리한다.

각 작업 완료 시 반드시:

```text
- 변경 파일
- 구현 내용
- 테스트 결과
- 남은 TODO
- 실행 방법
```

을 기록한다.

기존 구현을 임의로 삭제하거나 대규모 구조 변경을 하지 않는다.

DB schema 변경은 반드시 migration으로 관리한다.

환경변수와 Secret은 `.env.example`만 저장하고 실제 Secret은 commit하지 않는다.

---

# 29. 최종 목표

최종적으로 다음 경험을 제공하는 것을 목표로 한다.

```text
X / Threads / Web
        │
        │ 저장
        ▼
┌───────────────────────┐
│ SNS Bookmark          │
│ Intelligence          │
└──────────┬────────────┘
           │
           ▼
       AI Analysis
           │
    ┌──────┼──────┐
    ▼      ▼      ▼
  Summary Tags  Topics
           │
           ▼
      Embedding
           │
           ▼
   Related Materials
           │
           ▼
   Personal Knowledge
```

사용자가 단순히 링크를 저장하는 것이 아니라,

**"내가 인터넷에서 발견하고 저장했던 정보가 시간이 지날수록 자동으로 정리되고 서로 연결되는 시스템"**

을 만드는 것이 프로젝트의 최종 목적이다.
