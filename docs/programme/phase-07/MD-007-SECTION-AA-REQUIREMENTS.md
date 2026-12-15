# EAMILOS-MD-007 Revision 001 — Section AA requirement texts (verbatim)

Preserved exactly as issued. These are the authoritative requirement texts; they must not be
paraphrased in the acceptance matrix (MD-007 §AA, P07-AC-347).

## CP-01 — Predecessor recovery and reconciliation

**P07-AC-001:** Actual repository identity, branch, HEAD and working-tree state are recorded.
**P07-AC-002:** Recoverable Phase 06 commits are identified and preserved.
**P07-AC-003:** Surviving uncommitted Phase 06 changes are preserved before modification.
**P07-AC-004:** Any lost implementation or evidence is explicitly recorded without fabricated recovery claims.
**P07-AC-005:** Available cumulative archives are verified and restored where required.
**P07-AC-006:** Phase 06 CP-19 ownership and lifecycle changes are recovered or correctly reimplemented.
**P07-AC-007:** Repeated production invocation cannot bypass applicable ownership restrictions through fresh generated identities.
**P07-AC-008:** Durable attempt lifecycle closure reflects actual execution outcome and termination evidence.
**P07-AC-009:** Phase 06 installed-package verification is completed or precisely classified as blocked.
**P07-AC-010:** Original Phase 06 requirement provenance is reconciled without invented requirement texts.
**P07-AC-011:** Inherited production handoff invocation is verified or repaired.
**P07-AC-012:** Inherited production startup recovery invocation is verified or repaired.
**P07-AC-013:** Native restoration and portable continuation limitations are accurately reconciled.
**P07-AC-014:** Planned, earned, accepted and withheld predecessor allocations are separately recorded.
**P07-AC-015:** Mandatory technical predecessor conditions are verified before new Phase 07 dispatch implementation.

## CP-02 — Existing architecture audit

**P07-AC-016:** Existing scheduling implementations are comprehensively inventoried.
**P07-AC-017:** Existing distributed mission implementations are comprehensively inventoried.
**P07-AC-018:** Existing worker and node registration implementations are inventoried.
**P07-AC-019:** Existing lease and fencing implementations are inventoried.
**P07-AC-020:** Existing replication and event infrastructure is inventoried.
**P07-AC-021:** Existing swarm and multi-agent coordination infrastructure is inventoried.
**P07-AC-022:** Existing Git integration and workspace infrastructure is inventoried.
**P07-AC-023:** Production callers are distinguished from test and demonstration callers.
**P07-AC-024:** Duplicated scheduling responsibilities are identified.
**P07-AC-025:** Duplicated execution ownership responsibilities are identified.
**P07-AC-026:** Existing security and reliability limitations are documented.
**P07-AC-027:** Existing test coverage is classified by evidence level.
**P07-AC-028:** Reusable components and required migrations are identified.
**P07-AC-029:** Authoritative subsystem dispositions are documented.
**P07-AC-030:** The implementation plan is based on actual repository evidence.

## CP-03 — Canonical identities and authority

**P07-AC-031:** Mission and mission-revision identities are distinguishable.
**P07-AC-032:** Task and task-revision identities are distinguishable.
**P07-AC-033:** Assignments and execution attempts are distinguishable.
**P07-AC-034:** Attempt generations prevent stale ownership reuse.
**P07-AC-035:** Worker identities and worker incarnations are distinguishable.
**P07-AC-036:** Harness, provider, resource pool and reservation identities remain distinct.
**P07-AC-037:** Workspace, worktree and branch identities remain distinct.
**P07-AC-038:** Terminal and process identities remain distinct from attempt identity.
**P07-AC-039:** Changesets and verification operations have attributable identities.
**P07-AC-040:** Scheduling decisions have durable attributable identities.
**P07-AC-041:** Mission authority is explicitly established.
**P07-AC-042:** Scheduling authority is explicitly established.
**P07-AC-043:** Execution, resource and workspace authorities remain separate.
**P07-AC-044:** Integration and verification authorities remain separate.
**P07-AC-045:** No newly introduced component creates an unauthorized competing authority.

