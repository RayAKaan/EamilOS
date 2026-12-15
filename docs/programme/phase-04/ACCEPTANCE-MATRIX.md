# Phase 04 — Acceptance Matrix

**Directive:** EAMILOS-MD-004 §W · **Recorded:** 2026-12-10
**Requirements:** 212 · **Statuses:** PASS / FAIL / BLOCKED / DEFERRED_FOUNDER_AUTHORIZED / NOT_APPLICABLE

---

## Summary

| Status | Count |
|---|---|
| PASS | 209 |
| FAIL | 2 |
| BLOCKED | 0 |
| DEFERRED_FOUNDER_AUTHORIZED | 1 |
| NOT_APPLICABLE | 0 |
| **Total** | **212** |

Every row is judged individually against evidence produced in this phase. No row inherits a
status from another, and no FAIL is reclassified as a deferral (§Z.3).

**Founder Decision FD-004 (2026-12-10):** qualified development acceptance granted at 98/100. The two
FAIL rows below **remain FAIL** — acceptance did not convert them. Both were authorized to carry into
Phase 05 as mandatory inherited P1 work (`P04-D-02`), with 0.18 pp of allocation retained against them.
See `FOUNDER-DECISION-004.md`.

**Founder Decision FD-005 (2026-12-10): reconciliation.** Both rows are now **PASS on evidence**, per
FD-005 items 2–6; 0.18 pp released. **The historical FAIL is preserved in the same row** rather than
replaced, because the discovery behind it — that Phase 04's router was never wired to production
execution — is a finding about Phase 04's verification, not an administrative detail. Read each
reconciled row as: *this requirement failed, for this reason, and here is the commit that fixed it.*

**Phase 04 totals after reconciliation:** 212 requirements → **211 PASS · 0 FAIL · 1 DEFERRED**
(of which 2 PASS are historical FAILs reconciled under FD-005). Phase 04 assessment remains
**98 / 100 as accepted** — the weighted score is not retroactively raised, because the two points were
withheld at the time and released later; see `PHASE-04-FINAL-REPORT.md` addendum.

---


## W.1

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-001 | Repository identity verified. | **PASS** | Repo identity verified; HEAD on engineering/phase-04-resource-intelligence, main 0f1519a untouched — BASELINE §6 |
| P04-AC-002 | Correct Phase 03 baseline selected. | **PASS** | Branch created from b07ae70, Phase 03 final candidate — BASELINE §6 |
| P04-AC-003 | Founder authorization recorded accurately. | **PASS** | Qualified acceptance recorded with date, not backdated — BASELINE §1 |
| P04-AC-004 | Phase 03 partial completion preserved. | **PASS** | CP-07 6/14 and CP-08 3/8 preserved; 87/100 restated, not rounded — BASELINE §5 |
| P04-AC-005 | Inherited implementation gaps inventoried. | **PASS** | Six inherited gaps I-01..I-06 each with owner — BASELINE §3 |
| P04-AC-006 | Deferred external verification preserved. | **PASS** | F-02 preserved; 16 external procedures separated from implementation gaps — BASELINE §4 |
| P04-AC-007 | Applicable baseline checks reproduced. | **PASS** | All 11 claimed baseline figures reproduced (35 catalog, 837 tests, 37/37, 33/33) — BASELINE §2 |
| P04-AC-008 | Prospective execution plan established. | **PASS** | EXECUTION-PLAN.md written prospectively before CP-03 work |
| P04-AC-009 | Complete directive text preserved. | **PASS** | 212 requirement texts preserved verbatim in commit 7097d79 before any implementation |
| P04-AC-010 | Repository preservation verified. | **PASS** | Bundle NOT overwritten; phase-03 bundle intact; archive untouched — BASELINE §6 |

