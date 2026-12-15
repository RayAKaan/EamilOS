# MD-008 — RECOVERY ATTEMPT, AND WHY RECONSTRUCTION IS REFUSED

Status: **NOT RECOVERED. NOT RECONSTRUCTED.** Escalated to the founder.

## 1. What was searched (executed, with results)

| Location | Command | Result |
|---|---|---|
| Working tree, all docs | `grep -rl "MD-008" docs/ --include=*.md` | **1 file**: `phase-07/EXECUTION-LEDGER.md` (a *reference to its absence*), no directive text |
| Directory | `ls docs/programme/` | `phase-00 … phase-07` only. **No `phase-08`** |
| Directory (deep) | `find docs -maxdepth 3 -type d -name "*08*"` | **no match** |
| Git history, deletions | `git log --all --diff-filter=D --name-only \| grep -iE "008\|directive"` | **no match** — no deleted MD-008 file ever existed in history |
| Git commits | `git log --all --oneline \| grep -i "md-008"` | **no match** |
| Git branches / tags | `git branch -a`, `git tag` | 8 phase branches (01–07 + consolidation), tags `v1.2.7`, `v1.2.8`; no phase-08 branch |
| Archives | `ls /home/user/eamilos-archive/` | Phase 01–07 bundles only; **no Phase 08 bundle** |
| Master directives | `ls docs/programme/*DIRECTIVE*` | only `EAMILOS-MASTER-DIRECTIVE-000.md` |

## 2. Verdict: the MD-008 text does not exist in this repository

This is a negative result from an exhaustive search, not an inference from a single failed `grep`. The
directive's content — its 24 checkpoints and its 360 acceptance requirements — **cannot be recovered**,
because there is no copy to recover.

## 3. Why reconstruction is REFUSED

The founder directive authorises "MD-008 recovery-or-reconstruction". That authorisation makes it
*permitted* to reconstruct. It does not make reconstruction *possible*, and it does not make invention
*truthful*.

- MD-009 §B.7 forbids replacing the original acceptance requirements with a summary.
- MD-009 §AD fixes exactly 360 Phase 08 requirements.
- Any 24 checkpoints and 360 identifiers I produce would be **my design decisions wearing the original's
  names**. They would be indistinguishable, in the record, from recovered text unless every single one were
  labelled as invented — and at that point they are not requirements, they are proposals.
- A reconstructed acceptance basis that is then used to score Phase 08 would manufacture the appearance of
  a governed programme where none exists. That is the specific failure the programme's governance most
  plainly forbids.

**The standing instruction "do not invent missing original requirement texts; provisional IDs marked and
excluded from historical weighting" applies directly.** I will not mark 360 invented items and call that
reconstruction.

## 4. What is offered instead

A **PROPOSED-PHASE-08-SPECIFICATION**, clearly labelled as a proposal authored in this cycle, standing
entirely outside the historical weighting, and requiring founder approval before any Phase 08 work begins.
It is not MD-008, it is not numbered as MD-008, and it carries no acceptance authority.

Deliberately not produced in this cycle: writing 24 checkpoints and 360 requirements of invented
specification is a substantial design act. Producing it unasked, in a cycle whose directive was to finish
Phase 07, would be scope substitution — the founder asked for Phase 07 completion, and Phase 07 is not
finished.

## 5. Consequence for the programme

| Item | State |
|---|---|
| Phase 08 specification | **ABSENT — BLOCKED_FOUNDER_INPUT** |
| Phase 08 implementation | NOT STARTED (correctly: directive forbids it this cycle) |
| Phase 09 CP-01 | BLOCKED at P09-AC-011/012 — no graph foundation to build on |
| Phase 09 CP-07, CP-16 | UNREACHABLE |
| Phase 07 | Unaffected. §B.5 authorised continuing Phase 07 as recorded |

Escalation category (MD-009 §AP): *mandatory requirements impossible within existing authorization*.

**No founder answer received** as of this record. MD-010 refusal reply was sent; the question stands.