## CP-04 — Task graph and dependencies

**P07-AC-046:** Tasks have explicit stable identities and revisions.
**P07-AC-047:** Tasks represent mandatory requirements and acceptance criteria.
**P07-AC-048:** Required inputs and expected outputs are represented.
**P07-AC-049:** Dependencies are explicitly represented.
**P07-AC-050:** Missing dependency references are rejected.
**P07-AC-051:** Unsupported dependency cycles are rejected.
**P07-AC-052:** Dependency satisfaction is evaluated deterministically.
**P07-AC-053:** Execution completion is distinguished from verified dependency satisfaction.
**P07-AC-054:** Failed prerequisites do not silently unblock dependent tasks.
**P07-AC-055:** Independent ready tasks can be identified.
**P07-AC-056:** Fan-out dependencies are correctly represented.
**P07-AC-057:** Fan-in dependencies are correctly represented.
**P07-AC-058:** Authorized graph revisions preserve historical execution provenance.
**P07-AC-059:** Stale scheduling decisions are invalidated by applicable graph revisions.
**P07-AC-060:** Deterministic user-defined task graphs execute without mandatory AI planning.

## CP-05 — Deterministic scheduling

**P07-AC-061:** Mandatory eligibility is evaluated before ranking.
**P07-AC-062:** Unknown mandatory eligibility blocks assignment.
**P07-AC-063:** Task readiness is enforced during candidate generation.
**P07-AC-064:** Worker capability requirements are enforced.
**P07-AC-065:** Harness capability requirements are enforced.
**P07-AC-066:** Workspace requirements are enforced.
**P07-AC-067:** Resource-policy eligibility is enforced.
**P07-AC-068:** Scheduling preferences are distinguished from mandatory constraints.
**P07-AC-069:** Candidate ranking is deterministic for equivalent inputs.
**P07-AC-070:** Stable tie-breaking is established.
**P07-AC-071:** Excluded candidates have attributable exclusion reasons.
**P07-AC-072:** Selected assignments have explainable ranking evidence.
**P07-AC-073:** Scheduling computation is bounded.
**P07-AC-074:** No eligible assignment produces an actionable blocked or waiting result.
**P07-AC-075:** The scheduler is invoked through an actual production execution path.

## CP-06 — Resource-aware concurrent admission

**P07-AC-076:** Every concurrent attempt receives applicable resource authorization.
**P07-AC-077:** Resource authorization is rechecked immediately before launch.
**P07-AC-078:** Shared resource-pool identity is preserved across harnesses.
**P07-AC-079:** Concurrent reservation admission cannot overcommit known shared capacity.
**P07-AC-080:** Unknown remaining capacity is not represented as unlimited.
**P07-AC-081:** Unknown actual usage is not represented as zero usage.
**P07-AC-082:** Global concurrency limits are enforced.
**P07-AC-083:** Mission and execution-group concurrency limits are enforced.
**P07-AC-084:** Worker and harness concurrency limits are enforced.
**P07-AC-085:** Applicable provider-account and shared-pool limits are enforced.
**P07-AC-086:** Free Only rejects unauthorized metered candidates.
**P07-AC-087:** Reservation refusal prevents actual process launch.
**P07-AC-088:** Resource exhaustion prevents incompatible new assignments.
**P07-AC-089:** Resource waiting remains durable and recoverable.
**P07-AC-090:** Concurrent resource admission is verified using controlled production execution.

## CP-07 — Local parallel execution

