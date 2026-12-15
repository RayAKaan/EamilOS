# Archive inventory — consolidated 2026-12-13

## Retention decision

36 incremental bundles accumulated across MD-013/014/015/008, ~120 MB, which pushed the workspace past its
snapshot budget (152.4 MB / 7,272 files vs a 128 MB / 10,000-file cap) and cost 1,434 files their persistence.

Before pruning, every head of every bundle (437 refs across 36 files) was checked against the live repository:
**0 were missing, 0 were unique to an old bundle.** No bundle held work that existed nowhere else. The checkpoint
commits are preserved in the repository history itself, which is where they belong — a bundle was only ever a
redundant copy used to prove restoration.

## Retained

| File | Size | SHA-256 | Note |
|---|---|---|---|
| `eamilos-CONSOLIDATED-FINAL.bundle` | 4359040 B | `b2f423b2848650f643657c3860c4451e5895ea694c19ee61baea01226ff47a60` | **superset:** ALl branches + tags at HEAD ba04651, restore-verified |

## Removed (contents fully contained in the retained bundle and in repository history)

The 36 incremental bundles were deleted after the verification above. Their names and the refs they carried are
recoverable from the repository's own reflog and tags:

- `p08-start-20261213-1947.bundle` — phase-07 tip 364bb2e (superseded by the consolidated bundle)
- `eamilos-md015-final-20261213-1930.bundle` — 364bb2e
- `md014-*.bundle` (5 files) — MD-014 checkpoints be8b44f, 3b7c224, 27be174, 1dc8fc6
- `md013-*.bundle` (8 files) — MD-013 checkpoints 6065783, 552db44
- `eamilos-phase07-*.bundle` (3 files) — Phase 07 close
- `eamilos-phase0[0-6]-*.bundle` — per-phase checkpoints, all ancestors of HEAD

Tags preserved in the repository and in the retained bundle: `consolidation-complete`, `md013-baseline`,
`md013-final-candidate`, `v1.2.7`, `v1.2.8`.
