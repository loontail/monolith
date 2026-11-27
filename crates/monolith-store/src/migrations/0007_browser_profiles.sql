-- 0007: browser profiles.
--
-- A name, a colour and a browser data folder (browser\profile-<id>). No cookie, address or answer
-- of a page is in the database. The profile of a project is the settings row
-- browser.projectProfile.<project id>.

CREATE TABLE browser_profiles (
    id         TEXT PRIMARY KEY NOT NULL,
    label      TEXT NOT NULL,              -- unique without its case (browser_profiles.rs)
    color      TEXT NOT NULL,
    position   INTEGER NOT NULL,
    keep_data  INTEGER NOT NULL,           -- "Stay signed in"
    created_at INTEGER NOT NULL
) STRICT;