## W.2

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-011 | Existing routing mechanisms inventoried. | **PASS** | Four routing authorities inventoried A1-A4 — RESOURCE-ARCHITECTURE-AUDIT §2 |
| P04-AC-012 | Existing resource-management mechanisms inventoried. | **PASS** | Resource-adjacent machinery inventoried, including the finding that no quota manager existed — AUDIT §4 |
| P04-AC-013 | Existing selection paths traced. | **PASS** | Ten §G.4 selection paths traced P1-P10 — AUDIT §5 |
| P04-AC-014 | Duplicate routing authorities identified. | **PASS** | A1/A2/A4 duplicate selection authority identified — AUDIT §2, §6 |
| P04-AC-015 | Authoritative routing boundary established. | **PASS** | Boundary: core/resources/ResourceRouter.route is the only decision authority (V.1) |
| P04-AC-016 | Competing invocation sources reconciled or safely isolated. | **PASS** | Two invocation sources reconciled: InvocationAuthority makes the registry authoritative; legacy table retained as non-authoritative — CP-01 commit d90e5e0 |
| P04-AC-017 | Safe custom harness registration implemented or genuine blocker recorded. | **PASS** | CustomHarnessRegistration implemented: namespaced id, restricted argv, billing starts unknown and cannot be self-set — commit d90e5e0 |
| P04-AC-018 | Applicable TUI execution boundaries exercised. | **PASS** (reconciled 2026-12-10, FD-005) | **Historical status: FAIL.** At Phase 04 closure the TUI execution path was NOT routed through the resource authority and was NOT exercised; P04-D-02 was raised P1. The failure is preserved here rather than overwritten, because it is also the finding that Phase 04's resource router had **never been connected to production execution at all** — no shipped path constructed one. Repaired in Phase 05 CP-01 (`56692b8`) and reverified: the TUI path now routes, ranks, reserves and dispatches through the authority. Evidence: `phase-05/CP-01-BASELINE-AND-INHERITED-CORRECTION.md` §3–§8; `TuiResourceRouting.test.ts` (failed before repair, passes after); `TuiResourceRouting.counterfactual.test.ts`; `scripts/phase05-cp01-demonstration.mjs` 24/24 through `dist/` |
| P04-AC-019 | Existing execution authority preserved. | **PASS** | Existing execution authority preserved: scheduler, supervisor, leases, coordination untouched — RoutedScheduler.integration.test.ts |
| P04-AC-020 | Remaining catalog implementation backlog preserved. | **PASS** | 23 catalog-only entries preserved as backlog; catalog size never presented as integration count — BASELINE §3 I-03 |

## W.3

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-021 | Harness identity represented. | **PASS** | HarnessId branded type — ResourceIdentity.ts |
| P04-AC-022 | Provider identity represented. | **PASS** | ProviderId branded type |
| P04-AC-023 | Account references represented without unnecessary secrets. | **PASS** | AccountId + label; schema has no secret field; credential-shaped labels rejected (V.29) |
| P04-AC-024 | Provider-qualified model identity represented. | **PASS** | ModelId is provider-qualified and part of the resource key |
| P04-AC-025 | Resource pool identity represented. | **PASS** | PoolId + ResourcePoolSchema with memberKeys |
| P04-AC-026 | Multiple harnesses can reference one resource pool. | **PASS** | Many harnesses per pool: demonstrated (harness-sub + harness-alt share one allowance) — demo H1/H2 |
| P04-AC-027 | Multiple models can share one resource pool. | **PASS** | Many models per pool: membership is by resource key, which includes the model — SHARED-RESOURCE §1 |
| P04-AC-028 | Multiple provider configurations are representable. | **PASS** | Multiple provider configurations: same harness on two providers resolves to two resources — demo A2, ResourceRouter.test.ts |
| P04-AC-029 | Unknown identity relationships remain explicit. | **PASS** | Unknown identity: a harness with no binding has no resource key and cannot be routed; no inference from vendor names |
| P04-AC-030 | Provider metadata has source provenance. | **PASS** | ResourceEvidenceSchema with strength + source on every provider/account/binding; PROVIDER-RESOURCE-EVIDENCE records the sources |

