# Commit hash map: history rewrite of `main` (2026-12-21)

On 2026-12-21 the owner rewrote the history of `main` once, to remove the
`Co-Authored-By: Claude …` trailer from every commit message. Nothing else was
changed:

- Every commit's file tree is identical, so the code and documentation content did not change.
- Author, committer, author and committer dates, subject and the rest of each message are unchanged.
- No commits were squashed, dropped or reordered.

Because a commit's hash includes its message, every hash changed. The phase
reports still quote the **old** hashes as they were when written. All GitHub
Actions runs cited in those reports ran on the old hashes. Use this table to
find the matching commit in the current history.

The old history is kept in a local Git bundle (`ERP-backup.bundle`, outside
the repository) and under `refs/original/refs/heads/main` in the local clone.

| # | Old hash | New hash | Subject |
|---|---|---|---|
| 1 | `8c9235b` (`8c9235bd8fce7bc58d9b644d5b9c73f51f1c9ab7`) | `15eaffc` (`15eaffc0b566289380d410a14d9290a1d078582a`) | docs: planning baseline (deliverables 01-08, ADRs, delivery phase strategy v1.1) |
| 2 | `7728663` (`7728663e4cdba4ff8ac07dd11a70d44723a0ad99`) | `a777158` (`a77715812d42f9b342b40c0bab6d64baf8b1b3fa`) | feat(p0.1): workspace tooling, API bootstrap and monochrome web shell |
| 3 | `9bc6ad6` (`9bc6ad66a6b8e5cdfac7b9d95a5559744ce69fd1`) | `07f31d3` (`07f31d39ed126379311a1ecec99b6cdd47df1015`) | build(p0.1): Docker Compose local environment and README |
| 4 | `962c955` (`962c955e26f80cd5b8170368744d689942de10dc`) | `8680ee0` (`8680ee0ec77ecdfd69fd8e9d902d75786956496e`) | docs(p0.1): phase report with verification evidence |
| 5 | `9276bb8` (`9276bb8f495a225c8e585fa72a7ef59b7bb3cb93`) | `f880ea2` (`f880ea2aec91ac28478655bf1746fb47cdbca6c5`) | fix(p0.1): add healthcheck to the web (Caddy) container |
| 6 | `d04be3a` (`d04be3ae8f0c5f38fb9785b4e5faf62a72e17664`) | `6bc5f07` (`6bc5f0738f492d11b20318a1762d522d2b6d5097`) | docs(p0.1): record Docker Compose runtime verification; P0.1 complete |
| 7 | `4d6eb81` (`4d6eb81a0668851d66965cdf775a27ada73b4ae5`) | `6b7361e` (`6b7361ef14d6452d7a68056036a4f935e96171fd`) | docs(p0.1): record PO approval and GitHub publication |
| 8 | `8882f81` (`8882f8174f42a1d5d6522ba8b44afabd2261be46`) | `364c872` (`364c872c7904657e00e25b0b5a4485a31dcb3fa6`) | feat(p0.2): database roles, forward-only migrations, tenant context and RLS |
| 9 | `4b8005d` (`4b8005d92ce9ecc379dc5f408b33ab36ec431eea`) | `1d3d1c0` (`1d3d1c0f2ac45226c8655d04db987d8bb2493a2a`) | build(p0.2): Compose migrate service, runtime role for the API, PG15 CI job |
| 10 | `39a88c3` (`39a88c35369cb74e7ff0a8772bc4e235c9218685`) | `7fc9df7` (`7fc9df794acb2929375437dd60ddc40b501170bd`) | docs(p0.2): database design 09 v0.1, phase report, strategy v1.3 |
| 11 | `113b66b` (`113b66b24771ec33efe1973b6400a5ea4ad97c8a`) | `34d4566` (`34d4566383a01a62d7e7ecdc8073537126cb3ced`) | docs(p0.2): record CI result |
| 12 | `02fe930` (`02fe930741f5230f90b5088405d651f30404f11b`) | `7154c32` (`7154c327accd3a174cd20d392f2607a8abc2a878`) | docs(p0.3): record P0.2 approval, phase swap and data-protection policy |
| 13 | `b17143d` (`b17143d7c8b3356fb8a80ad041d654c1df9e9f9c`) | `8e6d627` (`8e6d627dbb0acab853831d43f94d4ff1ce4bf8b2`) | feat(p0.3): API runtime, EN/ID localization and company clock |
| 14 | `08b61e2` (`08b61e23a049d2c8aed78c71c731aac05a1a05ea`) | `4f605cb` (`4f605cb984e670ae1ff26ed4990513f5e527d8a0`) | feat(p0.3): append-only audit writer with classification-driven redaction |
| 15 | `17c70ec` (`17c70ecc5ed8b3704e0405b0d61a041fd7059fc1`) | `5600a4f` (`5600a4fc13376399b6de648978fe6569302d3b77`) | feat(p0.3): Graphile Worker job runtime with tenant-scoped execution |
| 16 | `adb15e0` (`adb15e0294271477265dd23cf95a0358628e8a39`) | `34ccc75` (`34ccc758cd66e65db1252fa03949cac013fba121`) | docs(p0.3): database design 09 v0.2, phase report, README |
| 17 | `be11a34` (`be11a34a76a5586d06043938d0047e1477809c11`) | `2a0fbb5` (`2a0fbb51af839eab5f48bbd193ae727a9e49fad0`) | fix(p0.3): display IDR with 0 decimals regardless of ICU data |
| 18 | `751dfd0` (`751dfd001c1d787c0c5cdf60eea20862e621a192`) | `69844cf` (`69844cf568c189691ef6040dccd9dfd68edecd7d`) | test(p0.3): wait for persisted job outcomes; record CI findings |
| 19 | `e3c8573` (`e3c8573fe7a333a81f4ca901c7fe95c8d8180e58`) | `05b6f77` (`05b6f77a4514d72de6d2b2fe4aba0e3f283ecf59`) | docs(p0.3): record CI result |
| 20 | `e9a4349` (`e9a43494a726e22811f421108d31617019e6a07c`) | `6fff857` (`6fff8579625b4be5f0dd9670e02c331892d8cfe9`) | docs: P0.3 approval and PO review decisions PD-01..PD-05; authorize P0.4 |
| 21 | `3ca4b37` (`3ca4b37ad6c65a5c6f4edb6dfadf36a15b64e072`) | `f4fd8f3` (`f4fd8f33c41e5f069cc33e15bdbdc4fa6cadb05e`) | feat(p0.4): authentication, server-side sessions and TOTP MFA |
| 22 | `79ef02a` (`79ef02aef26cc4fbd06746c4cdb165003cb80210`) | `ee3ddf4` (`ee3ddf4b90eb70a9781b9550874ae75cf03c9fdb`) | feat(p0.4): sign-in, MFA, tenant picker and account security screens |
| 23 | `36a2361` (`36a2361c564e3a381f85716e844a8981349991df`) | `3b10868` (`3b108687478162009ac80e75a517f7408cfc1b14`) | feat(p0.4): trusted edge proxy, Caddy header sanitizing, auth configuration |
| 24 | `39ef574` (`39ef574aa29def4f0aec2271df7a56d10b8bab7b`) | `725cb35` (`725cb35c8264e06fece18b336632386ffaa911b4`) | docs(p0.4): database design v0.3, ADR-006 notes, strategy v1.6, phase report |
| 25 | `a2a160e` (`a2a160e18d68a020082396b99d307b59edbcec11`) | `7281f24` (`7281f24554e77526fa6cbbd329f603c9359c5eb1`) | docs(p0.4): record commits and CI result |
