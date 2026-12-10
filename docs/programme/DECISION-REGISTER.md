# DECISION REGISTER

**Directive:** EAMILOS-MD-000 · §T.5, §W
**Opened:** 2026-12-10 · **Baseline:** `8abf4da`

Append-only. Every entry records context, alternatives, selection, rationale, consequences and
**who approved it**.

> **Discipline (§T.5):** an engineering agent's recommendation is **not** founder approval. Entries
> record `approval: PROPOSED` until the founder explicitly decides. Do not mark `FOUNDER_APPROVED`
> on the founder's behalf.

---

## Status vocabulary

`PROPOSED` · `FOUNDER_APPROVED` · `FOUNDER_REJECTED` · `ENGINEERING_DECIDED` (routine, reversible,
within agent authority) · `SUPERSEDED` · `BLOCKED_PENDING_FOUNDER`

---

## Part 1 — Founder decisions required

These meet §W.7's threshold: they materially affect scope, architecture, security, billing, external
dependencies, platforms, significant removal of existing functionality, or release authorisation.

### D-01 — Which component becomes the single execution runtime?

- **Date:** 2026-12-10 · **Phase:** 02 · **Status:** `PROPOSED` · **Impact:** Architecture (H)
- **Context:** Four components claim execution lifecycle authority (`RuntimeController`,
  `HarnessScheduler`, `SessionOrchestrator`, `UniversalAgentScheduler`) — see
  `EXECUTION-LIFECYCLE-AND-STATE-OWNERSHIP.md` §4. Only `RuntimeController` has the correct conceptual
  shape and it cannot cancel anything; only `UniversalAgentScheduler`+`AgentRuntime` are proven to work.
- **Alternatives:**
  - **(a)** Build `ExecutionRuntime` in `core/execution`, absorbing `RuntimeController`'s FSM and
    `AgentRuntime`'s process control. *(recommended)*
  - **(b)** Promote `RuntimeController` and give it process handles.
  - **(c)** Keep `HarnessScheduler` and add state ownership to it.
- **Recommendation:** (a). Preserves the verified execution path, adopts the verified state machine,
  keeps `HarnessAdapter` as the provider seam, and leaves `RuntimeController` as a projection.
- **Consequences:** ~4 modules touched; existing adapters keep working; `SessionOrchestrator` and
  `UniversalAgentScheduler` become callers, not owners.
- **Awaiting:** founder or delegated architecture approval.

### D-02 — Lifecycle state vocabulary changes

- **Date:** 2026-12-10 · **Phase:** 02 · **Status:** `PROPOSED` · **Impact:** Architecture (M)
- **Proposal:** add `RECONCILING` (honest state after a host crash); make `RESERVED` explicitly carry
  budget reservation; make `COMPLETED` unreachable except via `VALIDATING` with evidence.
- **Rationale:** §H.4 requires explicit uncertainty; §G.6 requires constraints before execution.
- **Awaiting:** approval (low risk, but it is a state contract others build on).

### D-03 — Graph editor interface technology

- **Date:** 2026-12-10 · **Phase:** 08 · **Status:** `BLOCKED_PENDING_FOUNDER` (does not block 01–07)
- **Context:** Directive §W.3 and §J.6 forbid introducing an application framework prematurely.
- **Alternatives:**
  - **(a)** File-first: author YAML/JSON, validate, run (cheapest, honest, least usable).
  - **(b)** Local web UI served by the CLI (most usable; adds a browser surface).
  - **(c)** Extend the existing TUI (most consistent; weakest for graph editing).
  - **(d)** Desktop app (new framework — disfavoured by §W.3).
- **Recommendation:** ship **(a)** in Phase 08 to prove the engine, then **(b)** for the visual editor in
  Phase 10, reusing the same schema. Defer (c)/(d) unless TUI-only is a product requirement.
- **Awaiting:** founder choice of experience ambition.

### D-04 — Confirm Herdr upstream

- **Date:** 2026-12-10 · **Phase:** 06 · **Status:** `BLOCKED_PENDING_FOUNDER`
- **Context:** `github.com/herdrdev/herdr` matches the directive's description precisely (Rust terminal
  runtime/multiplexer for coding agents, socket API, Apache-2.0, v0.9.5, cross-platform incl. Windows
  zip). The alternative `herder-sh/herder` does not. The directive requires explicit confirmation.