**P07-AC-091:** Sequential execution remains functional.
**P07-AC-092:** Independent tasks can execute simultaneously.
**P07-AC-093:** Dependent tasks remain blocked until prerequisites are satisfied.
**P07-AC-094:** Concurrent attempts have distinct execution identities.
**P07-AC-095:** Concurrent attempts have attributable resource reservations.
**P07-AC-096:** Concurrent attempts have attributable workspace ownership.
**P07-AC-097:** Concurrent attempts have attributable process mappings.
**P07-AC-098:** Execution-group maximum concurrency is enforced.
**P07-AC-099:** Fan-out dispatch creates the intended eligible attempts.
**P07-AC-100:** Fan-in waits for all required verified outputs.
**P07-AC-101:** Exact attempt cancellation preserves unrelated processes.
**P07-AC-102:** Group cancellation affects only authorized group members.
**P07-AC-103:** Partial success preserves verified independent work.
**P07-AC-104:** Actual process execution is demonstrated rather than simulated exclusively.
**P07-AC-105:** Production parallel dispatch uses the authoritative execution runtime.

## CP-08 — Workspace and Git isolation

**P07-AC-106:** Repository identity is established before workspace assignment.
**P07-AC-107:** Existing user-owned changes are identified and preserved.
**P07-AC-108:** Concurrent writers receive compatible authorized isolation.
**P07-AC-109:** Unsafe concurrent writes to the same mutable workspace are refused.
**P07-AC-110:** Worktree creation records base revision and ownership.
**P07-AC-111:** Branch identity is attributable to the applicable execution.
**P07-AC-112:** Workspace inspection reports actual dirty and conflict state.
**P07-AC-113:** Workspace reuse requires valid ownership and compatibility.
**P07-AC-114:** Workspace release does not discard useful unintegrated work.
**P07-AC-115:** Workspace cleanup preserves unrelated user work.
**P07-AC-116:** Non-Git workspace limitations are explicitly represented.
**P07-AC-117:** Symlink and path escapes are refused.
**P07-AC-118:** Workspace ownership survives applicable runtime restart.
**P07-AC-119:** Real Git worktrees are exercised in controlled verification.
**P07-AC-120:** Production execution receives the actual authorized workspace.

## CP-09 — Conflict detection and integration foundation

**P07-AC-121:** Predicted task scope is distinguished from actual modified files.
**P07-AC-122:** Actual changesets are inspected.
**P07-AC-123:** Direct file overlap is detected.
**P07-AC-124:** Rename and delete-modify conflicts are represented.
**P07-AC-125:** Actual Git merge conflicts are detected.
**P07-AC-126:** Unexpected scope modifications are identified.
**P07-AC-127:** Shared configuration and dependency conflicts are considered.
**P07-AC-128:** Semantic compatibility is not inferred solely from file independence.
**P07-AC-129:** Integration ordering respects task dependencies.
**P07-AC-130:** Unsafe integration is refused.
**P07-AC-131:** Conflicting candidate changes remain preserved.
**P07-AC-132:** Conflict-resolution operations are attributable.
**P07-AC-133:** Actual Git integration is exercised.
**P07-AC-134:** Combined verification detects controlled semantic incompatibility.
**P07-AC-135:** Integration outcomes are recorded against actual repository revisions.

## CP-10 — Competitive execution

**P07-AC-136:** Competitive execution requires an applicable authorized policy.
**P07-AC-137:** Candidate count is bounded.
**P07-AC-138:** Candidates receive equivalent mandatory requirements.
**P07-AC-139:** Candidates receive defined acceptance criteria.
**P07-AC-140:** Candidate attempts have distinct identities.
**P07-AC-141:** Candidate workspaces are independently isolated.
**P07-AC-142:** Candidate resource authorization is independently enforced.
**P07-AC-143:** Shared resource constraints apply across all candidates.
**P07-AC-144:** Candidate evaluation uses independent evidence.
**P07-AC-145:** Self-reported confidence does not determine acceptance.
**P07-AC-146:** No acceptable candidate produces an explicit unsuccessful result.
**P07-AC-147:** Candidate selection has attributable evidence.
**P07-AC-148:** Nonselected useful work is preserved according to policy.
**P07-AC-149:** Candidate synthesis is a separate attributable operation.
**P07-AC-150:** Competitive execution is demonstrated using actual controlled candidate processes.

