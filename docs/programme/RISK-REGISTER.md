# RISK REGISTER

**Directive:** EAMILOS-MD-000 · §D.9, §T
**Baseline:** `8abf4da` · **Opened:** 2026-12-10 · **Owner:** programme (founder for acceptance)

Permanent register. **Append-only** — risks are never deleted, only marked `CLOSED` with the evidence
that closed them. Severity = Impact × Likelihood (H/M/L).

---

## Legend

| Field | Values |
|---|---|
| Impact | `H` product unusable / data loss / billing harm / security breach · `M` major feature degraded · `L` friction |
| Likelihood | `H` expected · `M` plausible · `L` unlikely |
| Status | `OPEN` · `MITIGATING` · `ACCEPTED` (decided, documented) · `CLOSED` |

---

## A. Architectural & runtime risks

| ID | Risk | Impact | Likelihood | Existing mitigation | Required mitigation | Phase | Verification | Status |
|---|---|---|---|---|---|---|---|---|
| R-A01 | **No single authoritative execution state** — 4 competing owners; UI can disagree with reality | H | H | none | Phase 02 consolidation; one `ExecutionRuntime` | 02 | Scenario 11,12; parity suite | **OPEN** — verified present |
| R-A02 | **Cancellation does not guarantee process death** — state-only path; PTY path resolves without confirming exit | H | H | SIGKILL after 3 s, unverified | Process-death assertion + child-tree kill + `INTERRUPTED` honesty | 02 | process-table probe | **OPEN** — verified |
| R-A03 | **Pause/resume has no process effect** | M | H | none | signal-level or declared checkpoint-restart | 02 | Scenario 12 | **OPEN** — verified |
| R-A04 | **`mission run` executes nothing** (null planner) | H | **H (observed)** | none | deterministic planner (D-06) | 01/02 | Scenario 03 | **OPEN** — **observed failure** |
| R-A05 | **Verification not wired to acceptance** — "COMPLETED" can be asserted | H | H | `requireValidation` flag (decorative) | wire `core/verification`; G6 gate | 02 | Scenario 22 | **OPEN** — verified |
| R-A06 | Duplicate execution / duplicated accepted results | H | M | idempotency key, unenforced | enforcement + reconciliation | 02 | fault injection | OPEN |
| R-A07 | Terminology/class-name collisions (`MissionControl` ×3) cause wrong-module edits | M | H | none | rename in 02-WP1 | 02 | review | OPEN |
| R-A08 | Session orchestrator's hard-coded JSON system prompt fights real harnesses | M | H | none | per-harness prompt contracts | 03 | Scenario 03 | **OPEN** — verified |
| R-A09 | Orchestration overhead consumes the resources it preserves | M | M | none | §O.2 rules + benchmarks | 11 | §O.3 metrics | OPEN |

## B. Harness & provider risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-B01 | **Catalog ≠ integration** — labels unverified; user installs expecting support | H | H | none | evidence-derived status; conformance suites | 03 | **OPEN** — verified |
| R-B02 | **Auth readiness by file existence** — false positives and negatives | H | H | login-command hints | provider-authoritative probing | 03 | **OPEN** — verified |
| R-B03 | Provider CLI changes break adapters silently | H | H | version arg | pinned ranges + conformance in CI | 03 | OPEN |
| R-B04 | Two error classifiers disagree | M | M | — | single normaliser | 03 | OPEN |
| R-B05 | Harness native TUI cannot accept programmatic input (interactive-only tools) | M | H | `promptDelivery` contract | explicit `none`/interactive mode; Herdr path | 03/06 | OPEN |
| R-B06 | No custom harness registration → users blocked on catalog gaps | M | M | — | registration format | 03 | OPEN |
| R-B07 | Provider terms change; free tier withdrawn | M | M | — | policy reconfig, no hardcoded promises | 04 | OPEN |