- **Recommendation:** confirm `herdrdev/herdr`; pin a supported minor range; treat Windows as beta.
- **Blocking:** no Herdr code until closed. **Does not block Phases 01–05.**

### D-05 — Harness verification scope for Phase 03

- **Date:** 2026-12-10 · **Phase:** 03 · **Status:** `PROPOSED` · **Impact:** Scope (M)
- **Context:** 35 catalog entries, 0 verified; full conformance is disproportionate within 9 %.
- **Recommendation:** core scope 11 (the 7 with adapters + `qwen-code`, `continue-cli`, `crush`, `gptme`);
  stretch 5; remaining 19 shipped as clearly-labelled `experimental`/`unverified`.
- **Consequence:** the product may only *claim* the conformance-tested set.
- **Awaiting:** founder approval of scope and of the labelling rule.

### D-06 — The `mission run` planner seam: Phase 01 or Phase 02?

- **Date:** 2026-12-10 · **Status:** `PROPOSED` · **Impact:** Sequencing (M)
- **Context:** `mission run` produces 0 tasks because the default planner emits 0 proposals (observed).
  Phase 01's "one real task completed and validated" acceptance is unreachable via the mission path
  without a planner.
- **Alternatives:**
  - **(A)** Ship a *deterministic, bounded, policy-governed single-task planner* in Phase 01.
  - **(B)** Defer to Phase 02; Phase 01 accepts `agents run` evidence plus an explicit carry-over note.
- **Recommendation:** **(A)** — it is a planner adapter, not a runtime change; it adds no execution
  path; it makes Phase 01's acceptance meaningful for the product's own headline workflow.
- **Awaiting:** founder acknowledgement (this is the only proposed crossing of a phase boundary).

### D-07 — Supported platforms for the first release

- **Date:** 2026-12-10 · **Status:** `BLOCKED_PENDING_FOUNDER` · **Impact:** Scope/verification (H)
- **Context:** CI claims Linux/macOS/Windows × Node 20/22. Phase 00 verified **Linux x64 glibc only**.
  `node-pty`/`better-sqlite3` are the usual portability failures. Herdr Windows is beta.
- **Recommendation:** Tier 1 (verified, supported): Linux x64, macOS arm64. Tier 2 (best-effort,
  CI-tested, not advertised as verified): Windows x64, macOS x64. Do not advertise unverified platforms
  (§W.2, §S.3).
- **Awaiting:** founder decision; do not advertise platform support before it is verified.

### D-08 — Retained role of Jev / Laya and other intelligence providers

- **Date:** 2026-12-10 · **Status:** `PROPOSED` · **Impact:** Architecture/UX (M)
- **Context:** 52-file intelligence subsystem. With no API key the system falls back to deterministic
  providers — which is good — except the planner, which returns nothing (R-A04).
- **Recommendation:** keep Jev/Laya as **optional** planners/reviewers (§E.8). Guarantee that direct
  harness execution never requires them. Add a deterministic planner (D-06). Do not remove the HTTP
  providers; they are a genuine capability for users who have keys.
- **Awaiting:** founder confirmation of the "optional, never mandatory" rule as product policy.

### D-09 — Product identity and claim discipline

- **Date:** 2026-12-10 · **Status:** `PROPOSED` (text review) · **Impact:** Product (H)
- **Proposal:** adopt `PRODUCT-VISION-AND-REQUIREMENTS.md` as the authoritative product statement, and
  the §S.3 prohibited-claims list as a binding constraint on all README/marketing copy.
- **Consequence:** README must stop implying `npm install -g` yields the repository's code (it installs
  1.8.3), and `EAMILOS_COMMAND_AUDIT.md` must be marked historical.
- **Awaiting:** founder approval of the product statement.

---

## Part 2 — Engineering decisions taken in Phase 00

Routine, reversible, within agent authority (§W.7). Recorded for continuity.

### E-01 — Documentation location and structure
- **Decision:** create `docs/programme/`, `docs/product/`, `docs/architecture/`, `docs/harnesses/`,
  `docs/integrations/`, `docs/testing/` and place Phase 00 deliverables there, **alongside** the
  existing six `docs/architecture/*.md` notes rather than replacing them.
