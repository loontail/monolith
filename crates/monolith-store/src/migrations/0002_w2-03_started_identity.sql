-- 0002 (W2-03, profiles.md T10): the identity a chat started under.
--
-- `started_identity` is the column copy of `data.startedIdentity`: the fingerprint of the
-- profile's identity pin at the chat's first launch (method, organization id and e-mail
-- hash, hashed; never the e-mail). A launch under a pin with another fingerprint is
-- refused (`chatIdentityChanged`). Rows stored before this migration have none; the
-- desktop's startup pass fills them in from their profile's stored pin (nothing new is
-- read). The number is a placeholder; the lead renumbers it at merge (roadmap §2.2).

ALTER TABLE sessions ADD COLUMN started_identity TEXT;

UPDATE sessions SET started_identity = json_extract(data, '$.startedIdentity')
WHERE json_extract(data, '$.startedIdentity') IS NOT NULL;