## C. Resource / billing risks (highest commercial harm)

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-C01 | **Silent paid fallback in Free Only** | **H** | H | none — no policy exists | deterministic gate + adversarial test | 04 | **OPEN** |
| R-C02 | **Shared quota pools treated as independent** → overspend | H | H | none | `quotaPoolId` join | 04 | **OPEN** |
| R-C03 | Unknown billing treated as free | H | M | none | fail-closed `UNKNOWN` | 04 | **OPEN** |
| R-C04 | Fabricated quota/reset claims mislead users | H | M | none | `source`+`confidence` on every observation | 04 | **OPEN** |
| R-C05 | Aggressive provider polling → rate-limit bans | M | M | — | backoff+jitter, respect Retry-After | 04 | OPEN |
| R-C06 | User's existing subscription misrepresented as "free" | M | M | — | classification + UI wording | 04/10 | OPEN |
| R-C07 | Local inference described as "no cost" | L | M | — | copy discipline | 10 | OPEN |
| R-C08 | Account circumvention temptation (multi-account free farming) | H | L | — | §G.4 prohibition, negative test | 04/11 | OPEN |

## D. Continuity & state risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-D01 | Context loss on harness switch | H | H | checkpoint primitive | portable context §H.2 | 05 | OPEN |
| R-D02 | Agent-generated summaries overwrite verified evidence | H | M | — | provenance typing | 05 | OPEN |
| R-D03 | Duplicate accepted work on recovery | H | M | — | idempotent attempts | 05 | OPEN |
| R-D04 | Checkpoint corruption after crash mid-write | H | M | hash chains | atomic writes + integrity check | 05 | OPEN |
| R-D05 | Native session state cannot transfer; over-promised continuity | M | M | — | §H.5 prohibition, wording | 05/10 | OPEN |

## E. Git / workspace risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-E01 | Concurrent tasks corrupt a shared working tree | H | M | worktrees | enforced isolation | 07 | OPEN |
| R-E02 | Clean merge accepted as semantic correctness | H | M | overlap detection | mandatory verification node | 07 | OPEN |
| R-E03 | Worktree/branch leakage or orphaned workspaces | M | M | cleanup routine | reconciler + tests | 07 | OPEN |
| R-E04 | Commit provenance lost across attempts | M | M | attempt ids | provenance assertions | 07 | OPEN |
| R-E05 | `simple-git` critical advisory (editor detection) reachable via EamilOS git ops | H | M | — | upgrade (breaking) | 11 | **OPEN** — verified CVE |

## F. Distributed risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-F01 | Split-brain / two authorities | H | M | fencing tokens | partition tests | 07 | OPEN |
| R-F02 | Stale worker result accepted | H | M | lease+fence | adversarial test | 07 | OPEN |
| R-F03 | Event ordering/gap mis-recovery | M | M | sequence+dedup+replay | partition/replay tests | 07 | OPEN |
| R-F04 | Distributed complexity leaks into single-user local use | M | H | local default | keep local path independent | 07 | OPEN |

## G. Security risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-G01 | **Prompt injection via repo/agent output overrides policy** | **H** | H | none | trust boundary + adversarial suite | 11 | **OPEN** |
| R-G02 | Credential leakage via logs/exports/workflows | H | M | redaction partial | export scrubbing + tests | 11 | OPEN |
| R-G03 | Command injection when building provider argv | H | M | — | argv-only spawning, no shell, validation | 11 | OPEN |
| R-G04 | **`cross-spawn` critical — Windows command injection** | H | M | — | upgrade + Windows tests | 11 | **OPEN** — verified CVE |
| R-G05 | AI-generated workflow raises its own permissions/billing | H | M | none | policy-diff validation | 08 | OPEN |
| R-G06 | Over-claimed sandboxing/isolation | M | H | — | document actual limits (§N.3) | 10/11 | OPEN |
| R-G07 | Supply chain: 16 vulns, 3 critical, non-blocking CI gate | H | H | none effective | blocking gate + upgrades | 11 | **OPEN** — verified |
| R-G08 | No `AGENTS.md` / engineering instructions → agent drift | M | H | — | created in Phase 00 | 00 | **CLOSED** |