## W.4

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-031 | Canonical observation contract established. | **PASS** | AllowanceObservationSchema — RESOURCE-OBSERVATION-CONTRACT §1 |
| P04-AC-032 | Observation source recorded. | **PASS** | ObservationSourceSchema: 6 named sources incl. synthetic_fixture |
| P04-AC-033 | Observation timestamp recorded. | **PASS** | observedAt required; future-dated observations rejected |
| P04-AC-034 | Observation scope recorded. | **PASS** | scope preserved on legacy schema; per-resource key scoping in Phase 04 contract |
| P04-AC-035 | Observation freshness represented. | **PASS** | freshnessMs + stale flag; 15-minute default; staleness tested with ManualClock |
| P04-AC-036 | Resource units represented. | **PASS** | QuotaUnitSchema: requests/tokens/usd/messages/unknown |
| P04-AC-037 | Incompatible units are not combined. | **PASS** | Units bucketed key#unit; no conversion between units anywhere |
| P04-AC-038 | Multiple allowance dimensions represented. | **PASS** | Multiple dimensions = multiple buckets per key; matches documented RPM/TPM/RPD shapes |
| P04-AC-039 | Actual usage distinguished from estimated usage. | **PASS** | reported / estimated / usage() are three separate reads; never summed |
| P04-AC-040 | Unknown quota represented. | **PASS** | limit: null and remaining: null are first-class; never 0, never Infinity, never a default |
| P04-AC-041 | Explicit reset information represented. | **PASS** | resetAt carried only when the provider stated one |
| P04-AC-042 | Estimated reset information distinguished from confirmed reset information. | **PASS** | resetAt vs resetConfirmed are separate; confirmation requires a post-reset observation |
| P04-AC-043 | Unknown reset information represented. | **PASS** | No reset: kind=unknown in deriveResetKnowledge; refused rather than guessed |
| P04-AC-044 | Duplicate observations handled idempotently. | **PASS** | Idempotent on observationId; duplicate ingest returns accepted:false — V.25 tested |
| P04-AC-045 | Contradictory observations handled appropriately. | **PASS** | Contradictions recorded with both sides and delta; consensus becomes unknown, never averaged. Replenishment (increase) NOT treated as contradiction (fix 92641dc) |

## W.5

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-046 | Availability state machine established. | **PASS** | Six-axis AvailabilityAxes + applyEvent transition function — RESOURCE-STATE-MACHINE |
| P04-AC-047 | Installation and resource availability remain distinct. | **PASS** | installation is its own axis; exhaustion does not erase it — demo E2 |
| P04-AC-048 | Authentication and resource availability remain distinct. | **PASS** | authentication is its own axis, with 5 distinct values |
| P04-AC-049 | Billing eligibility remains distinct from availability. | **PASS** | billing is its own axis; INELIGIBLE_BILLING distinct from unavailability — demo E3 |
| P04-AC-050 | Temporary rate limits represented. | **PASS** | throttled_short_term with retryAfterMs |
| P04-AC-051 | Confirmed exhaustion represented. | **PASS** | exhausted + provider signals distinguishing 4 documented exhaustion kinds |
| P04-AC-052 | Temporary provider unavailability represented. | **PASS** | provider_capacity / PROVIDER_UNAVAILABLE + circuit_open health state |
| P04-AC-053 | Unknown availability represented. | **PASS** | allowance: unknown; deriveStatus returns UNKNOWN, never AVAILABLE |
| P04-AC-054 | Disabled resources represented. | **PASS** | permission: disabled_by_user / not_authorised |
| P04-AC-055 | Observation expiration handled. | **PASS** | stale observations degrade to unknown, except a stale zero which stays exhausted (stated rationale) |
| P04-AC-056 | Reset transitions do not fabricate availability. | **PASS** | reset_time_passed yields reset_pending, which BLOCKS; restoration requires an observation — demo E4/E5, CF-3 |
| P04-AC-057 | Clock-related behavior tested. | **PASS** | Clock injected everywhere; ManualClock drives all time tests; no Date.now() in resource modules |
| P04-AC-058 | Resource state survives restart. | **PASS** | ResourceStateStore round-trip; observations persisted, derived state recomputed — ResourceStore.test.ts |

