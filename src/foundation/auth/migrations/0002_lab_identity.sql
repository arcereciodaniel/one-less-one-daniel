-- Run only on a new Lab authentication database after 0001_auth.sql.
-- Seed explicitly through authorized provisioning: INSERT ... VALUES(1,'lab',1).
CREATE TABLE olo_auth_identity (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 environment TEXT NOT NULL CHECK(environment='lab'),
 storage_schema INTEGER NOT NULL CHECK(storage_schema=1)
) STRICT;
CREATE TRIGGER olo_auth_identity_no_update BEFORE UPDATE ON olo_auth_identity
BEGIN SELECT RAISE(ABORT,'auth identity immutable'); END;
CREATE TRIGGER olo_auth_identity_no_delete BEFORE DELETE ON olo_auth_identity
BEGIN SELECT RAISE(ABORT,'auth identity immutable'); END;
