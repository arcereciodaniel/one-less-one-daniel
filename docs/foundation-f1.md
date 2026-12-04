# One Less One Foundation F1 — data protection

## Scope
Personal finance for Daniel and Glory only. Zero paid services by default. Keep V12.1.3 production and Glory's current application unchanged. This branch is development-only and does not deploy Pages or Workers.

## Approved design decisions (2026-12-03)
1. D1 cloud primary, IndexedDB local copy; separate profiles.
2. Independent encrypted backups: 30 daily, 12 weekly, 12 monthly; preserve pre-update indefinitely and manual until explicit deletion (subject to verified free capacity, never silently prune protected copies).
3. Separate application, ledger schema and migration versions; preserve unknown fields and post-upgrade transactions; incompatible data cannot be silently dropped.
4. Google authentication, allow only two approved accounts.
5. Shared source, separate profiles, settings and capabilities.
6. Refactor code without unapproved financial or UI changes.
7. Offline operation and automatic sync, deduplication, iPhone capture.
8. Development/Lab/production isolation; Lab may use an independent protected copy of real data, never write back to production.
9. Audit and consolidate financial engine.
10. Incremental, reversible releases.
11. Performance, simplicity and low maintenance.
12. Portable formats, no paid lock-in.

## F1 initial deliverable
Portable format olo-encrypted-ledger v1: original ledger JSON text encrypted with Web Crypto AES-256-GCM (128-bit authentication tag, fresh random 96-bit nonce), PBKDF2-SHA-256 600,000 iterations and fresh 128-bit salt. Profile, scope, creation timestamp and kind are authenticated metadata, visible in the envelope. No financial content or passphrase is stored in plaintext in the envelope. Minimum 16-character passphrase is not a guarantee of entropy: recommend a unique long random recovery phrase. A lost passphrase means encrypted backups cannot be recovered; recovery-key management must be decided before enabling automatic backups. Structural verification only; full financial validation/migration is a separate gate. Unknown fields are preserved byte-for-byte for valid UTF-8 JSON text. No secret or real ledger in this repository.

## Next gates
- Add independent backup retention planner and verified storage adapters (no deletion before independent copy confirmed).
- Build separate recovery UI with preview; no overwrite or automatic restore. Restore requires identity, schema, integrity and financial parity checks, pre-restore backup and explicit approval.
- Confirm free storage capacity, separate encryption-key recovery and cloud authentication before deploying; browser copy alone cannot survive device loss.
- Test actual browser Web Crypto, quota and interruption scenarios, both profile formats, and isolation with synthetic data. Production migration must use local verified copies with no financial content sent to GitHub or CI.