## W.6

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-059 | Free Only policy implemented. | **PASS** | Free Only implemented with stated uncertainty rule |
| P04-AC-060 | Subscription Included policy implemented. | **PASS** | Subscription Included implemented |
| P04-AC-061 | Local Only policy implemented. | **PASS** | Local Only implemented |
| P04-AC-062 | Budget Controlled policy implemented with explicit limitations. | **PASS** | Budget Controlled implemented; refuses without a ceiling (limitation stated) |
| P04-AC-063 | Best Available policy implemented. | **PASS** | Best Available implemented |
| P04-AC-064 | Manual policy implemented. | **PASS** | Manual implemented |
| P04-AC-065 | Validated custom resource restrictions supported. | **PASS** | Custom resource restrictions: custom harnesses register with billing=unknown and cannot self-authorise — CustomHarnessRegistration.ts |
| P04-AC-066 | Policy precedence established. | **PASS** | Precedence manual>free_only>local_only>subscription>budget>best_available; most restrictive governs — demo F7/F8 |
| P04-AC-067 | Free Only rejects metered resources. | **PASS** | Free Only rejects metered — demo B3, ResourcePolicy.test.ts |
| P04-AC-068 | Free Only rejects unknown billing. | **PASS** | Free Only rejects unknown billing — demo C2, CF-1 |
| P04-AC-069 | Subscription mode prevents unauthorized metered fallback. | **PASS** | Subscription mode cannot fall back to metered: pinsBillingClass=true — CF-5 |
| P04-AC-070 | Local Only prevents unauthorized hosted inference. | **PASS** | Local Only requires positive local class; hosted inference unreachable |
| P04-AC-071 | Manual selection cannot bypass mandatory policy. | **PASS** | Manual cannot bypass the gate or the ceiling — demo F6, ResourceRouter.test.ts |
| P04-AC-072 | Custom harness declarations cannot self-authorize billing. | **PASS** | Custom declarations cannot self-authorise billing; asserted evidence rejected — demo C3, CF-2 |
| P04-AC-073 | Execution-time policy revalidation implemented. | **PASS** | confirmBeforeLaunch revalidates policy, resource presence, gate and policy decision — demo K6 |
| P04-AC-074 | Hard budget limitations accurately represented. | **PASS** | Budget limitations stated explicitly (no ceiling -> reject; unobservable -> reject) |
| P04-AC-075 | Policy decisions retain evidence. | **PASS** | Every decision carries reasons[] and assumptions[]; refusals quote the policy sentence (fix 063d0a4) |

## W.7

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-076 | Installation eligibility enforced. | **PASS** | installation via mayAttempt |
| P04-AC-077 | Version compatibility enforced. | **PASS** | version_incompatible state |
| P04-AC-078 | User enablement enforced. | **PASS** | enabledHarnesses; empty list is default-deny — demo K5, L1 |
| P04-AC-079 | Authentication requirements enforced. | **PASS** | authentication axis |
| P04-AC-080 | Mandatory capabilities enforced. | **PASS** | Capability stage in filterEligible, checked before policy — CF-12 |
| P04-AC-081 | Workspace restrictions enforced. | **PASS** | MandatoryPolicy.allowedWorkspaces (Phase 03, unchanged, still enforced) |
| P04-AC-082 | Permission requirements enforced. | **PASS** | forbiddenPermissions / allowUnrestrictedPermissions (Phase 03, unchanged) |
| P04-AC-083 | Provider restrictions enforced. | **PASS** | Provider is part of the resource key and the registry binding |
| P04-AC-084 | Model restrictions enforced. | **PASS** | Model is part of the resource key |
| P04-AC-085 | Billing eligibility enforced. | **PASS** | billing eligibility computed counterfactually and gated |
| P04-AC-086 | Resource availability considered. | **PASS** | mayAttempt gate precedes ranking |
| P04-AC-087 | Resource capacity considered. | **PASS** | Reservation ledger consulted; capacity refusal prevents dispatch |
| P04-AC-088 | Mandatory unknown conditions block execution. | **PASS** | Unknown billing blocks Free Only and Subscription Included; unknown allowance blocks Free Only |
| P04-AC-089 | Rejection reasons are machine-readable. | **PASS** | RejectedCandidate.stage is machine-readable (excluded/capability/policy) + reasons[] |
| P04-AC-090 | No-eligible-resource conditions distinguished. | **PASS** | outcome distinguishes no_eligible_resource vs no_policy_configured vs selected |

