# F1.6 — Foundation data protection integration gate

Development branch only. F1.1–F1.5 integration tests cover lossless synthetic V12-like financial history including USD exchange metadata, budget categories, debts, collections, projects, goal/reserve records and opaque future fields. Persisted encrypted files are reopened through fresh adapters; recovery preview and export are compared against original raw text. No actual ledger is inspected or uploaded.

Added a POSIX reference journal with atomic exclusive hard-link publication, file and directory sync, bounded read, no replacement of existing jobs and no interpretation of partial temporary files as completed jobs. The reference journal and backup directory are for technical tests, not proof of independence or an off-device deployment. A trusted filesystem and hard-link support are assumed. Crash leftovers may require explicit maintenance; no automatic deletion of backups. Codec now rejects raw text that cannot round-trip exactly in UTF-8 instead of risking silent replacement.

## Exit criteria
- Unit and integrated tests pass at the exact development commit.
- Production main and Glory remain unchanged.
- No data loss or silent normalization in synthetic export/recovery.
- Retry and concurrent job selection preserve immutable encrypted snapshot.
- No restore, update authorization or pruning based on unverified independence.

## Still required before protecting live data
- F2 authenticated cloud infrastructure, durable device/browser journal, actual off-device backup destination with independently verified capacity and access control.
- Recovery phrase/key generation, safe custody and user-confirmed recovery drill.
- Actual periodic execution, monitoring and policy integration; no background scheduling yet.
- Safari/macOS/iPhone browser validation, real V12 and Glory compatibility in isolated Lab, backup parity and locked migration/restore transaction.
- A backup artifact must be stored and retrieved from the independent destination before enabling retention or update authorization. No automatic deletion implemented.
- CI action deprecation warning remains tracked; not a test failure.

F1 establishes a tested technical base, not production data protection. The next phase is F2 infrastructure; production remains at the existing recovery deployment until a separately approved release.
