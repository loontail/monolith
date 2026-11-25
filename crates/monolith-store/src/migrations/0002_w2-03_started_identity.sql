-- 0002 (W2-03, profiles.md T10): the identity a chat started under.
--
-- `started_identity` is the column copy of `data.startedIdentity`: the fingerprint of the
-- profile's identity pin at the chat's first launch (method, organization id and e-mail
-- hash, hashed; never the e-mail). A launch under a pin with another fingerprint is
-- refused (`chatIdentityChanged`).

ALTER TABLE sessions ADD COLUMN started_identity TEXT;