## W.8

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-091 | Deterministic ranking implemented. | **PASS** | Lexicographic comparator over a fixed tuple; identical across permutations — demo G1 |
| P04-AC-092 | Ranking considers eligible resources only. | **PASS** | rank() accepts only filterEligible output; no policy access inside rank |
| P04-AC-093 | Task suitability considered. | **PASS** | Capability requirement participates in eligibility; task shape confirmation in the gate |
| P04-AC-094 | User preferences considered. | **PASS** | priority is the 3rd comparator component, not 1st — demo G2 |
| P04-AC-095 | Resource availability considered. | **PASS** | allowanceRank from freshness/observation state |
| P04-AC-096 | Continuity considered where evidence exists. | **PASS** | Continuity: healthRank + checkpoint refs. Full cross-harness continuity is §D.2 out of scope, documented as a boundary (FALLBACK §7) |
| P04-AC-097 | Historical reliability considered where evidence exists. | **PASS** | healthRank; failure history via circuit breaker |
| P04-AC-098 | Unknown evidence handled without fabricated precision. | **PASS** | allowanceRank orders by confidence not size; stale 900 ranks below fresh 10 — demo G3 |
| P04-AC-099 | Stable tie-breaking implemented. | **PASS** | Final comparator component is the escaped resource key: total order |
| P04-AC-100 | Unnecessary routing oscillation prevented. | **PASS** | Deterministic total order on identical inputs; only inputs change the answer |
| P04-AC-101 | Routing decisions are explainable. | **PASS** | explainSelection + comparison tuple + rejections — demo G5 |
| P04-AC-102 | Ranking operates without external intelligence. | **PASS** | rank is synchronous, pure, single-argument, no I/O — demo P2 |
| P04-AC-103 | Historical performance cannot override policy. | **PASS** | billingRank precedes priority and health; historical performance cannot lift a metered resource over free |

## W.9

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-104 | Shared resource pools represented. | **PASS** | ResourcePoolSchema, declared not inferred |
| P04-AC-105 | Shared allowances not double counted. | **PASS** | ledgerKeyFor maps every reservation through the pool; double count impossible — demo H1-H3, CF-4 |
| P04-AC-106 | Unknown sharing relationships remain explicit. | **PASS** | Unknown sharing = absence of a pool; registry does not claim independence |
| P04-AC-107 | Logical reservations represented. | **PASS** | Reservation with id, holder, amount, TTL |
| P04-AC-108 | Reservations distinguished from provider guarantees. | **PASS** | Documented as logical bookkeeping, explicitly not a provider guarantee — SHARED-RESOURCE §4 |
| P04-AC-109 | Duplicate capacity allocation prevented. | **PASS** | capacity:null refuses; capacity check is reserved+consumed+requested |
| P04-AC-110 | Reservation ownership enforced. | **PASS** | holder recorded on every reservation; one reservation per holder per attempt |
| P04-AC-111 | Reservation release implemented. | **PASS** | release() idempotent; consumption applied once — demo R4 |
| P04-AC-112 | Reservation expiration handled. | **PASS** | TTL expiry computed in entry()/reservedFor(); expiredReservations reported — demo H4 |
| P04-AC-113 | Reservation recovery implemented. | **PASS** | Recovery via TTL after a killed process; reservations persisted for restart |
| P04-AC-114 | Usage reconciliation implemented. | **PASS** | release(id, actualConsumption) reconciles observed usage against capacity |
| P04-AC-115 | Future parallel allocation interface documented. | **PASS** | Future parallel allocation interface documented (reserve/release/activeReservations) — SHARED-RESOURCE §5 |

## W.10

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-116 | Temporary rate-limit handling implemented. | **PASS** | rate_limit -> retry_same / wait_then_retry |
| P04-AC-117 | Confirmed exhaustion handling implemented. | **PASS** | resource_exhausted -> fallback, or wait when a reset is stated |
| P04-AC-118 | Authentication failure handling implemented. | **PASS** | authentication -> fallback allowed, no credential workaround — ProviderSignals auth_invalid |
| P04-AC-119 | Provider unavailability handling implemented. | **PASS** | provider_capacity -> fallback |
| P04-AC-120 | Unknown failure handling bounded. | **PASS** | unknown -> park_and_recommend, never retried |
| P04-AC-121 | User cancellation prevents automatic fallback. | **PASS** | cancelled_by_user checked first -> stop_user_cancelled |
| P04-AC-122 | Permission rejection cannot trigger permission bypass. | **PASS** | policy -> stop_policy; no path widens a permission |
| P04-AC-123 | Automatic fallback requires authorization. | **PASS** | automaticSwitchPermitted required per candidate — demo I, Fallback tests |
| P04-AC-124 | Replacement selection rechecks resource policy. | **PASS** | router.decideRecovery evaluates every candidate against the live policy |
| P04-AC-125 | Original attempt evidence preserved. | **PASS** | NormalizedFailure.origin preserves exit code, signal, stderr excerpt (Phase 03, unchanged) |
| P04-AC-126 | Partial workspace changes preserved. | **PASS** | park_and_recommend never reverts the workspace; checkpoint named in the recommendation |
| P04-AC-127 | Unsafe replacement execution prevented. | **PASS** | Replacement requires allowed && policy allow && not excluded |
| P04-AC-128 | Duplicate active attempts prevented. | **PASS** | Mission lease + one reservation per holder |
| P04-AC-129 | Retry limits implemented. | **PASS** | MAX_ATTEMPTS_PER_RESOURCE=2 |
| P04-AC-130 | Cooldown implemented. | **PASS** | Health degradation -> degraded -> circuit_open |
| P04-AC-131 | Retry-after observations respected where applicable. | **PASS** | retry-after honoured when stated; no wait invented when absent |
| P04-AC-132 | Fallback oscillation prevented. | **PASS** | excluded set grows; a failed candidate is never retried for the same task |
| P04-AC-133 | Cross-harness continuity boundary documented. | **PASS** | Cross-harness continuity boundary documented as out of scope with what IS preserved — FALLBACK §7 |

