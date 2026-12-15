# Phase 04 — Baseline and Inherited Work

**Directive:** EAMILOS-MD-004 §B, §F.
**Recorded:** 2026-12-10 · **Baseline:** `b07ae70` (Phase 03 final candidate)

---

## 1. Founder authorization (§B.1)

Progression into Phase 04 with **qualified acceptance of the Phase 03 development handoff** is recorded
as of the date the directive was issued. **Not backdated.**

| Date | Decision | Effect |
|---|---|---|
| 2026-12-10 | Phase 00 explicitly accepted | no weight |
| 2026-12-09 | Phase 01 → 02, qualified acceptance, external verification deferred | Phase 01 development accepted |
| 2026-12-10 | Phase 02 → 03, qualified acceptance | Phase 02 development accepted |
| 2026-12-10 | **Phase 03 → 04, qualified acceptance** | Phase 03 development accepted at **87 %** reported weighted completion |

**This does not establish** that Phase 03 is fully implemented, independently validated or release-ready.
CP-07 and CP-08 remain partially complete, and that fact is preserved.

## 2. Baseline verification (§B.2) — reproduced, not taken on trust

Re-run against `b07ae70` in this environment:

| Claim from the Phase 03 report | Verified |
|---|---|
| 35 catalog entries | ✅ 35 |
| 6 implemented and selectable integrations | ✅ 6 |
| 6 controlled-process verified | ✅ (synthetic fixtures) |
| 0 real-harness verified | ✅ 0 |
| 23 catalog-only · 3 unsupported · 1 blocked | ✅ |
| 837 automated tests / 137 files | ✅ 137 / 837 |
| Phase 03 demonstration 37/37 | ✅ |
| Phase 02 demonstration 33/33 | ✅ |
| Type check | ✅ 0 errors |
| Build | ✅ exit 0 |
| Production audit: 0 vulnerabilities | ✅ exit 0 |
| 179 requirements: 170/3/5/1 | ✅ (170 PASS, 3 BLOCKED, 5 DEFERRED, 1 N/A) |

**Every reported figure reproduces.** That is a stronger statement than "the report says so" — and it is
still not independent validation. No third party has examined anything.

## 3. Inherited implementation reconciliation register (§B.4)

These are **genuine implementation gaps**, not external-verification limitations.

| # | Requirement | Phase | Existing implementation | Actually missing | Impact on Phase 04 | Correction | Verification | Owner |
|---|---|---|---|---|---|---|---|---|
| I-01 | P03-AC-095/096 | 03 | `HarnessUserConfigSchema` + `resolveEffectiveConfig` | Registration path from user config → registry; validation of custom definitions | Custom harnesses can declare billing eligibility, which is a **routing authorisation bypass** | Implement validated registration with mandatory `billingEvidence` field that cannot be self-asserted | Unit + counterfactual (Workload O) | **Phase 04 (CP-01)** |
| I-02 | P03-AC-016/ETC | 03 | `CLI_AGENT_DEFINITIONS` (6) + `UNIVERSAL_AGENT_CATALOG` (35) | One invocation source | `AgentFactoryHarnessAdapter` can launch a harness with arguments the routing layer never saw | Isolate the legacy adapter behind the registry or remove its invocation args | Test that no second argv source constructs a launch | **Phase 04 (CP-01)** |
| I-03 | P03-AC-073..090 | 03 | 6 documented harnesses | 23 catalog-only entries | Reduces eligible resource pool | Backlog; implement only what Phase 04 routing needs | — | Phase 05+ |
| I-04 | P03-AC-093 | 03 | — | Declarative adapter | As above | Backlog (documented for Phase 04 §B.6) | — | Phase 05+ |
| I-05 | P03-AC-135/151 | 03 | TUI exists | Never exercised | A TUI selection path could bypass resource policy (§Q.4) | Exercise via controlled fixture; route through the same authority | Workload + test | **Phase 04 (CP-01/CP-12)** |
| I-06 | P03-AC-080 | 03 | catalog entry | Resolved identity | `deepseek-harness` cannot be routed | Remains BLOCKED; excluded from routing | — | Founder/upstream |

**No item above is classified as founder-deferred.** All are engineering work with an owner.

## 4. Deferred external verification (§B.6, §C.1) — preserved, and separated

Founder decision **F-02** stands: no harnesses installed, no accounts authenticated, no provider
credentials requested, no external AI usage incurred. Real-provider verification remains
founder-executed after Phase 12.

**The separation is the point.** §B.6 forbids converting an unresolved implementation requirement into a
founder-deferred external verification. Section 3 lists implementation work; this section lists only
what genuinely requires a real provider account.

## 5. Outstanding allocation from Phase 03 (§B.7)

Phase 03 earned **87 of 100**. The unearned 13 % of a 9 % phase is **1.17 percentage points** of the
overall programme, and it stays outstanding until CP-07 and CP-08 are completed or explicitly reconciled.

| Measure | Value |
|---|---|
| Accepted development allocation (Phases 00–03) | **26 %** |
| Earned Phase 03 checkpoint completion | **87 / 100** |
| Outstanding from Phase 03 | **1.17 pp** of programme allocation |
| Planned cumulative through Phase 04 | 35 % (on acceptance) |

## 6. Repository preservation (§B.8, §F.2)

| Item | State |
|---|---|
| Branch | `engineering/phase-04-resource-intelligence`, from `b07ae70` |
| Working tree at branch creation | clean |
| ancestry `b07ae70` | verified |
| ancestry `0b0176f` (Phase 01) | verified |
| `main` local / `origin/main` | `0f1519a` / `8abf4da`, unchanged |
| Bundles | `eamilos-phase02-…`, `eamilos-phase03-20261210-0134.bundle` |

**Nothing pushed, reviewed, merged or CI-verified.** A bundle inside this sandbox is not a durable
external backup.