## CP-11 — Collaborative execution

**P07-AC-151:** Engineering roles are explicitly represented.
**P07-AC-152:** Role assignment is not permanently bound to one provider.
**P07-AC-153:** Role-specific objectives and expected outputs are represented.
**P07-AC-154:** Role-specific permissions are enforced.
**P07-AC-155:** Collaboration dependencies are represented.
**P07-AC-156:** Collaboration messages are attributable.
**P07-AC-157:** Collaboration messages are scoped to authorized missions and tasks.
**P07-AC-158:** Collaboration messages cannot establish unauthorized permissions.
**P07-AC-159:** Shared artifacts have attributable provenance.
**P07-AC-160:** Existing engineering memory is reused.
**P07-AC-161:** Context sharing is bounded and relevant.
**P07-AC-162:** Review outputs are distinguished from independent verification.
**P07-AC-163:** Collaborative failure preserves useful completed contributions.
**P07-AC-164:** Collaboration does not create unsafe shared workspace ownership.
**P07-AC-165:** A controlled multi-role engineering workload is executed through production composition.

## CP-12 — Worker registration and discovery

**P07-AC-166:** Worker registration establishes a stable identity.
**P07-AC-167:** Worker registration establishes a distinguishable incarnation.
**P07-AC-168:** Worker registration requires applicable authentication.
**P07-AC-169:** Worker authorization is scoped.
**P07-AC-170:** Worker protocol compatibility is evaluated.
**P07-AC-171:** Worker runtime and platform information is recorded.
**P07-AC-172:** Available terminal backends are represented.
**P07-AC-173:** Available harnesses are represented.
**P07-AC-174:** Declared and verified capabilities are distinguishable.
**P07-AC-175:** Worker capacity is represented.
**P07-AC-176:** Worker resource references preserve applicable account and pool boundaries.
**P07-AC-177:** Worker lifecycle transitions are defined.
**P07-AC-178:** Draining workers receive no incompatible new assignments.
**P07-AC-179:** Disabled or unauthorized workers cannot receive execution authority.
**P07-AC-180:** Worker registration is exercised through actual runtime composition.

## CP-13 — Distributed protocol and event reliability

**P07-AC-181:** Existing distributed protocol compatibility is assessed.
**P07-AC-182:** Protocol messages carry attributable sender identity.
**P07-AC-183:** Protocol messages carry applicable mission and attempt identity.
**P07-AC-184:** Protocol messages carry worker incarnation.
**P07-AC-185:** Protocol messages carry version and correlation information.
**P07-AC-186:** Invalid message schemas are rejected.
**P07-AC-187:** Duplicate messages do not duplicate authoritative transitions.
**P07-AC-188:** Delayed messages cannot mutate incompatible current state.
**P07-AC-189:** Reordered messages are safely reconciled.
**P07-AC-190:** Missing event sequences are detected where applicable.
**P07-AC-191:** Replay preserves authoritative state consistency.
**P07-AC-192:** Snapshot recovery preserves applicable state provenance.
**P07-AC-193:** Reconnection reconciles worker incarnation and event position.
**P07-AC-194:** Protocol queues and payloads are bounded.
**P07-AC-195:** Actual interprocess or network transport is exercised in controlled verification.

## CP-14 — Leases, fencing and durable ownership