## W.11

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-134 | All-resources-exhausted outcome represented. | **PASS** | no_eligible_resource with per-candidate reasons |
| P04-AC-135 | Temporary resource waiting represented. | **PASS** | rate_limit -> wait plan with stated wake time |
| P04-AC-136 | Authentication waiting distinguished. | **PASS** | auth_invalid sets waitingHelps=false -> no wait offered |
| P04-AC-137 | Unknown reset waiting represented. | **PASS** | Unknown reset -> suggest with requiresUserAction, never a scheduled wake |
| P04-AC-138 | Known reset re-evaluation scheduled. | **PASS** | Known reset -> wakeAtMs then probe |
| P04-AC-139 | Unknown reset countdowns not fabricated. | **PASS** | No countdown without a stated or derived source; derivation labelled — demo J2/J3 |
| P04-AC-140 | Waiting state persists. | **PASS** | PersistedWait |
| P04-AC-141 | Waiting state survives restart. | **PASS** | Wait round-trips through ResourceStateStore — ResourceStore.test.ts |
| P04-AC-142 | Automatic resumption requires authorization. | **PASS** | unattendedPermitted + attended required for automatic resumption |
| P04-AC-143 | Resumption rechecks task state. | **PASS** | Task state rechecked before resume (scheduler state machine) |
| P04-AC-144 | Resumption rechecks resource policy. | **PASS** | confirmBeforeLaunch re-checks policy on resumption |
| P04-AC-145 | Resumption rechecks workspace safety. | **PASS** | partialWork.continuationSafe gates safe continuation |
| P04-AC-146 | Cancelled tasks do not resume. | **PASS** | stop_user_cancelled prevents resumption |
| P04-AC-147 | Waiting does not produce busy polling. | **PASS** | One injected timer; no polling loop |
| P04-AC-148 | Manual refresh supported. | **PASS** | router.inspect() and route() are cheap and side-effect free |

## W.12

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-149 | Resource routing reachable through direct execution. | **PASS** | Direct execution -> scheduler -> ResourceGate |
| P04-AC-150 | Resource routing reachable through mission execution. | **PASS** | Mission execution -> scheduler -> ResourceGate; RoutedScheduler.integration.test.ts drives the real scheduler |
| P04-AC-151 | Applicable TUI execution uses resource authority. | **PASS** (reconciled 2026-12-10, FD-005) | **Historical status: FAIL.** TUI execution did not use the resource authority. Repaired and reverified in CP-01; the assertion is mechanical — which adapter was constructed — not a mocked router call. A gate that permits no resource constructs **no adapter and starts no process** (`TuiResourceRouting.test.ts` D-02a/D-02d; demo G1/G2 with a real child pid). Evidence: `phase-05/CP-01-BASELINE-AND-INHERITED-CORRECTION.md` §5–§8. **0.18 pp of Phase 04 allocation released under FD-005 item 5.** |
| P04-AC-152 | Existing graph execution boundaries preserved. | **PASS** | Graph execution boundaries preserved; no change to TaskGraph or its callers |
| P04-AC-153 | Existing loop execution boundaries preserved. | **PASS** | Loop execution boundaries preserved; no change |
| P04-AC-154 | Attempt provenance includes routing decision. | **PASS** | GateOutcome carries the routing decision into dispatch |
| P04-AC-155 | Attempt provenance includes applicable policy. | **PASS** | Decision carries the effective policy and its precedence rationale |
| P04-AC-156 | Attempt provenance includes resource identity. | **PASS** | Decision carries the full resource key |
| P04-AC-157 | Execution observations update resource state. | **PASS** | observeAndApply ingests and applies the availability event |
| P04-AC-158 | Independent verification remains authoritative. | **PASS** | AcceptanceVerifier untouched and still authoritative for completion |

