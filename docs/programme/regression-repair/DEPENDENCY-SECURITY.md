# Dependency security remediation

## Scope
`packages/cli` (@eamilos/cli 1.9.0), root workspace lockfile at repo root (`package-lock.json`).

## Before
- `npm audit`: 11 vulnerabilities (7 moderate, 4 high), 0 production, 10 development advisories.
- Vulnerable packages: `@vitest/coverage-v8`, `@vitest/mocker`, `brace-expansion`, `glob`, `minimatch`, `postcss`, `rimraf`, `semver`, `source-map-js`, `vite`, `vitest`.
- All fixable; none were production vulnerabilities.

## Remediation
- `npm audit fix` applied non-breaking fixes.
- `rimraf` direct devDependency bumped `^5.0.0` → `^6.1.5` (breaking change required to fix `glob`/`minimatch` traversal advisories; `rimraf` is a dev-only clean-up tool, no runtime impact).
- `vitest` `^4.1.2` → `^4.1.12` and `@vitest/coverage-v8` `^4.1.2` → `^4.1.12` (fix `@vitest/mocker` path traversal / code injection advisories).
- Transitive `vite` `^8.4.4`, `postcss` `^8.5.35`, `semver` `^7.8.6`, `source-map-js` `^1.3.0` resolve the remaining launch-editor / path-traversal / ReDoS advisories; kept transitive (not added as direct devDependencies).

## After
- `npm audit`: **0 vulnerabilities** (found 0 vulnerabilities; audited 201 packages).
- Production vulnerabilities: 0 (unchanged).
- `npm ci` and `npm install` unaffected (`postinstall: exit 0`; no `--ignore-scripts` used).

## Verification
- `npm run typecheck` passes.
- `npm run build` passes.
- Full Windows suite green after dependency change (248 files, 2030 passed, 50 skipped).
