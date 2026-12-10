# EAMILOS-MD-004 — Section W: Acceptance Requirement Text (`P04-AC-001…212`)

**Status of this file: VERBATIM.** These are the 212 requirement statements exactly as issued in
EAMILOS-MD-004 §W.

**Why this file exists.** Phase 02 closed with 126 of 133 requirement texts `UNRECOVERABLE`. Phase 03
fixed that by preserving its 179 texts before implementation. Phase 04 does the same, first.

**Cross-reference:** `MASTER-DIRECTIVE-004.md` §W.
**Recorded:** 2026-12-10, before substantial Phase 04 implementation.

---

## W.1 Baseline and governance

**P04-AC-001** — Repository identity verified.
**P04-AC-002** — Correct Phase 03 baseline selected.
**P04-AC-003** — Founder authorization recorded accurately.
**P04-AC-004** — Phase 03 partial completion preserved.
**P04-AC-005** — Inherited implementation gaps inventoried.
**P04-AC-006** — Deferred external verification preserved.
**P04-AC-007** — Applicable baseline checks reproduced.
**P04-AC-008** — Prospective execution plan established.
**P04-AC-009** — Complete directive text preserved.
**P04-AC-010** — Repository preservation verified.

## W.2 Architecture and prerequisites

**P04-AC-011** — Existing routing mechanisms inventoried.
**P04-AC-012** — Existing resource-management mechanisms inventoried.
**P04-AC-013** — Existing selection paths traced.
**P04-AC-014** — Duplicate routing authorities identified.
**P04-AC-015** — Authoritative routing boundary established.
**P04-AC-016** — Competing invocation sources reconciled or safely isolated.
**P04-AC-017** — Safe custom harness registration implemented or genuine blocker recorded.
**P04-AC-018** — Applicable TUI execution boundaries exercised.
**P04-AC-019** — Existing execution authority preserved.
**P04-AC-020** — Remaining catalog implementation backlog preserved.

## W.3 Resource identity

**P04-AC-021** — Harness identity represented.
**P04-AC-022** — Provider identity represented.
**P04-AC-023** — Account references represented without unnecessary secrets.
**P04-AC-024** — Provider-qualified model identity represented.
**P04-AC-025** — Resource pool identity represented.
**P04-AC-026** — Multiple harnesses can reference one resource pool.
**P04-AC-027** — Multiple models can share one resource pool.
**P04-AC-028** — Multiple provider configurations are representable.
**P04-AC-029** — Unknown identity relationships remain explicit.
**P04-AC-030** — Provider metadata has source provenance.

## W.4 Resource observations

**P04-AC-031** — Canonical observation contract established.
**P04-AC-032** — Observation source recorded.
**P04-AC-033** — Observation timestamp recorded.
**P04-AC-034** — Observation scope recorded.
**P04-AC-035** — Observation freshness represented.
**P04-AC-036** — Resource units represented.
**P04-AC-037** — Incompatible units are not combined.
**P04-AC-038** — Multiple allowance dimensions represented.
**P04-AC-039** — Actual usage distinguished from estimated usage.
**P04-AC-040** — Unknown quota represented.
**P04-AC-041** — Explicit reset information represented.
**P04-AC-042** — Estimated reset information distinguished from confirmed reset information.
**P04-AC-043** — Unknown reset information represented.
**P04-AC-044** — Duplicate observations handled idempotently.
**P04-AC-045** — Contradictory observations handled appropriately.

## W.5 Resource availability

**P04-AC-046** — Availability state machine established.
**P04-AC-047** — Installation and resource availability remain distinct.
**P04-AC-048** — Authentication and resource availability remain distinct.
**P04-AC-049** — Billing eligibility remains distinct from availability.
**P04-AC-050** — Temporary rate limits represented.
**P04-AC-051** — Confirmed exhaustion represented.
**P04-AC-052** — Temporary provider unavailability represented.
**P04-AC-053** — Unknown availability represented.
**P04-AC-054** — Disabled resources represented.
**P04-AC-055** — Observation expiration handled.
**P04-AC-056** — Reset transitions do not fabricate availability.
**P04-AC-057** — Clock-related behavior tested.
**P04-AC-058** — Resource state survives restart.

## W.6 Resource policy