**P07-AC-196:** Assignment acquisition is protected against conflicting claims.
**P07-AC-197:** Assignment lifecycle transitions are explicitly validated.
**P07-AC-198:** Lease acquisition is attributable.
**P07-AC-199:** Lease renewal requires current ownership.
**P07-AC-200:** Lease expiry is represented separately from termination.
**P07-AC-201:** Fencing generations advance according to authoritative policy.
**P07-AC-202:** Stale assignment claims are rejected.
**P07-AC-203:** Stale start requests are rejected.
**P07-AC-204:** Stale completion reports are rejected.
**P07-AC-205:** Stale reservation mutations are rejected.
**P07-AC-206:** Stale integration requests are rejected.
**P07-AC-207:** Worker unreachability does not establish process death.
**P07-AC-208:** Unknown ownership blocks incompatible replacement.
**P07-AC-209:** Durable ownership survives applicable runtime restart.
**P07-AC-210:** Concurrent claim and stale-owner scenarios are verified adversarially.

## CP-15 — Distributed dispatch and execution

**P07-AC-211:** The coordinator selects only authorized eligible workers.
**P07-AC-212:** Distributed assignments preserve task requirements and revisions.
**P07-AC-213:** Distributed assignments preserve resource policy.
**P07-AC-214:** Distributed assignments preserve workspace restrictions.
**P07-AC-215:** Worker admission rechecks mandatory execution conditions.
**P07-AC-216:** Worker execution uses the authoritative execution contract.
**P07-AC-217:** Worker execution uses an applicable supported terminal backend.
**P07-AC-218:** Actual worker process launch is attributable to an authorized attempt.
**P07-AC-219:** Distributed execution observations return to the coordinator.
**P07-AC-220:** Distributed cancellation targets the correct authorized attempt.
**P07-AC-221:** Worker capacity is respected during concurrent assignment.
**P07-AC-222:** Distributed resource reservations remain coherent.
**P07-AC-223:** Unauthorized remote execution is refused.
**P07-AC-224:** At least two separate controlled worker processes execute coordinated work.
**P07-AC-225:** Same-host worker verification is distinguished from actual multi-machine verification.

## CP-16 — Distributed recovery and continuity

**P07-AC-226:** Worker interruption is detected and recorded.
**P07-AC-227:** Worker interruption preserves unknown process ownership where applicable.
**P07-AC-228:** Incompatible replacement is blocked until ownership conditions permit it.
**P07-AC-229:** Recovery preserves useful workspace changes.
**P07-AC-230:** Recovery verifies checkpoint integrity using the authoritative mechanism.
**P07-AC-231:** Recovery reconciles applicable resource reservations.
**P07-AC-232:** Replacement selection re-evaluates current eligibility.
**P07-AC-233:** Replacement attempts receive new valid ownership.
**P07-AC-234:** Portable context reaches the actual replacement execution.
**P07-AC-235:** Coordinator restart reconciles durable assignments.
**P07-AC-236:** Worker restart reconciles incarnation and ownership.
**P07-AC-237:** Repeated recovery does not duplicate incompatible execution.
**P07-AC-238:** Cancelled work is not automatically resurrected.
**P07-AC-239:** Resource exhaustion can trigger an authorized cross-worker or cross-harness continuation.
**P07-AC-240:** Controlled recovery is demonstrated through actual production composition.

## CP-17 — Artifact admission and integration

**P07-AC-241:** Produced artifacts have attributable identities.
**P07-AC-242:** Artifact provenance includes producing task and attempt.
**P07-AC-243:** Artifact integrity is verified where required.
**P07-AC-244:** Changeset admission verifies repository identity.
**P07-AC-245:** Changeset admission verifies current ownership.
**P07-AC-246:** Stale changesets cannot silently become authoritative results.
**P07-AC-247:** Changeset scope is independently inspected.
**P07-AC-248:** Integration respects dependency order.
**P07-AC-249:** Integration respects conflict and approval policy.
**P07-AC-250:** Concurrent integration cannot race on the same authoritative target.
**P07-AC-251:** Failed integration preserves candidate changes.
**P07-AC-252:** Successful integration records the actual resulting commit.
**P07-AC-253:** Independent verification runs against the actual integrated revision.
**P07-AC-254:** Failed combined verification prevents mission completion.
**P07-AC-255:** Verified integration is exercised using real Git operations.

