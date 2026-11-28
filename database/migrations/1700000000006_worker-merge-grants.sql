-- Up Migration
-- The worker resolves short links (e.g. Threads /share/) to canonical URLs and merges the item
-- into an existing duplicate: it copies tags/collections and deletes the duplicate row.
GRANT DELETE ON content_items TO sbi_worker;
GRANT SELECT, INSERT ON item_tags TO sbi_worker;
GRANT SELECT, INSERT ON item_collections TO sbi_worker;

-- Down Migration
REVOKE DELETE ON content_items FROM sbi_worker;
REVOKE ALL ON item_tags FROM sbi_worker;
REVOKE ALL ON item_collections FROM sbi_worker;
