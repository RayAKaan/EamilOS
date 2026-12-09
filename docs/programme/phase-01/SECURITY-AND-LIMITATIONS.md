# Phase 01 — Security and Limitations

**Directive:** EAMILOS-MD-001 — CP-11 hardening, CP-12 acceptance evidence.
**Rule applied throughout:** a check that cannot fail is not proof of security, and a limitation that
is not written down will be discovered by a user instead.

---

## 1. Dependency advisories

`npm audit`, run on the tree at the CP-10 commit, reports **16 advisories** across the full dependency
graph and **4 in production dependencies** (the ones that actually ship).

### 1a. Production dependencies — 2 critical, 2 high

| Package | Severity | Advisory | Current | Fix | Status |
|---|---|---|---|---|---|
| `@simple-git/argv-parser` (via `simple-git`) | **critical** | `VISUAL` env var omitted from unsafe-editor detection (GHSA-v5rq-49vh-5v5c) | 1.x | `simple-git` 4.3.0 | **OPEN** — breaking major |
| `zod` | high | memory exhaustion on oversized constrained collections (GHSA-mrhx-c7xc-m3w5) | 3.24 | `zod` 4.6.7 | **OPEN** — breaking major |
| `ws` | high | memory exhaustion DoS via unbounded pong responses (GHSA-37g9-w4hg-h9qr) | 8.18 | dedupe to 8.23.2 | **OPEN** — transitive; see 1c |
| `cross-spawn` | critical | command injection on Windows when spawning batch files (GHSA-ghv9-86vm-4v8m + 2 more) | 7.1.2 | patched | **REMEDIATED** by version bump |

### 1b. Attempted remediation, and why it stopped

| Action | Result |
|---|---|
| `npm audit fix` | **fails** with `Cannot read properties of null (reading 'edgesOut')` — an npm 10.8.2 bug on this workspace layout. No change made. |
| `npm update cross-spawn nanoid` | **succeeded** — `cross-spawn` 7.1.2 and `nanoid` 5.1.16 now clear their advisories. Production advisories went 5 → 4. |
| `npm install ws@^8.18.0` | **reverted.** It deduped `ws` in the lockfile but added `ws` to the root `package.json` `dependencies`, changing EamilOS's dependency surface to address a transitive dev-tool advisory. That is a cosmetic fix paying a real cost. |
| `simple-git` 3 → 4, `zod` 3 → 4 | **not attempted.** Both are breaking majors across ~12 files that import zod schemas and the git operations layer. A Phase 01 "recovery" phase is not the place for a major upgrade that could break the very paths it is meant to prove working. |

### 1c. Honest characterisation of what remains

- **`zod` and `simple-git` are real and shipping.** They are not dismissed as "dev only".
- **`ws` is likely not on the shipped runtime path** — it enters via test/tooling chains — but that is
  an inference from `npm ls`, not a proof, and it is **not** counted as resolved.
- The two critical advisories are **Windows-specific command injection** and **editor-detection**.
  Severity is real; exploitability depends on running untrusted commands/editors on Windows, which is
  exactly the platform situation the founder has not yet specified (D-07 open).

## 2. The CI security gate — DEF-014

**Defect.** `.github/workflows/ci.yml` ran:

```yaml
run: npm audit --audit-level=high || true
```

The `|| true` made the step structurally incapable of failing. CI was green while the tree carried
2 critical and 7 high advisories. This is the precise anti-pattern the directive names: *do not relax
the security gate to make CI green; a vulnerability check that cannot fail is not proof of security.*

**Repair.** Split into two steps:

```yaml
- name: Security gate — production dependencies
  run: npm audit --omit=dev --audit-level=high
- name: Security report — all dependencies (informational)
  if: always()
  run: npm audit --audit-level=high || true
```

The gate can fail and **currently does** (verified locally: exit 1). It is scoped to production
dependencies because those ship; dev-only advisories are reported but not conflated with the shipping
surface.

**This means CI is now expected to be red on the security step.** That is the honest state, not a
regression. It was green only because the check was disabled. Clearing it requires the breaking-major
upgrades in §1b, which belong to a phase that is allowed to change dependencies.

