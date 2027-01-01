# Execution queue — remaining work before merge

## In progress / next
1. Commit the repair branch (`engineering/regression-repair-and-ci-stabilization`) — do NOT force-push or rewrite history; small conventional commits referencing work package `01-2`.
2. Push the branch to `origin`.
3. Verify Ubuntu CI via GitHub Actions (`.github/workflows/ci.yml` Node 20/22 matrix); update `CI-VERIFICATION.md` with run IDs.
4. Address any Ubuntu CI failures (known baseline files listed in CI-VERIFICATION.md) using the same cross-platform fixes already applied on Windows.
5. Confirm fresh-clone `npm ci`, typecheck, build, and full test suite on CI.
6. Update mandatory records (this directory) with CI evidence.
7. Reach `SUBMITTED_FOR_ACCEPTANCE` for Phase 08B and stop — only the founder sets `FOUNDER_ACCEPTED` / authorises release.

## Blocked
- Ubuntu/macOS CI cannot be run locally; must use pushed branch + GitHub Actions.
- Founder acceptance / release readiness (not claimed).

## Prohibited (do not do)
- Phase 08C / Phase 09 / unrelated features.
- Test deletion, weakening, or unconditional skips.
- Timeout inflation without documented root cause.
- Security bypass or mocks replacing integration tests.
- Force-push / history rewrite.
- Fabricated evidence or false `COMPLETED` claims.

## Definition of done (this directive)
- Windows suite green (done).
- Ubuntu CI green (pending).
- 0 dependency vulnerabilities (done).
- typecheck + build pass (done).
- Mandatory records present (this directory).
- Branch pushed and CI verified.
- Phase 08B at `SUBMITTED_FOR_ACCEPTANCE`, no founder acceptance claimed.
