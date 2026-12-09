# AGENTS.md — EamilOS engineering instructions

For AI engineering agents working in this repository. **Read this file first, then the documents it
points to.** Do not duplicate the programme here; read it.

---

## Product identity

EamilOS is a **universal orchestration and execution harness for AI CLI coding agents** — the *harness of
harnesses*. It does not contain, sell or route a model. It coordinates the harnesses the user already
installed, preserves their work across switches, and refuses to claim what it has not verified.

If a change makes the collection of harnesses *less* useful together, it is the wrong change.

---

## Read before you work

| Need | Document |
|---|---|
| Where the programme is right now | `docs/programme/PROGRAMME-STATUS.md` |
| What the product is | `docs/product/PRODUCT-VISION-AND-REQUIREMENTS.md` |
| What you are allowed to build now | `docs/programme/MASTER-IMPLEMENTATION-ROADMAP.md` |
| How your work will be judged | `docs/programme/MASTER-ACCEPTANCE-MATRIX.md` |
| What is already known to be broken | `docs/programme/CAPABILITY-REGISTER.md` |
| What must not break | `docs/programme/RISK-REGISTER.md` |
| Decisions already made / not made | `docs/programme/DECISION-REGISTER.md` |
| Current architecture and its conflicts | `docs/architecture/CURRENT-AND-TARGET-ARCHITECTURE.md` |
| Baseline facts and commands | `docs/programme/PHASE-00-REPOSITORY-BASELINE.md` |
| Full document map | `docs/README.md` |
| The phase you are in | `docs/programme/phase-00/PHASE-01-HANDOFF.md` and successors |

---

## Specification precedence

1. Founder-approved decisions (`DECISION-REGISTER.md`, `FOUNDER_APPROVED` only)
2. Authoritative product and engineering specifications
3. Approved architecture decisions and contracts
4. The current phase directive
5. Repository implementation guidance (this file, code, README)
6. Historical documentation (`artifacts/`, `EAMILOS_COMMAND_AUDIT.md`, `docs/architecture/phase-*`)

A lower rank never overrides a higher rank. **Code that contradicts ranks 1–2 is defective, not
authoritative.**

---

## Non-negotiable engineering principles

1. **Preserve working functionality.** Never delete a module before its consumers and replacement are established.
2. **Evidence precedes replacement.** Verify before you rewrite.
3. **One authoritative runtime.** Never create a second execution path.
4. **AI output is not state.** Plans, summaries and "done" claims are observations.
5. **Policy before optimisation.** Mandatory constraints are evaluated before ranking or speed.
6. **Unknown blocks.** An unknown mandatory condition blocks the action; it never defaults to permissive.
7. **User authorisation governs sensitive operations.** AI cannot authorise itself.
8. **Free Only never silently spends money.** Not on failure, not on retry, not on "one more try".
9. **Provider terms are respected.** No account creation, rotation or circumvention.
10. **Uncertainty is preserved.** Never substitute `0`, `∞` or an estimate for an unknown quantity.
11. **A catalog entry is not an integration.** Declared support is not verified support.
12. **Terminal state is not mission state.** A dead terminal is not a cancelled task; a clean exit is not success.
13. **Checkpoints must preserve continuity** across harness changes and restarts.
14. **Concurrency preserves workspace integrity.** No uncontrolled writes to one working tree.
15. **A clean merge is not correctness.** Verify outcomes, not conflicts.
16. **Completion requires validation.** Agent claims and `COMPLETED` flags are not evidence.
17. **Loops are bounded** or explicitly governed, observable and cancellable.
18. **Recovery never duplicates accepted work.**
19. **Security applies from Phase 01**, not Phase 11.
20. **Documentation must match the artefact**, including the published npm version.
21. **Tests must not fabricate evidence** — in either direction. A false pass and a false fail are both defects.
22. **Do not reopen an accepted phase without evidence.**
23. **New dependencies require justification** and a licence check.
24. **Public interfaces follow compatibility discipline.**
25. **No silent scope changes.** Record them.

---

## State authority

