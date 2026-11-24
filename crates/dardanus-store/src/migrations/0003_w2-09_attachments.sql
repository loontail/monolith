-- 0002 (W2-09; the lead renumbers at merge): the attachment index.
--
-- One row per image a chat carried (the user's attachments, tool-result images), keyed by
-- the SHA-256 of the original bytes. The files live under
-- <DARDANUS_HOME>\attachments\<profile>\<session>\ (the original as <hash>, the thumbnail
-- as thumbs\<hash>); the index says what is still on disk so the per-chat cap can evict in
-- order (tool-result originals first) and retention can purge by age. Rows go with their
-- chat by cascade; the caller deletes the chat's folder.

CREATE TABLE attachments (
    session_id     TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    hash           TEXT NOT NULL CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
    origin         TEXT NOT NULL CHECK (origin IN ('user', 'tool')), -- 'user' wins over 'tool'
    media_type     TEXT NOT NULL,
    bytes          INTEGER NOT NULL,   -- size of the original image
    original_bytes INTEGER,            -- size of <hash> on disk; NULL when not kept or evicted
    thumb_bytes    INTEGER,            -- size of thumbs\<hash>; NULL when none or evicted
    width          INTEGER,
    height         INTEGER,
    created_at     INTEGER NOT NULL,   -- when the chat first carried it (event ts)
    PRIMARY KEY (session_id, hash)
) STRICT, WITHOUT ROWID;
CREATE INDEX attachments_created ON attachments (created_at);