## 3. Credential and secret handling — what was and was not verified

| Item | Status |
|---|---|
| No secrets recorded in any Phase 01 document | **PASS** — no key, token or password appears in `docs/programme/phase-01/` |
| `PathValidator` blocks `.env`, private keys, `.npmrc`, `.netrc`, `credentials.json`, `service-account.json` | **PASS** — blocked-filename list, verified present and exercised by tests |
| `PathValidator` blocks names *containing* secret/credential/password/private-key | **PASS** by inspection |
| Symlink escape to a credential file outside the workspace | **CLOSED** — DEF-012; a symlink can no longer smuggle a write out of the workspace |
| `SecretManager` / `LeakDetector` behaviour | **NOT AUDITED** — present in `core/security/`, not on the Phase 01 path, not exercised |
| Credentials reach a harness process | **NOT VERIFIED** — `buildAgentEnv` was read but not validated against a real harness; CP-07 is deferred |
| No credential exposure via logs | **NOT VERIFIED** — `SecureLogger` exists and was not audited |

## 4. Process and filesystem containment — precise claims only

| Claim | True? | Precision |
|---|---|---|
| Harness discovery cannot hang forever | **Yes** | Bounded 3 s per probe, whole process group terminated. Verified with a harness that blocks |
| Discovery leaves no orphan processes | **Yes** | Verified: none survive. Probe and session stop both sweep the group |
| Session stop terminates the process tree | **Yes on POSIX** | SIGINT→SIGTERM→SIGKILL across the process group. **Windows tree kill is UNVERIFIED** — `taskkill /t /f` is not wired into `stopSession` |
| Writes through `PathValidator` stay inside the workspace | **Yes** | Including through symlinks (DEF-012). Verified end-to-end |
| **EamilOS sandboxes the harness filesystem** | **NO** | It does not. Path containment constrains *paths that pass through our validator*. A harness process can write anywhere its own OS permissions allow. **No filesystem sandboxing is claimed that the system does not enforce (MD-001 L.3).** |
| EamilOS sandboxes network access by a harness | **NO** | Not enforced, not claimed |
| Other process-spawn sites are equally safe | **Unknown** | 4 other spawn sites were **not audited**. `StagingWorkspace` was **not audited** |

## 5. Honest limitation register

1. **No real harness has ever been executed by this work.** CP-07 is deferred by founder decision
   (F-02). Every execution-adjacent claim here is about EamilOS's own plumbing under fixtures.
2. **One platform.** Linux x64 glibc, Node 20.20.2, 2 vCPU / ~2 GB. No macOS, no Windows, no ARM.
   The Windows-specific advisories in §1a are therefore unassessed for actual impact.
3. **Sequential discovery.** A blocking harness costs one 3 s bound each; 35 blocking harnesses would
   cost ~105 s. Bounded, not fast.
4. **Test isolation is scoped.** 14 stores now honour `EAMILOS_STATE_DIR`. Stores still defaulting to
   `process.cwd()` outside that set were not exhaustively enumerated — the guard test proves *this
   suite* leaves no repo-local state, not that every store everywhere is injectable.
5. **`core/verification/` contains scaffold code.** `inline-verification.ts` and
   `re-verification.ts` construct `PathValidator` against hardcoded paths (`/home/user/workspace`,
   `/workspace`) and log to console. Pre-existing; recorded, **not adopted, not repaired**.
6. **`StagingWorkspace` swallows copy errors** (`catch { }`) and skips `.git`/`node_modules`. It is a
   workspace path that was not audited.
7. **Node/npm version sensitivity.** `npm audit fix` is broken on this workspace layout with npm
   10.8.2. Remediation guidance that assumes `npm audit fix` works will mislead.
8. **No performance claims beyond measurements.** See `PERFORMANCE-BASELINE.md`; timings are from a
   shared-filesystem container and are not transferable.

## 6. Nothing in this document should be read as

- production readiness,
- a security audit,
- evidence that a real harness behaves correctly or safely,
- a claim that remaining advisories are unexploitable,
- a statement that CI is green. It is not, and §2 explains exactly why that is the correct state.
