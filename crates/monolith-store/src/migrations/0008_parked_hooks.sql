-- 0008 (ct-4; the lead renumbers at merge): hooks taken out of their settings file by their switch
-- in Settings, Tools (docs/design/redesign/context-tools.md 6.10, 6.12).
--
-- Claude Code cannot turn one hook off, so "off" takes the handler out of its file and keeps it here
-- until "on" puts it back. `entry` is the settings writer's put-back operation (the handler's text as
-- it stood, with what went with it), so off and on again leaves the file as it was. A handler that
-- holds a credential is never kept here.
--
-- A hook of the account's own file is the account's (it goes with it); one of a project's files is
-- the project's, whichever account took it out, and a project is not forgotten while it keeps one
-- (Monolith puts them back first). `state` says where a change stood if the app ended during it:
-- `parking` (kept, maybe not taken out yet), `parked`, `returning` (maybe put back already).

CREATE TABLE parked_hooks (
    id         TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT REFERENCES profiles (id) ON DELETE CASCADE,  -- the account's own file; else NULL
    project_id TEXT REFERENCES projects (id),                    -- a project's file; else NULL
    file       TEXT NOT NULL CHECK (file IN ('user', 'project', 'local')),
    event      TEXT NOT NULL,
    matcher    TEXT,
    label      TEXT NOT NULL,                -- the script's or program's name, no argument
    kind       TEXT NOT NULL,                -- command, http, mcp_tool, prompt, agent, other
    entry      TEXT NOT NULL,                -- JSON: the writer's PutHook
    state      TEXT NOT NULL CHECK (state IN ('parking', 'parked', 'returning')),
    parked_at  INTEGER NOT NULL,
    CHECK ((file = 'user') = (profile_id IS NOT NULL)),
    CHECK ((file = 'user') = (project_id IS NULL))
) STRICT;

CREATE INDEX parked_hooks_profile ON parked_hooks (profile_id);
CREATE INDEX parked_hooks_project ON parked_hooks (project_id);