| State | Owner |
|---|---|
| Mission, tasks, dependencies | `core/mission/MissionEngine` |
| Execution attempt + OS process | the authoritative execution runtime (Phase 02 target) |
| Events / audit | `MissionEventStore`, `LoopEventLog`, `RuntimeEventLog` (hash-chained) |
| Approvals | `core/approvals/ApprovalStore` |
| Resource/quota observations | resource engine (Phase 04 target) |
| Git workspace | `distributed-mission/GitWorkspaceCoordinator` |
| Interactive terminal | Herdr (Phase 06) / PTY today — **observation only** |

A UI component may display only states it read from these owners. It may never fabricate a status.

---

## Engineering workflow

`Inspect → Reproduce → Plan → Implement → Test → Validate → Review → Record → Accept`

Per change: read the relevant files first · make the smallest coherent change · keep strict TypeScript
passing · handle failures explicitly · add a regression test · update the owning document if behaviour
or status changed.

---

## Testing requirements

- State the **evidence level** of every claim: L1 doc · L2 code · L3 unit · L4 mocked integration ·
  L5 real subsystem · L6 installed product · L7 real-world workload · L8 independent validation.
- A mocked test is never evidence of harness compatibility.
- Real harness runs must use isolated repositories and authorised accounts only.
- Never invoke a provider in a way that could incur unauthorised charges or modify a user repository.
- If credentials or platforms are unavailable, record the test as `BLOCKED`/`SKIPPED` with the reason.
  Never fake a pass.

Baseline reference: 113 files / 628 tests pass; **0 of 30 mandatory scenarios pass**. Keep the first
number green; raise the second.

---

## Git discipline

- Never force-push, reset, prune worktrees, delete branches or rewrite history without explicit authorisation.
- Preserve uncommitted user work; never assume the clone matches the remote.
- Small, meaningful commits with conventional messages; reference the work package (e.g. `feat(01-2): …`).
- Never commit secrets, `.env`, tokens or patient data. Verify changed files before committing.
- Record the commit identifier in the phase handoff.

---

## Phase boundaries

- Work only inside the **current, explicitly authorised** phase.
- Subordinate work packages may be reordered inside a phase; **phase boundaries may not move**.
- Do not implement future-phase features because they seem convenient or adjacent.
- If a change is genuinely required in another phase, raise it as a decision — do not silently cross the line.

---

## Acceptance

Phase states: `NOT_STARTED` · `IN_PROGRESS` · `BLOCKED` · `DEVELOPMENT_COMPLETE` ·
`VERIFICATION_COMPLETE` · `SUBMITTED_FOR_ACCEPTANCE` · `FOUNDER_ACCEPTED`.

**Only the founder sets `FOUNDER_ACCEPTED` and authorises release.** An agent may reach
`SUBMITTED_FOR_ACCEPTANCE` and must stop there.

---

## Handoff

Every phase ends with a handoff document containing: current phase · accepted checkpoints · relevant
commit ids · implemented functionality · verification evidence with levels · known defects · deferred
work · approved decisions · open decisions · required next actions · prohibited premature work.

Write it into `docs/programme/` and update `docs/programme/PROGRAMME-STATUS.md`. Never rely on a single
conversation to carry context forward.

---

## Known baseline traps (read before touching these)

| Area | Trap |
|---|---|
| `npm ci` | Fails on Linux/glibc via `opencode-ai` postinstall. Do not "fix" by `--ignore-scripts` in CI — fix the resolution. |
| `MissionControl` | **Three unrelated classes** share this name. Grep will mislead you. |
| Execution | Four components claim execution ownership. Determine which one the path you are editing actually uses. |
| `cognitive-graph` | It is a *mission history* graph, **not** a user workflow engine. |
| `mission run` | Currently executes nothing. Do not add features on top of it until the planner seam is fixed. |
| `doctor` | Reports Node built-ins as missing. Do not trust its "core dependencies" line. |
| Docs | README claims behaviour the code does not have; npm serves 1.8.3 while the repo is 1.9.0. |
| Tests | 628 green tests coexisted with a non-functional product. Green ≠ working. |

---

*Maintained by each phase. Keep it short; keep it true.*
