# F4.5 — Integrated dual-profile development gate

Extends the actual Lab runtime integration suite: RSA-signed synthetic Google identities, server session endpoint and hashed-cookie revocation, separate SQLite-backed D1 adapters, fake IndexedDB, encrypted production-scope source and Lab-scope review files, exact-byte recovery, synthetic-only seed, shared application service and per-profile UI preference databases. Both ledgers intentionally reuse record IDs to test namespace isolation. Financial results, native and historical USD amounts, budget allocations, original opaque fields, second-device pull, logout, pending draft preservation, profile isolation and backup verification are checked. Production binding remains absent. This is not permission to import actual personal data; review copy remains restoreAllowed:false and uploadAllowed:false. Test-only seed is deliberately used on fictional data.

F4 development gate: F4.1 profile context, F4.2 exact encrypted copy review, F4.3 shared header and device-local preferences, F4.4 read-only module compatibility, F4.5 integrated synthetic tests. No user account, actual financial ledger, or provider resource accessed. Production branches are not modified. Preferences are per-device; no cloud preference synchronization yet. No full V12 feature parity or real Glory historical migration.

## F5 release checklist (not complete)
- F5.1 release readiness inventory and executable gate; separate development validation from usable release. No deployment while critical capabilities remain incomplete.
- F5.2 complete usable UI and financial workflow parity, including capture/edit/delete, budgeting, debt, collections, goals, projects, forecasts, charts; verify historical FX and calculations against approved private fixtures.
- F5.3 secure actual Lab infrastructure and Google auth, trusted-device offline behavior, efficient operation sync and conflict resolution, independent encrypted backups with exclusive writer, real recovery test and quota safeguards.
- F5.4 private migration rehearsal, exact source preservation, actual Mac/iPhone Safari tests, personal visual/financial acceptance; no data in GitHub.
- F5.5 gated deployment/rollback, only after explicit approval and validated backup. Production remains V12.1.3 / Glory current application until then.

Decision: demonstrate end-to-end profile isolation in automated rehearsal, not claim launch readiness. Do not activate a reduced read-only replacement for the existing applications. Remaining tasks are substantial; stage count measures base development only.