## H. Dependency / release risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-H01 | **`npm ci` fails on Linux/glibc** (`opencode-ai` postinstall) | H | **H (observed)** | none | fix platform resolution | 01 | **OPEN** — observed |
| R-H02 | `opencode-ai` is a heavyweight transitive native dependency for one catalog entry | M | H | — | evaluate making it optional/lazy | 01/03 | OPEN |
| R-H03 | npm registry has **1.8.3**, repo is **1.9.0** → docs install older code | H | H | — | publish or correct docs | 10/12 | **OPEN** — verified |
| R-H04 | No tags/releases; no reproducible release process in practice | M | H | release workflows defined | actually exercise them | 12 | OPEN |
| R-H05 | Release regression with no upgrade path test | M | M | — | Scenario 29 | 11 | OPEN |
| R-H06 | Native modules (`node-pty`, `better-sqlite3`) fail on some platforms | H | M | prebuilds | CI matrix + fallback | 01/11 | OPEN |
| R-H07 | **`.gitignore` ignored `*.md`** — governance, handoff and `AGENTS.md` were untrackable; programme continuity could be silently lost | **H** | **H (observed)** | none | un-ignore rules added Phase 00 | 00 | **CLOSED** — `.gitignore` amended, verified with `git check-ignore` |

## I. Herdr / external dependency risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-I01 | Upstream identity unconfirmed | M | L | strong API evidence | founder confirmation D-04 | 06 | OPEN |
| R-I02 | Pre-1.0 contract churn (v0.9.5) | M | H | — | pinned range + capability probe | 06 | OPEN |
| R-I03 | Windows support beta | M | H | — | label unverified on Windows | 06 | OPEN |
| R-I04 | Runtime derives task verdict from terminal state | H | M | §L.3 rule documented | mapping table + tests | 06 | OPEN |
| R-I05 | Herdr becomes a hard dependency | M | M | — | optional backend + headless path | 06 | OPEN |
| R-I06 | 576 open upstream issues; maintenance risk | M | M | Apache-2.0, active | monitoring | 06 | OPEN |

## J. Product / programme risks

| ID | Risk | Impact | Likelihood | Mitigation | Required | Phase | Status |
|---|---|---|---|---|---|---|---|
| R-J01 | **Documentation asserts behaviour that does not exist** (README, command audit) | H | H | none | docs match artefact; verify in 10 | 10 | **OPEN** — verified |
| R-J02 | User experience complexity (34 commands, 35 harnesses, mission/graph/loop jargon) | M | H | TUI design | progressive disclosure | 10 | OPEN |
| R-J03 | Insufficient real-world validation → false confidence | H | H | none | Phase 12 L7 evidence | 12 | OPEN |
| R-J04 | Silent scope reduction under schedule pressure | H | M | §Q.3 | change control in decision register | all | OPEN |
| R-J05 | Single-maintainer bus factor | M | M | — | AGENTS.md handoff discipline | all | OPEN |
| R-J06 | Premature feature work on unverified foundations | H | M | phase gates | enforce §Q.1 | all | OPEN |
| R-J07 | Test suite gives false confidence (628 green tests, 0 scenarios pass) | **H** | H | — | L5 evidence requirement | all | **OPEN** — verified |
| R-J08 | Agent-context loss between sessions | M | H | — | durable programme docs (Phase 00) | 00 | **CLOSED** |
| R-J09 | **Test suite not hermetic** — a test writes to a fixed repo path; suite passes once then fails on re-run | **H** | **H (observed)** | none | per-test temp dirs; no writes outside tmpdir | 01 | **OPEN** — verified, reproduced 2× |

---

## Top 10 by severity (founder attention)

| Rank | ID | One-line |
|---|---|---|
| 1 | R-C01 | Free Only mode does not exist; the product's core promise is unprotected |
| 2 | R-A05 / R-A01 | "Completed" can be asserted without evidence; no single state owner |
| 3 | R-A02 | Cancellation may not kill the process |
| 4 | R-A04 | The flagship `mission run` does zero work (observed) |
| 5 | R-G01 / R-G04 / R-G07 | Prompt injection unguarded; two critical CVEs; non-blocking gate |
| 6 | R-C02 / R-C03 | Shared pools and unknown billing → real financial harm |
| 7 | R-B01 / R-B02 | Catalog labels and auth inference mislead users |
| 8 | R-H01 | Clean install is broken on Linux/glibc |
| 9 | R-J01 / R-H03 | Documentation and npm registry disagree with the repository |
| 10 | R-J07 | 628 passing tests create confidence the product has not earned |

---

## Register discipline

- New risks appended with the next free ID; never renumbered.
- A risk may be `CLOSED` only with a reference to the test/evidence that closed it.
- `ACCEPTED` requires founder approval recorded in `DECISION-REGISTER.md`.
- Phase acceptance reviews this register and must justify leaving any `H/H` risk `OPEN`.

---

## Phase 04 additions (2026-12-10)

