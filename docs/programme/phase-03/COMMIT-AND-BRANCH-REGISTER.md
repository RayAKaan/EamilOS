# Phase 03 — Commit and Branch Register

**Directive:** EAMILOS-MD-003 §Z.8, §AC.2.
**Nothing here has been pushed, reviewed, merged or CI-verified.**

---

## Branch

| Branch | Base | Purpose |
|---|---|---|
| `engineering/phase-03-universal-harness-integration` | `b1d97a3` | Phase 03 |
| `engineering/phase-02-unified-runtime` | `0b0176f` | Preserved, final `b1d97a3` |
| `engineering/phase-01-functional-foundation` | — | Preserved, final `0b0176f` |
| `main` | — | Local `0f1519a`; does **not** contain Phase 01–03 work |

`origin/main` is `8abf4da`. Local/remote divergence is unchanged from Phase 02.

## Phase 03 commits

| Commit | Description |
|---|---|
| `80c7b34` | CP-01 governance — 179 requirement texts preserved verbatim, execution plan, baseline reconciliation |
| `93ec1cb` | CP-02 catalog audit — 35 entries, 5 structural defects |
| `091bcc1` | CP-03 universal adapter contract — capability honesty, explicit unsupported |
| `4a101b1` | CAT-01/CAT-02 — six harnesses can now actually be invoked |
| `c13ed05` | CP-04/CP-05/CP-10 — discovery, readiness, error taxonomy |
| `eba72e0` | CP-06 configuration precedence and capability matching |
| `ec9fdd6` | CP-07 capabilities + CP-11 basic goal execution |
| `51b5d9d` | SEC-P02-001 — real upgrade of the shipping package |
| `2672be7` | CP-13 Phase 03 demonstration 37/37, and the defect it found |
| `a54009d` | CP-14 acceptance matrix (179/179) and acceptance record |
| `95a4a29` | CP-14 Phase 04 handoff and compatibility matrix |
| `613ab64` | CP-14 validation backlog |
| `e78cbbb` | CP-14 final report |

## Branch preservation

No reset, force-push, squash, rewrite or branch deletion was performed in Phase 03.

## Recovery

Cumulative bundles in `/home/user/eamilos-archive/`. A plain `git clone` of a bundle does **not** work;
restore with:

```sh
git init <dir> && cd <dir>
git fetch <bundle> 'refs/heads/*:refs/heads/*'
git branch --list          # expect 4 branches
```

**A bundle inside the same sandbox is not a durable external backup.** If the sandbox is lost, so are
these bundles. Exporting the repository is a founder action.
