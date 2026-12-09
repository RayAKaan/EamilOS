# PROGRAMME STATUS

**Live status document — the first thing a new agent reads after `AGENTS.md`.**
**Last updated:** 2026-12-10 (Phase 00 closure)

---

## 1. Where we are

| Field | Value |
|---|---|
| **Current phase** | **00 — Programme definition and repository reconciliation** |
| Phase 00 status | `SUBMITTED_FOR_ACCEPTANCE` |
| Phase 01 status | `NOT_STARTED` — **not authorised** |
| Baseline commit | `8abf4da9ff8189189223042e937564fc66f7ae62` (`main`) |
| Phase 00 checkpoint commit | `c549478607cdeae0ad661768e0e42408bb5f0d4e` (documentation only) |
| Repository state at baseline | clean working tree, no tags, no releases, 0 open PRs |
| Repository last modified upstream | 2026-10-04 |
| Programme progress (M1) | **0 %** (no phase founder-accepted; Phase 00 carries no weight) |
| Mandatory scenarios passing (M4) | **0 / 30** |
| Release gates satisfied (M6) | **0 / 8** |

---

## 2. Six readiness measures (§U.1 — never averaged)

| # | Measure | Value | Basis |
|---|---|---|---|
| M1 | Programme progress | **0 %** | no accepted implementation phase |
| M2 | Implementation coverage | **≈ 39 %** | capability-weighted; see acceptance matrix §1.1 |
| M3 | Verification coverage | **≈ 5 %** | capabilities with L5+ evidence |
| M4 | Integration readiness | **0 / 30** | mandatory scenarios |
| M5 | User readiness | **not measured** | no usability testing performed |
| M6 | Release readiness | **0 / 8** | release gates |

> The previous informal "overall ≈ 45 %" is **superseded** and must not be quoted. M2 ≈ 39 % and
> M3 ≈ 5 % are different quantities measuring different things; the gap between them is the programme.

---

## 3. Headline finding

> **EamilOS compiles, builds, renders a TUI, passes 628 unit tests — and cannot complete its own
> headline workflow.**

`eamilos mission run "<goal>"` returns `active` after **10 iterations, 0 executions**, escalating with
*"Maximum planning budget reached"*, because the default planner emits zero task proposals. The only
verified end-to-end execution path is `eamilos agents run <agent> "<prompt>"`, which bypasses the
mission, task graph, scheduler, checkpoints and validation entirely.

The repository is *one dependency-injection seam* away from doing real work, and several subsystems
away from doing it *trustworthily*.

---

## 4. Accepted checkpoints

| Phase | Checkpoint | Status |
|---|---|---|
| 00 | Repository baseline recorded | complete |
| 00 | Subsystem inventory + capability classification | complete |
| 00 | Specification reconciliation + precedence model | complete |
| 00 | Product requirements reconciled | complete |
| 00 | Governance (risks, decisions, AGENTS.md) | complete |
| 00 | 12-phase roadmap + acceptance matrix | complete |
| 00 | Phase 01 handoff | complete |

No implementation phase has an accepted checkpoint.

---

## 5. Blockers and known issues

### Blocking Phase 01 acceptance
| ID | Issue | Needs |
|---|---|---|
| B-01 | No real harness/provider account available for verification | **Founder input** — which provider account may be used |
| B-02 | `npm ci` fails on Linux/glibc (`opencode-ai` postinstall) | engineering fix (Phase 01 WP2) |
| B-03 | Founder's working copy may differ from `8abf4da` | **Founder confirmation** |

### Blocking later phases
| ID | Issue | Needs |
|---|---|---|
| B-04 | Herdr upstream unconfirmed | **D-04** before Phase 06 |
| B-05 | Supported platforms undecided | **D-07** before Phase 11 |
| B-06 | Graph editor technology undecided | **D-03** before Phase 08 UI work |
| B-07 | Harness verification scope undecided | **D-05** before Phase 03 |

### Non-blocking open decisions
D-01 (runtime consolidation approach), D-02 (lifecycle states), D-06 (`mission run` seam phase),
D-08 (intelligence optionality), D-09 (product statement) — all `PROPOSED`, see `DECISION-REGISTER.md`.

---

## 6. Highest-priority defects (carried into Phase 01)

| # | Defect | Severity | Ref |
|---|---|---|---|
| 1 | `mission run` executes nothing (null planner) | Critical | R-A04 |
| 2 | Verification never gates `COMPLETED` | Critical | R-A05 |
| 3 | `npm ci` broken on Linux/glibc | High | R-H01 |
| 4 | Free Only mode / resource engine absent | Critical | R-C01…C04 |
| 5 | Cancellation may not kill the process | High | R-A02 |
| 6 | Catalog labels and auth inference mislead | High | R-B01, R-B02 |
| 7 | 3 critical + 7 high dependency CVEs; CI gate non-blocking | High | R-G07 |
| 8 | `doctor` reports false failures on every run | Medium | INT-07 |
| 9 | Docs and npm registry disagree with the repository | High | R-J01, R-H03 |
| 10 | 628 green tests, 0/30 scenarios → false confidence | High | R-J07 |
| 11 | Test suite not hermetic: passes once, fails on re-run | High | R-J09 |

---

## 7. Next actions (in order)

1. **Founder:** review `docs/programme/phase-00/ACCEPTANCE.md` and record acceptance or rejection.
2. **Founder:** answer D-04 … D-09 and the four open questions in `DECISION-REGISTER.md` Part 4.
3. **Founder:** authorise Phase 01 explicitly (no phase begins on implication).
4. **Phase 01 agent:** read `PHASE-01-HANDOFF.md` in full; begin with 01-1 (reproduce) and 01-2 (`npm ci`).

---

## 8. Documents in force

Authoritative (rank 1–3): `DECISION-REGISTER.md` (approved entries only) · `PRODUCT-VISION-AND-REQUIREMENTS.md` ·
`MASTER-IMPLEMENTATION-ROADMAP.md` · `MASTER-ACCEPTANCE-MATRIX.md` · the four `docs/architecture/`
specifications · `docs/harnesses/HARNESS-COMPATIBILITY-REGISTER.md` ·
`docs/integrations/HERDR-INTEGRATION-ASSESSMENT.md`.

Governance: `PROGRAMME-STATUS.md` (this file) · `RISK-REGISTER.md` · `AGENTS.md` · `docs/README.md`.

Historical / non-authoritative (rank 6): `artifacts/**` · `EAMILOS_COMMAND_AUDIT.md` ·
`docs/architecture/phase-a|c|d|e|f-*.md` · `docs/architecture/universal-agent-platform.md` ·
`packages/cli/ADAPTIVE_TERMINAL_MULTIPLEXING.md` · `DEPRECATION.md`.

---

## 9. Standing rules for whoever reads this next

- Do not begin Phase 01 or any later phase without explicit authorisation.
- Do not mark a phase `FOUNDER_ACCEPTED`; only the founder can.
- Do not report a capability as working without stating its evidence level.
- Do not delete, rename or refactor existing modules without a phase work package and parity evidence.
- Update **this file** at every checkpoint. It is the handoff.
