-- 0006 (gp-1; the lead renumbers at merge): Git profiles
-- (docs/design/redesign/git-profiles.md 6.3).
--
-- No password and no token is ever in these tables: sign-ins are in Windows Credential Manager,
-- the SSH and GPG agents, or with gh and glab.

-- Who the user commits and pushes as. `data` is the whole GitProfile as JSON.
CREATE TABLE git_profiles (
    id         TEXT PRIMARY KEY NOT NULL,
    label      TEXT NOT NULL,
    label_key  TEXT NOT NULL UNIQUE,       -- the label without its case
    position   INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    data       TEXT NOT NULL
) STRICT;

-- The hosts a profile signs in to. `data` is the whole GitHost as JSON.
CREATE TABLE git_hosts (
    id         TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES git_profiles (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    address    TEXT NOT NULL,
    position   INTEGER NOT NULL,
    data       TEXT NOT NULL,
    UNIQUE (profile_id, address, kind)
) STRICT;

-- The profile of a repository: what Monolith has in its settings and what was there before
-- (`data`, GitAssignment as JSON).
CREATE TABLE git_repos (
    repo_key   TEXT PRIMARY KEY NOT NULL,  -- path key of the common git folder, as git_folders.key
    profile_id TEXT REFERENCES git_profiles (id) ON DELETE SET NULL,
    state      TEXT NOT NULL,              -- "seen", "own", "applied", "pending" or "writing"
    updated_at INTEGER NOT NULL,
    data       TEXT NOT NULL
) STRICT;
CREATE INDEX git_repos_profile ON git_repos (profile_id);
