# F2.7 — Lab-only infrastructure integration

F2 base development exit gate, not a deployed service or production approval. New composition factory connects the actual Google OIDC verifier, D1 auth store, ledger API, browser sync transport and IndexedDB cache. No default Worker export or deploy workflow. It requires distinct HTTPS hostnames for Lab and production; explicit Lab-only runtime flags; dedicated immutable Lab auth DB identity; two separate Lab ledger bindings; no production bindings; preflight identity checks at construction and on requests. Only known auth routes and Lab ledger route are exposed. The expected profile header is mandatory in this composition, and verified server session decides database access. All production reads/writes denied by routing.

Tests exercise signed synthetic Google tokens and actual verification code, simulated provider responses, real SQLite transactions, fake IndexedDB, exact encrypted recovery and retention safety. They do not exercise deployed Cloudflare, real Google sign-in, Safari, or real external Drive. The F2.6 Drive adapter remains a candidate: never connect it to atomic-create automation until exclusive writer/idempotency and separate consent are implemented.

## Deployment blockers — not approved by tests
1. Verify existing Cloudflare account quotas and free-plan usage; provision isolated Lab resources only, distinct hostname/origin and separate auth DB. No production credentials or bindings on Lab. Use immutable database identity seed and check actual D1 migration/batch behavior.
2. Configure restricted Google OAuth client and enroll the two stable subjects privately; verify consent, secure cookies, revocation, session expiry, rate limits and authorization in real browser. No public signup.
3. Validate actual Safari and iPhone persistence, secure offline unlock/cache encryption and trusted-device lifecycle; never discard unsynced changes on logout.
4. Replace bounded full snapshot rehearsal with efficient operation-level sync and conflict resolution before sustained use. Preserve V12 financial calculations; no silent changes to record history.
5. Enroll private external backup destination, implement durable exclusive write protocol, independent encryption key custody and real recovery drill before marking copies independent or enabling automated retention.
6. Validate migration parity using authorized local copies, not financial data in GitHub. Keep production V12 and Glory unchanged until release gate and user approval.

Decision: Lab-only composition with stronger identity and host checks, no production routes or deployment. This closes F2 technical rehearsal only; real provisioning and activation belong to release/integration gates. F3 can proceed on isolated branch, using synthetic fixtures. Existing CI warning tracked.
