-- 0001: the Phase 1-3 schema (brief 6.2, 6.3, 8.2, 8.4, 8.6).
--
-- Domain structs are kept whole as JSON in `data`/`request`; the columns next to them are
-- denormalized copies for filtering, ordering and joins, written by the same statement.
-- Timestamps are milliseconds since the Unix epoch (UTC). Enum columns hold the serde tag
-- ("idle", "userPrompt", "open", ...), so they read the same as the JSON the UI gets.

PRAGMA application_id = 1146242126; -- "DRDN"

CREATE TABLE settings (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL                -- JSON
) STRICT, WITHOUT ROWID;

CREATE TABLE profiles (
    id          TEXT PRIMARY KEY NOT NULL,
    provider_id TEXT NOT NULL,
    label       TEXT NOT NULL,
    color       TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    data        TEXT NOT NULL          -- Profile JSON (never secrets)
) STRICT;

CREATE TABLE projects (
    id       TEXT PRIMARY KEY NOT NULL,
    path     TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,     -- normalized path: separators, trailing slash, lowercase on Windows
    data     TEXT NOT NULL             -- Project JSON
) STRICT;

CREATE TABLE sessions (
    id                TEXT PRIMARY KEY NOT NULL,
    provider_id       TEXT NOT NULL,
    profile_id        TEXT NOT NULL REFERENCES profiles (id) ON DELETE RESTRICT,
    project_id        TEXT NOT NULL REFERENCES projects (id) ON DELETE RESTRICT,
    worktree_id       TEXT,
    parent_session_id TEXT,            -- no foreign key: deleting a parent keeps its children
    transport         TEXT NOT NULL,
    title             TEXT NOT NULL,
    status            TEXT NOT NULL,   -- SessionStatus tag ("starting", "blocked", ...)
    archived          INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    last_seq          INTEGER NOT NULL DEFAULT 0, -- highest event seq ever assigned (survives purges)
    last_event_at     INTEGER,                    -- latest event ts
    data              TEXT NOT NULL    -- Session JSON, vendor_sessions included
) STRICT;
CREATE INDEX sessions_profile ON sessions (profile_id);
CREATE INDEX sessions_project ON sessions (project_id);
CREATE INDEX sessions_parent ON sessions (parent_session_id) WHERE parent_session_id IS NOT NULL;
CREATE INDEX sessions_recent ON sessions (archived, last_event_at);

-- The append-only per-session event log (brief 6.2).
CREATE TABLE events (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL,
    ts         INTEGER NOT NULL,
    kind       TEXT NOT NULL,          -- EventKind tag
    kind_value TEXT,                   -- EventKind content as JSON (e.g. Other("x"))
    source     TEXT NOT NULL,
    payload    TEXT NOT NULL,          -- JSON
    raw        TEXT,                   -- JSON, only where keeping it is allowed
    turn_id    TEXT,
    item_id    TEXT,
    PRIMARY KEY (session_id, seq)
) STRICT;
CREATE INDEX events_session_ts ON events (session_id, ts);

-- Interaction projection: the Inbox and the cards (brief 8.2, 8.4).
CREATE TABLE interactions (
    id         TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,          -- InteractionKind tag
    state      TEXT NOT NULL,          -- InteractionState
    expires_at INTEGER,
    created_at INTEGER NOT NULL,       -- first stored (store clock)
    updated_at INTEGER NOT NULL,       -- last stored (store clock)
    request    TEXT NOT NULL           -- InteractionRequest JSON
) STRICT;
CREATE INDEX interactions_session_state ON interactions (session_id, state);
CREATE INDEX interactions_state ON interactions (state, created_at);

-- Plan usage per profile and window; the latest observation wins (brief 8.6).
CREATE TABLE rate_limits (
    profile_id  TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    rate_window TEXT NOT NULL,         -- RateWindow
    used_pct    REAL NOT NULL,
    resets_at   INTEGER,
    observed_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, rate_window)
) STRICT, WITHOUT ROWID;

-- Search: one text per event. The FTS5 index uses this table as external content, so
-- snippet() works; rows go away with their event (purge) or session (delete) by cascade,
-- and the triggers keep the index in step.
CREATE TABLE search_docs (
    id         INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL,
    event_seq  INTEGER NOT NULL,
    text       TEXT NOT NULL,
    UNIQUE (session_id, event_seq),
    FOREIGN KEY (session_id, event_seq) REFERENCES events (session_id, seq) ON DELETE CASCADE
) STRICT;

CREATE VIRTUAL TABLE search_fts USING fts5 (
    text,
    session_id UNINDEXED,
    event_seq UNINDEXED,
    content = 'search_docs',
    content_rowid = 'id',
    tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER search_docs_ai AFTER INSERT ON search_docs BEGIN
    INSERT INTO search_fts (rowid, text, session_id, event_seq)
    VALUES (new.id, new.text, new.session_id, new.event_seq);
END;

CREATE TRIGGER search_docs_ad AFTER DELETE ON search_docs BEGIN
    INSERT INTO search_fts (search_fts, rowid, text, session_id, event_seq)
    VALUES ('delete', old.id, old.text, old.session_id, old.event_seq);
END;

CREATE TRIGGER search_docs_au AFTER UPDATE ON search_docs BEGIN
    INSERT INTO search_fts (search_fts, rowid, text, session_id, event_seq)
    VALUES ('delete', old.id, old.text, old.session_id, old.event_seq);
    INSERT INTO search_fts (rowid, text, session_id, event_seq)
    VALUES (new.id, new.text, new.session_id, new.event_seq);
END;
