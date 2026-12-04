-- Foundation F2.1. Apply to each empty, isolated D1 database.
-- No real identity, email, secrets or ledger are seeded by this migration.
-- D1 enforces foreign keys; local test runner must enable them.
CREATE TABLE olo_database_identity (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 profile TEXT NOT NULL CHECK(profile IN ('daniel','glory')),
 environment TEXT NOT NULL CHECK(environment IN ('production','lab')),
 storage_schema INTEGER NOT NULL CHECK(storage_schema=1)
) STRICT;
CREATE TABLE olo_ledger_revision (
 revision INTEGER PRIMARY KEY CHECK(revision>0),
 database_id INTEGER NOT NULL DEFAULT 1 CHECK(database_id=1)
  REFERENCES olo_database_identity(singleton),
 parent_revision INTEGER NOT NULL CHECK(parent_revision=revision-1),
 operation_id TEXT NOT NULL UNIQUE CHECK(length(operation_id) BETWEEN 16 AND 80 AND operation_id NOT GLOB '*[^a-zA-Z0-9_-]*'),
 data_schema TEXT NOT NULL CHECK(length(data_schema) BETWEEN 1 AND 40),
 content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64 AND content_sha256 NOT GLOB '*[^0-9a-f]*'),
 byte_count INTEGER NOT NULL CHECK(byte_count BETWEEN 1 AND 16777216),
 chunk_count INTEGER NOT NULL CHECK(chunk_count BETWEEN 1 AND 128 AND chunk_count=(byte_count+131071)/131072),
 created_at TEXT NOT NULL CHECK(length(created_at)=24 AND created_at GLOB '????-??-??T??:??:??.???Z')
) STRICT;
CREATE TABLE olo_ledger_chunk (
 revision INTEGER NOT NULL REFERENCES olo_ledger_revision(revision),
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 127),
 content BLOB NOT NULL CHECK(length(content) BETWEEN 1 AND 131072),
 PRIMARY KEY(revision,ordinal)
) STRICT;
CREATE TABLE olo_ledger_head (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1) REFERENCES olo_database_identity(singleton),
 revision INTEGER REFERENCES olo_ledger_revision(revision)
) STRICT;
CREATE TRIGGER olo_identity_init AFTER INSERT ON olo_database_identity
BEGIN INSERT INTO olo_ledger_head(singleton,revision) VALUES(1,NULL); END;
CREATE TRIGGER olo_identity_immutable BEFORE UPDATE ON olo_database_identity
BEGIN SELECT RAISE(ABORT,'database identity is immutable'); END;
CREATE TRIGGER olo_identity_no_delete BEFORE DELETE ON olo_database_identity
BEGIN SELECT RAISE(ABORT,'database identity cannot be deleted'); END;
CREATE TRIGGER olo_revision_guard BEFORE INSERT ON olo_ledger_revision
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM olo_ledger_head WHERE singleton=1 AND coalesce(revision,0)=NEW.parent_revision)
 THEN RAISE(ABORT,'stale ledger revision') END;
END;
CREATE TRIGGER olo_chunk_guard BEFORE INSERT ON olo_ledger_chunk
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM olo_ledger_revision r JOIN olo_ledger_head h ON h.singleton=1
  WHERE r.revision=NEW.revision AND r.parent_revision=coalesce(h.revision,0)
    AND NEW.ordinal<r.chunk_count
    AND length(NEW.content)=CASE WHEN NEW.ordinal=r.chunk_count-1 THEN r.byte_count-131072*(r.chunk_count-1) ELSE 131072 END
 ) THEN RAISE(ABORT,'invalid or already committed chunk') END;
END;
CREATE TRIGGER olo_head_guard BEFORE UPDATE ON olo_ledger_head
BEGIN
 SELECT CASE WHEN NEW.singleton<>OLD.singleton OR NEW.revision IS NULL OR NEW.revision<>coalesce(OLD.revision,0)+1
 THEN RAISE(ABORT,'nonsequential ledger commit') END;
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM olo_ledger_revision r
  WHERE r.revision=NEW.revision AND r.parent_revision=coalesce(OLD.revision,0)
   AND (SELECT count(*) FROM olo_ledger_chunk c WHERE c.revision=r.revision)=r.chunk_count
   AND (SELECT coalesce(sum(length(content)),0) FROM olo_ledger_chunk c WHERE c.revision=r.revision)=r.byte_count
 ) THEN RAISE(ABORT,'incomplete ledger revision') END;
END;
CREATE TRIGGER olo_head_no_delete BEFORE DELETE ON olo_ledger_head
BEGIN SELECT RAISE(ABORT,'ledger head cannot be deleted'); END;
CREATE TRIGGER olo_revision_no_update BEFORE UPDATE ON olo_ledger_revision
BEGIN SELECT RAISE(ABORT,'ledger revision is immutable'); END;
CREATE TRIGGER olo_revision_no_delete BEFORE DELETE ON olo_ledger_revision
BEGIN SELECT RAISE(ABORT,'ledger revision cannot be deleted'); END;
CREATE TRIGGER olo_chunk_no_update BEFORE UPDATE ON olo_ledger_chunk
BEGIN SELECT RAISE(ABORT,'ledger chunk is immutable'); END;
CREATE TRIGGER olo_chunk_no_delete BEFORE DELETE ON olo_ledger_chunk
BEGIN SELECT RAISE(ABORT,'ledger chunk cannot be deleted'); END;
