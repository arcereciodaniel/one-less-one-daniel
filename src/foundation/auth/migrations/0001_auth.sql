-- Separate AUTH database; no financial data or Google credentials.
CREATE TABLE olo_login_challenge (
 state TEXT PRIMARY KEY CHECK(length(state)=43),
 browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64),
 verifier TEXT NOT NULL CHECK(length(verifier)=43),
 nonce TEXT NOT NULL CHECK(length(nonce)=43),
 expires INTEGER NOT NULL CHECK(expires>0)
) STRICT;
CREATE INDEX olo_challenge_expiry ON olo_login_challenge(expires);
CREATE TABLE olo_session (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
 profile TEXT NOT NULL CHECK(profile IN ('daniel','glory')),
 subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
 expires INTEGER NOT NULL CHECK(expires>0)
) STRICT;
CREATE INDEX olo_session_expiry ON olo_session(expires);