## CP-18 — Optimization and fairness

**P07-AC-256:** Dependency-aware critical-path information is represented where inputs permit.
**P07-AC-257:** Unknown duration estimates remain explicitly unknown.
**P07-AC-258:** Currently executable task groups can be identified.
**P07-AC-259:** Newly ready tasks need not wait for unrelated completed-wave barriers.
**P07-AC-260:** User-defined priorities influence eligible assignment ordering.
**P07-AC-261:** Fairness policy is explicitly represented.
**P07-AC-262:** Waiting duration can influence scheduling where authorized.
**P07-AC-263:** Workspace locality can influence eligible ranking.
**P07-AC-264:** Resource locality can influence eligible ranking.
**P07-AC-265:** Material resource changes trigger scheduling re-evaluation.
**P07-AC-266:** Material worker changes trigger scheduling re-evaluation.
**P07-AC-267:** Replanning frequency is bounded.
**P07-AC-268:** Optimization cannot bypass mandatory eligibility.
**P07-AC-269:** Heuristic scheduling is not falsely described as proven optimal.
**P07-AC-270:** Scheduling behavior is measured on representative dependency workloads.

## CP-19 — CLI, TUI and terminal integration

**P07-AC-271:** The production CLI exposes applicable execution-mode selection.
**P07-AC-272:** The production CLI exposes applicable concurrency policy.
**P07-AC-273:** The production interface exposes current mission progress.
**P07-AC-274:** Task dependency readiness is visible.
**P07-AC-275:** Harness and worker assignments are visible.
**P07-AC-276:** Resource waiting reasons are visible.
**P07-AC-277:** Workspace and integration conflicts are visible.
**P07-AC-278:** Active attempts are associated with actual terminal sessions.
**P07-AC-279:** Selecting an existing active terminal does not launch another process.
**P07-AC-280:** Authorized input reaches the selected attempt.
**P07-AC-281:** Exact cancellation is accessible through a production interface.
**P07-AC-282:** Recovery and continuation information is visible.
**P07-AC-283:** User-facing controls invoke actual authoritative operations.
**P07-AC-284:** Headless operation remains available where supported.
**P07-AC-285:** Production interface behavior is exercised beyond reducer-only tests.

## CP-20 — Security

**P07-AC-286:** Unauthorized worker registration is refused.
**P07-AC-287:** Unauthorized assignment claims are refused.
**P07-AC-288:** Unauthorized remote execution is refused.
**P07-AC-289:** Unauthorized terminal input and cancellation are refused.
**P07-AC-290:** Replayed ownership messages cannot restore stale authority.
**P07-AC-291:** Malformed protocol messages are safely rejected.
**P07-AC-292:** Oversized protocol messages are bounded or rejected.
**P07-AC-293:** Command injection through untrusted task data is prevented.
**P07-AC-294:** Workspace traversal and symlink escapes are prevented.
**P07-AC-295:** Unauthorized cross-workspace access is prevented.
**P07-AC-296:** Credential-bearing information is excluded from inappropriate context and logs.
**P07-AC-297:** Untrusted agent events cannot authorize completion or policy changes.
**P07-AC-298:** Resource-policy bypass attempts are refused.
**P07-AC-299:** Production dependency security findings are accurately reported.
**P07-AC-300:** Security controls are exercised using meaningful negative and counterfactual tests.

## CP-21 — Performance and resilience

**P07-AC-301:** Scheduling latency is measured.
**P07-AC-302:** Candidate-generation latency is measured.
**P07-AC-303:** Assignment throughput is measured.
**P07-AC-304:** Event-processing behavior is measured.
**P07-AC-305:** Representative dependency graph workloads are measured.
**P07-AC-306:** Sequential and parallel controlled execution are compared.
**P07-AC-307:** Actual worker-process overhead is measured.
**P07-AC-308:** CPU and memory behavior are measured.
**P07-AC-309:** Queue and buffer growth are inspected.
**P07-AC-310:** Event and artifact storage growth are inspected.
**P07-AC-311:** Repeated assignment and cancellation are exercised.
**P07-AC-312:** Repeated worker interruption and recovery are exercised.
**P07-AC-313:** Resource cleanup is verified.
**P07-AC-314:** Synthetic scale results are distinguished from actual execution results.
**P07-AC-315:** Performance claims remain bounded by actual measurements.