- **Rationale:** §V says reuse existing structure and avoid parallel documentation systems. The existing
  notes are historical phase records and were left untouched.
- **Reversible:** yes.

### E-02 — Do not modify any source code in Phase 00
- **Decision:** no runtime changes, no renames, no deletions, no dependency bumps.
- **Rationale:** §A.2 — substantive runtime change belongs to its implementation phase. Every finding
  was recorded with an owning phase instead.
- **Note:** the `npm install --ignore-scripts` workaround was used **only** to obtain a working
  dependency tree for baseline measurement. It was not committed and is documented as a workaround, not
  a fix.

### E-03 — Evidence over inference when a probe is ambiguous
- **Decision:** the first `agents run` probe (instant-exit stub) reported `permission_denied`. Rather
  than record "harness execution is broken", the probe was repeated with a realistic blocking fixture
  and the finding was corrected to "execution works; the original failure was a fixture artefact".
- **Rationale:** §T.1.21 — tests must not fabricate evidence in either direction; a false negative is as
  damaging as a false positive.

### E-04 — Historical artefacts are non-authoritative
- **Decision:** `artifacts/*report*.md|json` and `EAMILOS_COMMAND_AUDIT.md` are classified **historical**
  (rank 6 in the precedence model) because they carry no commit hash, no reproducible command and, in
  the audit's case, a different OS/Node/version.
- **Reversible:** yes, if provenance is later established.

### E-05 — Readiness is reported as six measures, never one number
- **Decision:** implement §U.1 as-is. Do not publish a single "X % done".
- **Rationale:** §U.1 explicitly forbids the misleading single figure.

### E-06 — `AGENTS.md` created at repository root, deliberately short
- **Decision:** create `AGENTS.md` pointing at authoritative documents rather than duplicating the
  programme (§V.19).
- **Rationale:** long instruction files drift; pointers do not.

### E-08 — Amend `.gitignore` so programme documentation is version-controlled
- **Date:** 2026-12-10 · **Status:** `ENGINEERING_DECIDED` · **Impact:** Governance (H)
- **Finding:** `.gitignore` line 65 contained a bare `*.md` rule. Result: `AGENTS.md`, `docs/README.md`
  and the entire `docs/{programme,product,harnesses,integrations,testing}/` tree were **untrackable**.
  The repository's own existing docs survive only because they were committed before the rule was added
  (`git ls-files '*.md'` lists 14 files; all predate the rule). Had Phase 00 been committed naively, the
  entire programme governance layer — including the handoff a future agent depends on — would have been
  silently dropped. This directly defeats directive §T.6 (engineering agent continuity).
- **Decision:** keep the original rule (it guards against AI boilerplate floods), add explicit
  un-ignore rules for `AGENTS.md`, `EAMILOS_COMMAND_AUDIT.md`, and `docs/**/*.md`. Comment added in the
  file explaining why.
- **Verification:** `git check-ignore` confirms all 20 programme documents are now tracked-able;
  `git status` lists them as `??` (new, committable) rather than `!!` (ignored).
- **Reversible:** yes.
- **Note:** this is a `.gitignore` change only — no source code, no build, no runtime behaviour.

### E-07 — Phase 00 deliverable set
- **Decision:** produce the 19 documents listed in `PROGRAMME-STATUS.md`, following the directive's
  suggested filenames where they did not collide with existing files.
- **Rationale:** §V.

---

## Part 3 — Specification precedence (adopted)

Per directive §D.2, adopted verbatim as the governing order:

1. Explicit founder-approved decisions (this register, `FOUNDER_APPROVED` only)
2. Authoritative product and engineering specifications (`PRODUCT-VISION-AND-REQUIREMENTS.md`, the
   architecture specs, `MASTER-IMPLEMENTATION-ROADMAP.md`)
3. Approved architecture decisions and contracts
4. Current phase directive
5. Repository implementation guidance (`AGENTS.md`, code comments, README)
6. Historical documentation (`artifacts/`, `EAMILOS_COMMAND_AUDIT.md`, `docs/architecture/phase-*`)

**Conflict rule:** a lower rank never overrides a higher rank. If source code contradicts ranks 1–2,
the code is defective, not the spec. If a *founder decision* contradicts the directive, the decision
wins and the directive is amended — never silently reinterpreted (§D.2).

