# F5.1 — Release readiness audit

Reference: F4.5 commit abefffab1f328aa0324e8054af586e02e26d709e, run 47266815670: 136 technical + 4 browser tests, 12 reference UI comparisons. Development rehearsal evidence only. Verified current main heads at audit: Daniel 4f7c9c36d246cbdd61f7b7c0f39dbe6fa3e5af34, Glory 6f48d290ddc4b9ab2018e30c1f4c6c3440c5362c. No actual personal ledgers, credentials, live provider resources, or deployment modified.

## Executable gate

- node scripts/check-foundation-release.mjs --report: reports four development rehearsal groups and all 15 critical release requirements.
- node scripts/check-foundation-release.mjs --assert-blocked: isolated CI verifies the release remains denied; success means the guard works, not release approval.
- node scripts/check-foundation-release.mjs --authorize-release: exits nonzero. There is intentionally no positive authorization path, no force/override flag, no deploy action or artifact. Future deployment must integrate a verified evidence and exact-artifact authorization mechanism. Existing main Pages/Cloudflare workflows are untouched and are NOT controlled by this gate; do not merge or publish Foundation yet.

## Critical readiness summary

Seven partial, eight missing, zero release-verified. Status describes the evidence at this commit, not a percentage of effort. See src/foundation/release/readiness.mjs for requirement-by-requirement observations and completion criteria. No automated test count can clear a critical release blocker. Test evidence must eventually be bound to exact artifact, immutable source, environment, profile and appropriate validation method. Private approval/migration evidence must stay outside public source and CI logs; no sensitive data, keys, Google subjects or backup passwords in GitHub.

F5.2 sequence: (a) complete ordinary cash workflow and original dashboard (b) period/category budgets and actuals (c) debt/financing and collections (d) reserves/projects/forecasts and mobile capture (e) cross-module financial regression and complete UI comparison. Each may require incremental substeps; do not claim parity after one module. F5.3: real Lab provider setup only after quota/account verification and explicit authorization, operation-level sync, secure offline cache, independent backups. F5.4: private migration rehearsal and real-device/personal acceptance. F5.5: immutable build and deployment authorization, independent pre-update backup, rollback preserving later data. Dependencies cross stages: private data reconciliation and actual device performance cannot be certified in synthetic F5.2 tests.

Decision: refuse release by construction until the required authorization mechanism exists. Keep the old applications running; Foundation branch is development-only. No changes to main or Gloriana. Current legacy deployment guard still applies to legacy code, not the Foundation gate. No claims of full functional parity or readiness from the development phase count.