| Risk | Status | Basis |
|---|---|---|
| **R-C01 — Free Only mode does not exist** | **CLOSED** | Implemented as one of six policies, with unknown billing rejected and self-declared free refused. Evidence: `ResourcePolicy.test.ts`, `Counterfactual.test.ts` CF-1/CF-2. Closure is for the *implementation*; no real provider has been exercised. |
| **R-C02 — shared pools → financial harm** | **CLOSED (implementation)** | Pool ledger with single-key mapping; overlapping pools refused at construction. Evidence: `Reservations.test.ts`, CF-4, CF-11. Real shared-allowance behaviour remains unverified (V-06). |
| **R-C03 — unknown billing treated as free** | **CLOSED (implementation)** | Unknown is its own class; Free Only rejects it; evidence strength must be authoritative. Real classification remains unverified (V-01). |
| R-C04 — a reset timer used as proof of restoration | **CLOSED (implementation)** | `reset_pending` blocks; restoration requires an observation; a second unconfirmed wait is refused. |
| R-C05 — partial work rerun after a recoverable failure | **CLOSED (implementation)** | Partial-work check precedes all retry logic. |
| **R-C06 — TUI bypasses resource policy** | **CLOSED IN IMPLEMENTATION (CP-01, 2026-12-10)** | P04-D-02. The TUI can dispatch without any billing or allowance evaluation. Was the highest-severity open risk entering Phase 05 (FD-004 item 2). Repaired in CP-01 and recorded expanded: the bypass was **product-wide** — no shipped path constructed a router, so the CLI and mission paths were equally ungated. Evidence: `phase-05/CP-01-BASELINE-AND-INHERITED-CORRECTION.md`. The residual risk is a future entry point being added **without** an authority, which is now the thing to watch. |
| R-C07 — two spending ceilings, one ignored | **OPEN, NEW, P2** | P04-D-08. A founder setting a limit on an account record has no effect under Budget Controlled. |
| R-J07 — passing tests create unearned confidence | **AMENDED** | Now 1047 tests / 153 files. The risk is **larger**, not smaller: more passing tests, and still 0 real-harness verification. Recorded so the count is not mistaken for evidence. |

---

## Phase 05 risks

| ID | Sev | Risk | Status |
|---|---|---|---|
| R-05-01 | **HIGH** | A continuity layer that grows large enough to become an authority — asserting verification, granting approval, or authorising its own continuation. Realised once: `P05-D-07`, where `P05-AC-058`'s guard existed but was never called. | **CLOSED** — guard enforced at the single write path; rejected by design elsewhere (`reconstructContext` accepts no harness claims; `assertNoRecursiveSummary` throws; no CLI command acts) |
| R-05-02 | HIGH | Silent context loss masked by a fluent continuation: a harness answers plausibly from a fresh session and nobody notices the mission was lost. | **MITIGATING** — native resume requires confirmed session identity; unconfirmed responses fall back. Residual: a real harness could still do this and we cannot test it (0 real-harness) |
| R-05-03 | HIGH | Recursive summary degradation across many hops. | **CLOSED** — every continuation rebuilt from authoritative state; `assertNoRecursiveSummary` throws on a context derived from another context |
| R-05-04 | **HIGH** | Two processes writing one working tree after an unobserved termination. | **CLOSED** — no `assumed` termination variant; unknown ownership blocks recovery; handoff refuses on timeout |
| R-05-05 | MEDIUM | A checkpoint store that cannot reload its own writes, manufacturing false corruption during recovery. | **CLOSED** — `P05-D-05`; hash the persisted form; write→reopen→verify tests |
| R-05-06 | MEDIUM | Mandatory constraints silently dropped by budgeting. | **CLOSED** — `P05-D-10`; mandatory floor reserved once; impossible budget refuses loudly |
| R-05-07 | MEDIUM | Prompt injection through untrusted repository text. | **MITIGATING** — untrusted material fenced with provenance and structurally excluded from objective/constraints; residual risk is harness-side, untestable here |
| R-05-08 | MEDIUM | Handoff and recovery are complete but unwired, so a user may believe switching works. | **OPEN** — stated in the integration matrix, the final report and the Phase 06 handoff |
| R-05-09 | LOW | O(n²) checkpoint writes degrade long missions. | **CLOSED** — `P05-D-09`; 17.11 → 2.40 ms/op |