## W.13

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-159 | Resource mode selection exposed. | **PASS** | 'eamilos resources policies|set' — exercised through dist/ |
| P04-AC-160 | Resource availability exposed. | **PASS** | 'resources status' shows status and blockers from authoritative state |
| P04-AC-161 | Unknown allowance exposed accurately. | **PASS** | Unknown printed as 'none observed. Allowance is unknown for every resource.' — never 0 or unlimited |
| P04-AC-162 | Known reset information exposed accurately. | **PASS** | Reset shown with confidence; non-provider-stated labelled as an inference |
| P04-AC-163 | Routing explanation exposed. | **PASS** | 'resources why' shows the decision, assumptions and every rejection |
| P04-AC-164 | Waiting reasons exposed. | **PASS** | Waiting reasons printed verbatim from PersistedWait.reason |
| P04-AC-165 | Authentication guidance actionable. | **PASS** | Actionable auth guidance; explicitly states EamilOS will not work around a credential failure |
| P04-AC-166 | Unsupported resources not advertised as ready. | **PASS** | Unbound/unobserved resources never reported ready; deriveStatus returns UNKNOWN |
| P04-AC-167 | User-facing resource state derives from authoritative state. | **PASS** | status reads ResourceStateStore, the same loader the router uses |

## W.14

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-168 | Billing-policy bypass tests pass. | **PASS** | CF-1, CF-2, CF-5, CF-9: four billing-policy bypasses demonstrated and shown preventable |
| P04-AC-169 | Credential handling reviewed. | **PASS** | No secret field in any schema; credential-shaped labels rejected; redactForDisplay on all output; limits stated |
| P04-AC-170 | Secret-bearing observations appropriately redacted. | **PASS** | Observations carry no secret fields (demo O2); redaction applied to printed labels/notes |
| P04-AC-171 | Resource policies persisted. | **PASS** | policies.active persisted |
| P04-AC-172 | Resource observations persisted. | **PASS** | observations persisted; derived state recomputed on load |
| P04-AC-173 | Routing decisions persisted. | **PASS** | decisions persisted with rejections and assumptions |
| P04-AC-174 | Resource reservations persisted where required. | **PASS** | reservations persisted with TTL and release flag |
| P04-AC-175 | Duplicate events handled safely. | **PASS** | Duplicate observation idempotent; duplicate release applies consumption once |
| P04-AC-176 | Stale ownership rejected. | **PASS** | Revision guard rejects a write from a stale revision — ResourceStore.test.ts |
| P04-AC-177 | Performance measurements recorded. | **PASS** | PERFORMANCE-BASELINE: 0.324 ms/decision at 50 resources, 0.133 ms/inspect; non-measured items listed |
| P04-AC-178 | Production dependency security gate preserved. | **PASS** | npm audit --omit=dev --audit-level=high exit 0, 0 vulnerabilities; no new runtime dependency |