**P04-AC-059** — Free Only policy implemented.
**P04-AC-060** — Subscription Included policy implemented.
**P04-AC-061** — Local Only policy implemented.
**P04-AC-062** — Budget Controlled policy implemented with explicit limitations.
**P04-AC-063** — Best Available policy implemented.
**P04-AC-064** — Manual policy implemented.
**P04-AC-065** — Validated custom resource restrictions supported.
**P04-AC-066** — Policy precedence established.
**P04-AC-067** — Free Only rejects metered resources.
**P04-AC-068** — Free Only rejects unknown billing.
**P04-AC-069** — Subscription mode prevents unauthorized metered fallback.
**P04-AC-070** — Local Only prevents unauthorized hosted inference.
**P04-AC-071** — Manual selection cannot bypass mandatory policy.
**P04-AC-072** — Custom harness declarations cannot self-authorize billing.
**P04-AC-073** — Execution-time policy revalidation implemented.
**P04-AC-074** — Hard budget limitations accurately represented.
**P04-AC-075** — Policy decisions retain evidence.

## W.7 Eligibility

**P04-AC-076** — Installation eligibility enforced.
**P04-AC-077** — Version compatibility enforced.
**P04-AC-078** — User enablement enforced.
**P04-AC-079** — Authentication requirements enforced.
**P04-AC-080** — Mandatory capabilities enforced.
**P04-AC-081** — Workspace restrictions enforced.
**P04-AC-082** — Permission requirements enforced.
**P04-AC-083** — Provider restrictions enforced.
**P04-AC-084** — Model restrictions enforced.
**P04-AC-085** — Billing eligibility enforced.
**P04-AC-086** — Resource availability considered.
**P04-AC-087** — Resource capacity considered.
**P04-AC-088** — Mandatory unknown conditions block execution.
**P04-AC-089** — Rejection reasons are machine-readable.
**P04-AC-090** — No-eligible-resource conditions distinguished.

## W.8 Ranking

**P04-AC-091** — Deterministic ranking implemented.
**P04-AC-092** — Ranking considers eligible resources only.
**P04-AC-093** — Task suitability considered.
**P04-AC-094** — User preferences considered.
**P04-AC-095** — Resource availability considered.
**P04-AC-096** — Continuity considered where evidence exists.
**P04-AC-097** — Historical reliability considered where evidence exists.
**P04-AC-098** — Unknown evidence handled without fabricated precision.
**P04-AC-099** — Stable tie-breaking implemented.
**P04-AC-100** — Unnecessary routing oscillation prevented.
**P04-AC-101** — Routing decisions are explainable.
**P04-AC-102** — Ranking operates without external intelligence.
**P04-AC-103** — Historical performance cannot override policy.

## W.9 Shared resources

**P04-AC-104** — Shared resource pools represented.
**P04-AC-105** — Shared allowances not double counted.
**P04-AC-106** — Unknown sharing relationships remain explicit.
**P04-AC-107** — Logical reservations represented.
**P04-AC-108** — Reservations distinguished from provider guarantees.
**P04-AC-109** — Duplicate capacity allocation prevented.
**P04-AC-110** — Reservation ownership enforced.
**P04-AC-111** — Reservation release implemented.
**P04-AC-112** — Reservation expiration handled.
**P04-AC-113** — Reservation recovery implemented.
**P04-AC-114** — Usage reconciliation implemented.
**P04-AC-115** — Future parallel allocation interface documented.

## W.10 Fallback and recovery

**P04-AC-116** — Temporary rate-limit handling implemented.
**P04-AC-117** — Confirmed exhaustion handling implemented.
**P04-AC-118** — Authentication failure handling implemented.
**P04-AC-119** — Provider unavailability handling implemented.
**P04-AC-120** — Unknown failure handling bounded.
**P04-AC-121** — User cancellation prevents automatic fallback.
**P04-AC-122** — Permission rejection cannot trigger permission bypass.
**P04-AC-123** — Automatic fallback requires authorization.
**P04-AC-124** — Replacement selection rechecks resource policy.
**P04-AC-125** — Original attempt evidence preserved.
**P04-AC-126** — Partial workspace changes preserved.
**P04-AC-127** — Unsafe replacement execution prevented.
**P04-AC-128** — Duplicate active attempts prevented.
**P04-AC-129** — Retry limits implemented.
**P04-AC-130** — Cooldown implemented.
**P04-AC-131** — Retry-after observations respected where applicable.
**P04-AC-132** — Fallback oscillation prevented.
**P04-AC-133** — Cross-harness continuity boundary documented.

## W.11 Waiting and reset

