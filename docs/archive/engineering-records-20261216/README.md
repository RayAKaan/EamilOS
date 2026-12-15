# External engineering records (archived 2026-12-16)

## Provenance

These records originally lived in the restored takeover workspace alongside the
repository, outside version control. They were copied into the repository under
the Founder authorization to publish the complete engineering record. Source
files were not modified in place. The takeover report has one privacy
sanitization: the local Windows profile path was replaced with `<USERPROFILE>`.

These are point-in-time records. Statements such as "Do not begin Phase 08" and
"acceptance withheld" describe their original snapshot. Current programme state
is recorded in `docs/programme/phase-08/ACCEPTANCE-LEDGER.md` and
`docs/programme/phase-08/08B-ACCEPTANCE.md`: Phase 08 is in progress, 08B is
open, no acceptance has been granted.

## Included

| Source in takeover workspace | Archived copy | Description |
|---|---|---|
| `.md013/BASELINE.md` | `md013-baseline.md` | MD-013 baseline and final candidate checkpoint |
| `.md014/LEDGER.md` | `md014-ledger.md` | MD-014 completion ledger |
| `.md015/LEDGER.md` | `md015-ledger.md` | MD-015 evidence-reconciliation final ledger |
| `eamilos-archive/BUNDLE-INVENTORY.md` | `bundle-inventory.md` | Retention and verification record for consolidated recovery bundles |
| `.md08/harness/controlled-harness.sh` | `harness/controlled-harness.sh` | Controlled harness script used for verification runs |
| `EAMILOS-LOCAL-TAKEOVER-REPORT.md` | `takeover/EAMILOS-LOCAL-TAKEOVER-REPORT.md` | Restoration, verification, and environment-limit report (profile path sanitized) |

## Already tracked, not duplicated

- `.md015/DEPENDENCY-AUDIT.md` is byte-identical to
  `docs/programme/phase-07/MD-015-DEPENDENCY-AUDIT.md`.
- `p07installed/INSTALLED-EVIDENCE.md` is byte-identical to
  `docs/programme/phase-07/MD-013-INSTALLED-EVIDENCE.md`.
- `.md015/adjudication.json` is byte-identical to
  `docs/programme/phase-07/MD-015-AC-ADJUDICATION.json`.

## Deliberately not published

- `.md015/install/` and `.md015/studio-state/`: installed runtime trees,
  generated logs, and generated worker credential/key state.
- `.md015/adjudicate.py`, `.md015/adjudicate2.py`, and
  `.md015/adjudication-v1.json`: intermediate working scripts and draft data;
  the final adjudication is already tracked in `docs/programme/phase-07/`.
- `cftest/run.cjs` and `p07installed/package.json`: scratch test and install
  manifests, not engineering documentation.
- `eamilos-archive/eamilos-CONSOLIDATED-FINAL.bundle`: recovery archive kept
  unchanged outside version control; its commits are already in Git history.
- Test/build logs, runtime databases, dependency caches, and `.harness-*`
  command artifacts: generated, temporary, or machine-specific data.