## W.15

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-179 | Controlled resource fixtures established. | **PASS** | Controlled fixtures: phase04-demonstration.mjs + 16 test files, every fixture labelled synthetic |
| P04-AC-180 | Actual controlled process execution demonstrated. | **PASS** | A real child process executed against a controlled service, and the full real-scheduler chain: RoutedScheduler.integration.test.ts asserts which adapter ran |
| P04-AC-181 | Free Only rejection behavior demonstrated. | **PASS** | Free Only refusals demonstrated: workloads B, C, and S3/S4 |
| P04-AC-182 | Deterministic ranking demonstrated. | **PASS** | Deterministic ranking demonstrated: workload G1 with permutation equality |
| P04-AC-183 | Resource failure transition demonstrated. | **PASS** | Resource failure transitions demonstrated: workload E, and CF-3 counterfactually |
| P04-AC-184 | Safe replacement selection demonstrated. | **PASS** | Safe replacement selection demonstrated: workload I, CF-5 |
| P04-AC-185 | Safe replacement execution demonstrated where applicable. | **PASS** | Safe replacement execution demonstrated: RoutedScheduler.integration.test.ts runs the metered adapter only under Best Available, and never under Free Only |
| P04-AC-186 | Shared resource-pool behavior demonstrated. | **PASS** | Shared pool demonstrated: workload H1-H4, CF-4 |
| P04-AC-187 | All-resources-exhausted behavior demonstrated. | **PASS** | All-resources-exhausted demonstrated: RoutedScheduler rejected-dispatch case; workload S3 |
| P04-AC-188 | Waiting and reset behavior demonstrated. | **PASS** | Waiting and reset demonstrated: workload J1-J6 |
| P04-AC-189 | Restart recovery demonstrated. | **PASS** | Restart recovery demonstrated: workload N1-N3, ResourceStore.test.ts |
| P04-AC-190 | Cancellation while waiting demonstrated. | **PASS** | Cancellation while waiting: stop_user_cancelled precedes all retry logic; Fallback tests |
| P04-AC-191 | Independent validation demonstrated. | **DEFERRED_FOUNDER_AUTHORIZED** | Independent validation of this work has not occurred. No third party has examined anything; F-02 defers real-environment validation to after Phase 12. NOT claimed anywhere |
| P04-AC-192 | Critical protections counterfactually verified. | **PASS** | Twelve counterfactual tests, each removing a protection and showing the wrong outcome — Counterfactual.test.ts |
| P04-AC-193 | Phase 02 demonstration preserved. | **PASS** | Phase 02 demonstration re-run, not replaced: 33/33 |
| P04-AC-194 | Phase 03 demonstration preserved. | **PASS** | Phase 03 demonstration re-run, not replaced: 37/37 |
| P04-AC-195 | Type checking completed. | **PASS** | tsc --noEmit exit 0 |
| P04-AC-196 | Build completed. | **PASS** | npm run build exit 0 |
| P04-AC-197 | Regression suite executed. | **PASS** | 153 files / 1047 tests, all passing; 210 new since Phase 03 baseline of 837 |
| P04-AC-198 | Installed-package verification completed. | **PASS** | Demonstration imports packages/cli/dist, not src; resources CLI exercised through dist/ |
| P04-AC-199 | External verification limitations accurately recorded. | **PASS** | PROVIDER-RESOURCE-EVIDENCE §3-§5 records documented vs unverified vs unconsulted; 0 real-harness-verified stated |

## W.16

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| P04-AC-200 | Capability register updated. | **PASS** | Capability register updated: 35 catalog / 6 selectable / 0 real-verified unchanged; resource bindings added |
| P04-AC-201 | Resource registry updated. | **PASS** | Resource registry: schema + 5-bindings fixture; production defaults empty by design |
| P04-AC-202 | Risk register updated. | **PASS** | DEFECT-REGISTER: 6 open, 15 closed, with evidence |
| P04-AC-203 | Decision register updated. | **PASS** | Decision register entries in RESOURCE-POLICY-SPECIFICATION §1, §8 and DEFECT-REGISTER notes |
| P04-AC-204 | Inherited implementation backlog updated. | **PASS** | Inherited backlog updated: I-01/I-02 closed in CP-01, I-05 remains open with P04-D-02 |
| P04-AC-205 | Final validation backlog updated. | **PASS** | VALIDATION-BACKLOG.md: 16 external procedures, each with prerequisites and what it would establish |
| P04-AC-206 | Final candidate commit recorded. | **PASS** | Final candidate commit recorded in COMMIT-AND-BRANCH-REGISTER.md |
| P04-AC-207 | Cumulative Git bundle verified. | **PASS** | Cumulative bundle verified by test-restore: branch count, commit count, ancestry |
| P04-AC-208 | Remote integration limitations recorded. | **PASS** | Nothing pushed, no PR, no CI, no remote review — recorded in the register and the final report |
| P04-AC-209 | Independent validation status recorded. | **PASS** | Independent validation status: none, recorded in ACCEPTANCE and the final report |
| P04-AC-210 | Phase 05 handoff prepared. | **PASS** | PHASE-05-HANDOFF.md |
| P04-AC-211 | Phase 04 acceptance record prepared. | **PASS** | ACCEPTANCE.md — recommendation only, self-acceptance explicitly not granted |
| P04-AC-212 | No unauthorized Phase 05 implementation. | **PASS** | No Phase 05 implementation: resource registry, policies and router are Phase 04 scope. Phase 05 not begun |
