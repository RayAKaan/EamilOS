# MD-015 §5 — Dependency Audit Reconciliation

Reconciled against MD-014's carried figure: 0 critical / 4 high / 6 moderate.

## The finding that governs every disposition

The 10 advisories are **entirely outside the shipped package's runtime dependency
closure**. `packages/cli/package.json` declares 12 runtime dependencies
(`acorn, better-sqlite3, chalk, commander, execa, nanoid, node-pty, ora,
simple-git, ws, yaml, zod`); the tarball ships `dist/**/*.js`, `dist/**/*.d.ts`,
`bin/eamilos`, `README.md` only. `vite`, `vitest`, `postcss`, `source-map-js`,
`glob`, `minimatch`, `brace-expansion` and `rimraf` are build/test-only and reach
an installing user through no path at all.

Verified rather than argued:

| Check | Result |
|---|---|
| `npm audit --omit=dev --audit-level=high` (repo) | **found 0 vulnerabilities**, exit 0 |
| `npm audit --omit=dev --audit-level=high` (installed package) | **found 0 vulnerabilities**, exit 0 |
| `npm audit --production` in `/home/user/.md015/install/app` | **0 advisories** |

The Phase 05 gate P05-AC-217 ("npm audit --omit=dev --audit-level=high: 0 high,
0 critical") is the original security requirement. **It still passes.** Zero
criticals was never the gate; the gate is production exposure, and production
exposure is zero.

## Per-finding disposition

| Dependency | Advisory | Installed | Prod/Dev | Execution exposure | Remediation | Disposition |
|---|---|---|---|---|---|---|
| brace-expansion | GHSA-3jxr-9vmj-r5cp, GHSA-mh99-v99m-4gvg, GHSA-rgw5-rvv9-x895 (DoS) | 2.1.6 range | Dev (tooling glob expansion) | Build-time only; no untrusted glob input at runtime | Bump within semver once npm can plan it | Accepted, dev-only |
| postcss | GHSA-fxqj-rqcc-2cmp, GHSA-r28c-9q8g-f849 (path traversal) | ≤8.5.22 | Dev (build CSS) | No user-supplied source maps processed | Bump | Accepted, dev-only |
| source-map-js | GHSA-68fv-2mgg-jv7q (event-loop DoS) | 1.2.1 | Dev (postcss dep) | Not reached at runtime | Bump via postcss | Accepted, dev-only |
| vite | GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm (Windows escape/exists) | 8.1.5 | Dev (build server) | Windows-only, dev server only; not shipped | Bump | Accepted, dev-only |
| vitest | GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8 (file read, mock injection) | 4.1.10 | Dev (test runner) | Test process only; mocks are our own | Bump | Accepted, dev-only |
| @vitest/mocker | (transitive of vitest) | ≤4.1.11 | Dev | — | Via vitest | Accepted, dev-only |
| @vitest/coverage-v8 | (transitive of vitest) | 2.1.0-beta.1… | Dev | — | Via vitest | Accepted, dev-only |
| glob | GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g | ≤14.0.5 | Dev | — | Bump | Accepted, dev-only |
| minimatch | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 | 11.0.7 | Dev | — | Bump | Accepted, dev-only |
| rimraf | (moderate, dev) | 6.1.1 | Dev | — | Bump | Accepted, dev-only |

## Why no update was applied

`npm audit fix` **fails with an internal npm error** — `Cannot read properties of
null (reading 'edgesOut')` — so npm cannot produce a fix plan for this lockfile.
`npm audit fix --force` is barred by the directive (no forced audit fixes, no
blind breaking upgrades), and the directive's own guard applies: **zero critical
findings does not by itself satisfy a security gate**, which is why the gate was
tested directly instead. Every remaining finding is build/test-only with zero
runtime exposure, recorded above rather than silently dropped.