### Resolved conflicts (Phase 00)

| # | Conflict | Resolution |
|---|---|---|
| C-1 | README claims 7 "Production" adapters; `catalog.ts` marks 4 `production` | Catalog is authoritative (rank 5 > README prose where it describes code). README is defective → UX-09, Phase 10 |
| C-2 | `EAMILOS_COMMAND_AUDIT.md`: 27/27 working (v1.8.0, Windows, Node 24) | Historical (rank 6). Baseline §B7 supersedes it |
| C-3 | README `npm install -g @eamilos/cli` implies repo code | Registry serves **1.8.3**, repo is 1.9.0. README is misleading → Phase 10/12 |
| C-4 | Directive calls graph engineering a product pillar; repo has no workflow schema | Not a conflict: the cognitive graph is a different artefact. §J is a build → Phase 08 |
| C-5 | Directive §C.3 lists concerns as *potential*; Phase 00 found several present | Verified individually; unverified ones are marked `UNVERIFIED`, not assumed |

---

## Part 4 — Open questions for the founder (non-blocking)

1. Is there an existing provider account available for Phase 01's real-harness verification? Without it,
   Scenario 03 and Phase 01 acceptance are `BLOCKED`.
2. Is the Founder's working copy identical to `8abf4da`, or are there unpushed local changes that should
   become the true baseline?
3. Which platform is the founder's primary development machine (affects D-07 tiering and Phase 06).
4. Is npm publication of 1.9.0 intended, or should the README be corrected downward to 1.8.3 until
   Phase 12?

---

## Part 5 — Founder decisions recorded in Phase 01

Both entries below were issued by the founder in explicit written instruction on 2026-12-10. The
engineering agent transcribed them; it did not decide them. Neither entry changes any technical
evidence, readiness measure, or defect status.

### F-01 — Phase 00 accepted; Phase 01 authorised to continue

- **Date:** 2026-12-10 · **Phase:** 00 → 01 · **Status:** `FOUNDER_APPROVED`
- **Decision:** Phase 00 ACCEPTANCE record moved from `SUBMITTED_FOR_ACCEPTANCE` to
  `FOUNDER_ACCEPTED`; Phase 01 authorised to continue from its current checkpoint.
- **Conditions stated by the founder:**
  - Preserve the historical fact that **Phase 01 commenced before** formal Phase 00 acceptance was
    recorded. Do not backdate the approval. Do not repeat completed work.
  - Record the approval in this register, in `PROGRAMME-STATUS.md`, and in the relevant acceptance
    records.
  - Do **not** conflate founder acceptance with independent technical validation.
- **Consequences:** Phase 00 is closed as accepted. M1 (programme progress) is unaffected — Phase 00
  carries no programme weight, and no readiness measure moves because a document was accepted.
  D-01…D-09 remain `PROPOSED`: accepting a phase is not approving the architectural directions that
  phase recommended.
- **Recorded in:** `docs/programme/phase-00/ACCEPTANCE.md` (header + "Acceptance decision" section),
  `docs/programme/PROGRAMME-STATUS.md` §1.

### F-02 — CP-07 deferred as founder-authorised real-environment validation

- **Date:** 2026-12-10 · **Phase:** 01 · **Status:** `FOUNDER_APPROVED`
- **Context:** CP-07 (real harness execution, 15 % of Phase 01) requires invoking a genuine
  provider-backed harness. This environment contains **no harness binaries**, and the founder's own
  harness installations are **not reachable from this execution environment**. MD-001 forbids
  substituting a mock or recording a fabricated pass, so the checkpoint could only be `BLOCKED`.
- **Decision:** CP-07 is recorded as
  **`DEFERRED — Founder-authorized, pending real-environment validation`**, and the founder will
  personally perform real harness execution and end-to-end validation after all 12 development
  phases are complete.
- **Explicit constraints stated by the founder:**
  - Do **not** install additional harnesses, use external accounts, or substitute mocked execution
    for real verification.
  - Do **not** mark CP-07 as passed, and do **not** claim real harness execution has been verified.
  - The deferral must **not** block subsequent phases; continue all remaining engineering work
    without waiting.
  - Apply the same treatment to later **environment-dependent** verification requirements, while
    still completing all feasible implementation and automated testing.