## CP-22 — Integrated production verification

**P07-AC-316:** A complete controlled sequential mission is executed through production composition.
**P07-AC-317:** A complete controlled parallel mission is executed through production composition.
**P07-AC-318:** Dependency constraints are verified during actual execution.
**P07-AC-319:** Shared resource restrictions are verified during actual execution.
**P07-AC-320:** Actual isolated Git workspaces are used.
**P07-AC-321:** Actual independent process execution is observed.
**P07-AC-322:** Exact cancellation preserves unrelated execution.
**P07-AC-323:** Controlled competitive execution produces independently evaluated candidates.
**P07-AC-324:** Controlled collaborative execution produces attributable engineering artifacts.
**P07-AC-325:** Separate worker processes execute coordinated assignments.
**P07-AC-326:** Worker interruption exercises ownership-safe recovery.
**P07-AC-327:** Actual continuation preserves previously produced engineering work.
**P07-AC-328:** Actual changes are integrated using Git.
**P07-AC-329:** Independent combined verification establishes the mission verdict.
**P07-AC-330:** Critical production wiring is demonstrated using meaningful counterfactual failures.

## CP-23 — Installed-package and regression verification

**P07-AC-331:** The complete TypeScript verification gate is executed.
**P07-AC-332:** The complete applicable automated test suite is executed.
**P07-AC-333:** Discovered, executed, passed, failed and skipped tests are distinguished.
**P07-AC-334:** The production build is executed.
**P07-AC-335:** The production dependency audit is executed.
**P07-AC-336:** Applicable Phase 02 regression demonstrations are executed.
**P07-AC-337:** Applicable Phase 03 regression demonstrations are executed.
**P07-AC-338:** Applicable Phase 04 regression demonstrations are executed.
**P07-AC-339:** Applicable Phase 05 regression demonstrations are executed.
**P07-AC-340:** Applicable Phase 06 regression demonstrations are executed.
**P07-AC-341:** The production package is created.
**P07-AC-342:** The package is installed into an isolated controlled environment.
**P07-AC-343:** Installed production entry points execute applicable parallel workloads.
**P07-AC-344:** Installed production entry points exercise applicable ownership and resource restrictions.
**P07-AC-345:** Environment-dependent failures and unavailable integrations are accurately classified.

## CP-24 — Governance and handoff

**P07-AC-346:** The complete original Phase 07 directive is preserved with provenance.
**P07-AC-347:** All 360 acceptance requirements are individually reconciled.
**P07-AC-348:** All 24 checkpoint weights are reconciled without retrospective alteration.
**P07-AC-349:** Production integration evidence is distinguished from component-only evidence.
**P07-AC-350:** Remaining defects and implementation gaps are explicitly recorded.
**P07-AC-351:** Founder-deferred external verification is separately recorded.
**P07-AC-352:** Planned, earned, accepted and withheld programme allocations are separately reconciled.
**P07-AC-353:** The final candidate commit and branch are recorded.
**P07-AC-354:** Final ancestry and working-tree status are verified.
**P07-AC-355:** A cumulative Git archive is created.
**P07-AC-356:** The cumulative archive is verified through actual restoration.
**P07-AC-357:** External archive retrievability is accurately classified.
**P07-AC-358:** Phase 08 receives a complete technical handoff.
**P07-AC-359:** Phase 07 is submitted for founder acceptance without self-granting acceptance.
**P07-AC-360:** No Phase 08 implementation or unauthorized production release occurs.
