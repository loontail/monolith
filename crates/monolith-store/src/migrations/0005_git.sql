-- 0005 (gt-1a; the lead renumbers at merge): what Monolith keeps about git folders
-- (docs/design/redesign/git.md 6.16).
--
-- No token, no address with a secret and no commit message is ever in these tables.

-- The user's choices per repository. `key` is the path key of the common git folder, or of the
-- folder itself while git refuses it (a folder of another Windows user).
CREATE TABLE git_folders (
    key        TEXT PRIMARY KEY NOT NULL,
    path       TEXT NOT NULL,
    safe       TEXT,                       -- git's own suggestion for safe.directory, once trusted
    programs   TEXT,                       -- JSON: the repository's accepted programs, name -> SHA-256
    options    TEXT NOT NULL DEFAULT '{}', -- GitFolderOptions JSON
    fetched_at INTEGER,
    seen_at    INTEGER NOT NULL
) STRICT;

-- Undo and Redo, per checkout (the path key of its git folder).
CREATE TABLE git_journal (
    id       INTEGER PRIMARY KEY,
    checkout TEXT NOT NULL,
    kind     TEXT NOT NULL,
    at       INTEGER NOT NULL,
    state    TEXT NOT NULL,                -- "done" or "undone"
    data     TEXT NOT NULL                 -- JSON
) STRICT;
CREATE INDEX git_journal_checkout ON git_journal (checkout, id);

-- The repositories a project's last folder walk found: the list shows at once after a start.
CREATE TABLE git_project_repos (
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    path_key   TEXT NOT NULL,
    path       TEXT NOT NULL,
    kind       TEXT NOT NULL,              -- "root", "nested", "submodule" or "worktree"
    PRIMARY KEY (project_id, path_key)
) STRICT;
