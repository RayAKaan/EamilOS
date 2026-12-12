# CP-20 P07-AC-299 — production dependency security findings

Recorded verbatim rather than summarised, per MD-011 §4.13 (do not suppress the audit exit status).

## Commands and exit status

| Command | Exit | Findings |
|---|---|---|
| `npm audit --omit=dev --json` | **0** | 0 vulnerabilities in production dependencies |
| `npm audit --json` | **1** | 10 (4 high, 6 moderate), 268 dependencies audited |

## Positive control

`--omit=dev` returning nothing could mean "clean" or "broken". The full audit returns exit 1 with 10
findings from the same endpoint, and `metadata.dependencies.total` is 268 — so the audit is working and
the production result is a real zero, not a silent failure.

**Not suppressed:** the full audit exits 1. That is reported here as a finding, not as a pass.

## Findings (all in the development toolchain)

| Package | Severity | Direct? | Advisory |
|---|---|---|---|
| `postcss` | high | transitive | path traversal in `sourceMappingURL` auto-loading discloses arbitrary `.map` files |
| `source-map-js` | high | transitive | event-loop DoS via indexed source-map section offsets |
| `vite` | high | transitive | `launch-editor` `escapeCmdArgs()` omits `%` escaping on Windows; editor CLI flag misuse can execute commands |
| `brace-expansion` | high | transitive | DoS via exponential expansion; OOM crash via unbounded expansion |
| `vitest` | moderate | **direct** | path traversal / arbitrary file read via `@vitest/mocker` redirect mock; code injection via unauthenticated manual mock registration |
| `@vitest/coverage-v8` | moderate | **direct** | (via `vitest`) |
| `@vitest/mocker` | moderate | transitive | as above |
| `glob` | moderate | transitive | `AbortSignal` cancellation bypass; absolute `ignore` bypass via braces in path |
| `minimatch` | moderate | transitive | DoS via globparts amplification; `escape()` over-matching |
| `rimraf` | moderate | **direct** | (via `glob`) |

## Exposure analysis

Every one of these is in the build/test toolchain: `vitest`, `vite`, `postcss`, `glob`, `minimatch`,
`rimraf`, `brace-expansion`, `source-map-js`. None is a runtime dependency of the shipped CLI — which is
why `--omit=dev` reports zero. They are reachable only by a developer running the test suite or the
build against hostile inputs, and the two high-severity paths that matter most (`vite` launch-editor on
Windows, `postcss` source-map traversal) require an attacker to control build inputs, which in this
environment they do not.

## Remediation and residual risk

- **Available:** `npm audit fix` reports a fix for `vitest`, `@vitest/coverage-v8`, `postcss`,
  `source-map-js`, `vite`, `brace-expansion`, `@vitest/mocker`. `rimraf`/`glob`/`minimatch` resolve only
  by moving `rimraf` to a major version.
- **Not applied in this cycle, deliberately.** The fixes move `vitest` and `rimraf` across major
  versions; the directive (§4.13) forbids introducing unrelated major dependency upgrades without
  justification, and a toolchain major upgrade in the same cycle as final acceptance work would put the
  1655-test baseline at risk for no production-security gain.
- **Residual risk:** development-time only. Accepted for Phase 07 with the recommendation that the
  toolchain upgrade be scheduled as its own change with a full regression run.

## Honest limitation

`npm audit` reports what the advisory database knows. A zero here is not a proof of absence, and this
document does not claim it is.