**P04-AC-134** — All-resources-exhausted outcome represented.
**P04-AC-135** — Temporary resource waiting represented.
**P04-AC-136** — Authentication waiting distinguished.
**P04-AC-137** — Unknown reset waiting represented.
**P04-AC-138** — Known reset re-evaluation scheduled.
**P04-AC-139** — Unknown reset countdowns not fabricated.
**P04-AC-140** — Waiting state persists.
**P04-AC-141** — Waiting state survives restart.
**P04-AC-142** — Automatic resumption requires authorization.
**P04-AC-143** — Resumption rechecks task state.
**P04-AC-144** — Resumption rechecks resource policy.
**P04-AC-145** — Resumption rechecks workspace safety.
**P04-AC-146** — Cancelled tasks do not resume.
**P04-AC-147** — Waiting does not produce busy polling.
**P04-AC-148** — Manual refresh supported.

## W.12 Runtime integration

**P04-AC-149** — Resource routing reachable through direct execution.
**P04-AC-150** — Resource routing reachable through mission execution.
**P04-AC-151** — Applicable TUI execution uses resource authority.
**P04-AC-152** — Existing graph execution boundaries preserved.
**P04-AC-153** — Existing loop execution boundaries preserved.
**P04-AC-154** — Attempt provenance includes routing decision.
**P04-AC-155** — Attempt provenance includes applicable policy.
**P04-AC-156** — Attempt provenance includes resource identity.
**P04-AC-157** — Execution observations update resource state.
**P04-AC-158** — Independent verification remains authoritative.

## W.13 User controls

**P04-AC-159** — Resource mode selection exposed.
**P04-AC-160** — Resource availability exposed.
**P04-AC-161** — Unknown allowance exposed accurately.
**P04-AC-162** — Known reset information exposed accurately.
**P04-AC-163** — Routing explanation exposed.
**P04-AC-164** — Waiting reasons exposed.
**P04-AC-165** — Authentication guidance actionable.
**P04-AC-166** — Unsupported resources not advertised as ready.
**P04-AC-167** — User-facing resource state derives from authoritative state.

## W.14 Security and durability

**P04-AC-168** — Billing-policy bypass tests pass.
**P04-AC-169** — Credential handling reviewed.
**P04-AC-170** — Secret-bearing observations appropriately redacted.
**P04-AC-171** — Resource policies persisted.
**P04-AC-172** — Resource observations persisted.
**P04-AC-173** — Routing decisions persisted.
**P04-AC-174** — Resource reservations persisted where required.
**P04-AC-175** — Duplicate events handled safely.
**P04-AC-176** — Stale ownership rejected.
**P04-AC-177** — Performance measurements recorded.
**P04-AC-178** — Production dependency security gate preserved.

## W.15 Integrated verification

**P04-AC-179** — Controlled resource fixtures established.
**P04-AC-180** — Actual controlled process execution demonstrated.
**P04-AC-181** — Free Only rejection behavior demonstrated.
**P04-AC-182** — Deterministic ranking demonstrated.
**P04-AC-183** — Resource failure transition demonstrated.
**P04-AC-184** — Safe replacement selection demonstrated.
**P04-AC-185** — Safe replacement execution demonstrated where applicable.
**P04-AC-186** — Shared resource-pool behavior demonstrated.
**P04-AC-187** — All-resources-exhausted behavior demonstrated.
**P04-AC-188** — Waiting and reset behavior demonstrated.
**P04-AC-189** — Restart recovery demonstrated.
**P04-AC-190** — Cancellation while waiting demonstrated.
**P04-AC-191** — Independent validation demonstrated.
**P04-AC-192** — Critical protections counterfactually verified.
**P04-AC-193** — Phase 02 demonstration preserved.
**P04-AC-194** — Phase 03 demonstration preserved.
**P04-AC-195** — Type checking completed.
**P04-AC-196** — Build completed.
**P04-AC-197** — Regression suite executed.
**P04-AC-198** — Installed-package verification completed.
**P04-AC-199** — External verification limitations accurately recorded.

## W.16 Governance and handoff

**P04-AC-200** — Capability register updated.
**P04-AC-201** — Resource registry updated.
**P04-AC-202** — Risk register updated.
**P04-AC-203** — Decision register updated.
**P04-AC-204** — Inherited implementation backlog updated.
**P04-AC-205** — Final validation backlog updated.
**P04-AC-206** — Final candidate commit recorded.
**P04-AC-207** — Cumulative Git bundle verified.
**P04-AC-208** — Remote integration limitations recorded.
**P04-AC-209** — Independent validation status recorded.
**P04-AC-210** — Phase 05 handoff prepared.
**P04-AC-211** — Phase 04 acceptance record prepared.
**P04-AC-212** — No unauthorized Phase 05 implementation.
