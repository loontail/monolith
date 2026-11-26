-- 0008 (ct-4; the lead renumbers at merge): hooks taken out of their settings file by their switch
-- in Settings, Tools (docs/design/redesign/context-tools.md 6.10, 6.12).
--
-- Claude Code cannot turn one hook off, so "off" takes the handler out of its file and keeps it here
-- until "on" puts it back. `entry` is the settings writer's put-back operation (the handler's text as
-- it stood, with what went with it), so off and on again leaves the file as it was. A handler that
-- holds a credential is never kept here. Rows go with their account or project.

CREATE TABLE parked_hooks (
    id         TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects (id) ON DELETE CASCADE,  -- NULL: the account's own file
    file       TEXT NOT NULL CHECK (file IN ('user', 'project', 'local')),
    event      TEXT NOT NULL,
    matcher    TEXT,
    label      TEXT NOT NULL,                -- the script's or program's name, no argument
    kind       TEXT NOT NULL,                -- command, http, mcp_tool, prompt, agent, other
    entry      TEXT NOT NULL,                -- JSON: the writer's PutHook
    parked_at  INTEGER NOT NULL
) STRICT;

CREATE INDEX parked_hooks_profile ON parked_hooks (profile_id);
