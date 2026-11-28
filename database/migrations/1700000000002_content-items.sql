-- Up Migration
CREATE TABLE content_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type   text NOT NULL CHECK (source_type IN ('X','THREADS','WEB','YOUTUBE','GITHUB','OTHER')),
  source_id     text,
  original_url  text NOT NULL,
  canonical_url text NOT NULL,
  title         text,
  author_name   text,
  author_url    text,
  published_at  timestamptz,
  raw_text      text,
  language      text,
  thumbnail_url text,
  content_hash  text NOT NULL,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'SAVED'
                CHECK (status IN ('SAVED','EXTRACTING','COMPLETED','FAILED')),
  error_message text,
  -- user state (single-user model: kept on the item itself)
  memo          text,
  is_read       boolean NOT NULL DEFAULT false,
  is_archived   boolean NOT NULL DEFAULT false,
  rating        smallint CHECK (rating BETWEEN 1 AND 5),
  saved_at      timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(author_name, '') || ' ' || coalesce(memo, '')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce(raw_text, '')), 'C')
  ) STORED,
  search_text   text GENERATED ALWAYS AS (
    coalesce(title, '') || ' ' || coalesce(author_name, '') || ' ' || coalesce(memo, '') || ' ' || canonical_url
  ) STORED
);

CREATE UNIQUE INDEX content_items_user_canonical_key ON content_items (user_id, canonical_url);
CREATE UNIQUE INDEX content_items_user_source_key
  ON content_items (user_id, source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX content_items_user_hash_idx ON content_items (user_id, content_hash);
CREATE INDEX content_items_user_saved_idx ON content_items (user_id, saved_at DESC, id DESC);
CREATE INDEX content_items_search_vector_idx ON content_items USING gin (search_vector);
CREATE INDEX content_items_search_text_trgm_idx ON content_items USING gin (search_text gin_trgm_ops);

CREATE TRIGGER content_items_updated_at BEFORE UPDATE ON content_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration
DROP TABLE IF EXISTS content_items;
