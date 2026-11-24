-- 0002 (W2-11; the lead renumbers it at the merge): the worktree registry (brief 6.7).
--
-- One row per git worktree Dardanus created for chats. `data` holds the Worktree JSON;
-- the columns beside it are copies for lookups. A removed worktree keeps its row
-- (`removed_at` set) so its chats still show their branch; only live rows must have a
-- unique folder. Sessions point here through `sessions.worktree_id` (no foreign key, as
-- in 0001: a chat's history outlives the registry row).

CREATE TABLE worktrees (
    id          TEXT PRIMARY KEY NOT NULL,
    project_id  TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    path        TEXT NOT NULL,
    path_key    TEXT NOT NULL,     -- normalized path (codec::path_key)
    branch      TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    removed_at  INTEGER,
    data        TEXT NOT NULL      -- Worktree JSON
) STRICT;
CREATE INDEX worktrees_project ON worktrees (project_id);
CREATE UNIQUE INDEX worktrees_live_path ON worktrees (path_key) WHERE removed_at IS NULL;
CREATE INDEX sessions_worktree ON sessions (worktree_id) WHERE worktree_id IS NOT NULL;