- **What "deferred" means operationally — and what it does not:** the checkpoint stays unimplemented
  and unverified. Work that does *not* require a real harness still proceeds in full: fixtures,
  process-lifecycle correctness, workspace isolation, validation gating, failure handling, automated
  tests. Anything that would require a mock harness to "pass" is **not** written, and no result is
  upgraded. The deferral is inherited by CP-10 and CP-12 as a standing backlog item.
- **Consequences:** Phase 01 can reach a defined terminal state without a real harness invocation,
  and that state is reported as *incomplete on Q.6*, not as complete.
- **Recorded in:** `docs/programme/phase-01/ACCEPTANCE-MATRIX.md` §Q.6,
  `docs/programme/PROGRAMME-STATUS.md`, and the Phase 01 final validation backlog.

---

## Phase 04 decisions (2026-12-10)

**D-04-01 — Free Only rejects subscription-included resources.**
A subscription is not free: it is a cost already paid, and drawing on it consumes an allowance the
founder bought. A user wanting the subscription selects Subscription Included, and the rejection says
so by name. *Consequence:* a founder with only a subscription and Free Only sees refusals, with an
instruction naming the correct policy.

**D-04-02 — Subscription Included permits an unobserved allowance; no other policy does.**
Two of the three providers examined document no remaining-quota header
(`PROVIDER-RESOURCE-EVIDENCE.md` §3.4). Requiring an observation would refuse every subscription
resource in practice. The cost falls on the founder's own subscription, so proceeding is proportionate,
and the assumption is recorded in the decision.

**D-04-03 — `ResourceGate` is inert when no router is configured.**
Deleting `CandidateSelector` would break eight paths; leaving it authoritative would leave two
authorities. The gate makes the router authoritative *when present* and preserves Phase 03 exactly
when absent. *Consequence:* the 837 inherited tests remain evidence about the product.

**D-04-04 — A replenishment is not a contradiction.**
Allowance going up is normal for a token-bucket provider. Only a DECREASE beyond tolerance is a
contradiction. Found by fixture, fixed in `92641dc`; both directions tested.

**D-04-05 — The TUI path is recorded FAIL, not deferred.**
`P04-AC-018` and `-151` are implementation requirements with an owner. §Z.3 forbids reclassifying them
as founder-deferred verification. *Consequence:* Phase 04 is assessed at 98, not 100.

**D-04-06 — No acceptance granted by engineering.**
The assessment (98/100) is a recommendation. The founder decides whether the two FAILs may carry into
Phase 05.

## Founder decisions

**FD-004 — Phase 04 qualified acceptance (2026-12-10).**
Qualified development acceptance of Phase 04 at **98 / 100**, preserving both FAILs and the deferred
external verification. `P04-D-02` carries into Phase 05 as a **mandatory inherited P1 defect** and must
be repaired as the **first** Phase 05 implementation checkpoint. **8.82 pp of 9 pp released; 0.18 pp
retained** until `P04-AC-018` and `P04-AC-151` are repaired and verified — the later release is a
reconciliation of withheld allocation, **not new Phase 05 progress**. TUI routing is **not cosmetic**:
every TUI-originated execution must pass the same authoritative policy, eligibility, ranking,
reservation and execution boundaries as CLI and mission execution, demonstrated by controlled
execution rather than by asserting a mock was called. All Phase 04 corrections, tests, demonstrations,
security gates and inherited gaps are preserved. Full record: `phase-04/FOUNDER-DECISION-004.md`.
*Supersedes:* D-04-06 (the decision engineering declined to take).

**D-05-01 — MD-005 §Y text is committed before any Phase 05 implementation.**
All 263 requirement statements were recorded in
`phase-05/ACCEPTANCE-REQUIREMENTS-MD005-SECTION-Y.md` in the commit that opens the phase, before a
single line of Phase 05 code. Phase 02 closed with 126 of 133 texts unrecoverable because it did not
do this; the cost is paid once per phase and it is cheap. *Consequence:* the acceptance matrix can
quote every requirement rather than paraphrase an intention.

**D-05-02 — The retained Phase 04 allocation is reconciled, never double-counted.**
Repairing `P04-D-02` releases the 0.18 pp withheld by FD-004. That 0.18 pp is Phase 04's,
recognised late; it is excluded from Phase 05's own 8 % claim. Reported as two separate figures.

**D-05-03 — The resource authority is composed in exactly one place.**
`loadResourceAuthority()` is the only production construction site for a router or gate. It refuses to
build from a registry it cannot validate, from state that failed validation, or from facts it was not
given. *Consequence:* "no authority" is always accompanied by a reason printed where the user can see
it, and there is no second composition path to drift from this one.

**D-05-04 — Permission is derived from the registry's authorisation statements, not left empty.**
`permissionFor` is default-deny, which is right for a user control nobody filled in. It was wrong for
the registry, which states `authorised: true|false` on every binding. Leaving the control surface empty
produced a product that refused every resource for `permission` — safe and useless, and a product that
only refuses teaches users to disable the check. *Consequence:* an unauthorised binding stays refused;
an authorised one is not refused for lack of a permission nobody ever had a way to grant.

**D-05-05 — Authentication is never assumed, even to make routing work.**
After D-05-04 every resource was refused for `authentication: not probed`. The repair was an explicit
`axes` injection point, not a default. EAMILOS may not authenticate (F-02) and §C.4 forbids
infrastructure granting permission by itself. *Consequence:* a fresh installation routes nothing until a
probe supplies facts. Read as correct behaviour with a poor message (**P05-D-01**), not as a bug to be
worked around.

**FD-005 — CP-01 accepted; `-018`/`-151` reconciliation authorised (2026-12-10).**
CP-01 engineering corrections accepted at `56692b8`. `P04-AC-018`, `P04-AC-151`, `P05-AC-013` and
`P05-AC-014` may be marked PASS **only where evidence satisfies the complete original texts**;
`P04-D-02` and `P05-D-02` closed where evidence establishes resolution; **0.18 pp released**; CP-01
recorded at **7/7**. The historical finding — that Phase 04's resource router was never connected to
production execution — is **preserved, not erased**. Full record: `phase-05/FOUNDER-DECISION-005.md`.

**D-05-06 — P05-D-01 is an operational gap: severity raised P3 → P2, owner CP-02.**
A product that cannot route anything on a fresh installation has not integrated with production; the
message was the smaller half of the problem. The fail-closed behaviour is preserved, and nothing is
fabricated to make routing succeed. What changes is that the wiring must actually exist: discovery must
supply the facts the authority needs, and readiness must be derived from what was observed rather than
defaulting to "unknown forever". *Consequence:* CP-02 is no longer only architecture recovery; it
carries a repair.

---

**D-05-07 — Phase 05 adopts integrity contracts rather than new formats (2026-12-10).** CP-02's audit
found six checkpoint implementations and five memory stores. The phase adds **one memory record type**
(SQLite, authority-ranked) and **one checkpoint contract** (content hash, sequence, parent, atomic
publish) adopted from `comms/a2a/EamilosCheckpointStore.ts`. It adds no seventh checkpoint shape and
merges no memory stores. Rationale: a seventh format is a portability liability, and the requirement set
needs the *properties*, not another file layout.

**D-05-08 — Continuity is wired as an optional dependency, not a mandatory stage (2026-12-10).**
`SessionConfig.continuity` mirrors CP-01's `resourceGate`. When absent, behaviour is Phase 03's exactly.
Rationale: the inherited 1251-test suite must keep proving something true rather than being rewritten to
accommodate a new path, and continuity failure must never block execution — it is evidence *about* a
run, not a precondition for it.

**D-05-09 — Handoff and recovery remain unwired at Phase 05 close (2026-12-10).** Both are complete and
tested. Neither is invoked by a product path, because no product path yet requests a handoff or runs a
recovery at startup. Recorded as `NOT_WIRED` rather than claimed as integrated, which is the exact
discipline `P04-D-02` was repaired to establish.

**D-05-10 — No command may resume, approve or clear a blocking condition (2026-12-10).**
`P05-AC-201`/`-203` are satisfied through CP-11's authorization requirement plus the existing mission and
approval surfaces. A `continuity switch --force` would have created a second authorization path
(§A.6/§D.2), so it does not exist.
